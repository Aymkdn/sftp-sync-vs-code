import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import { tmpdir } from 'os';
import * as crypto from 'crypto';
import RemoteClient, { ErrorCode, ConnectOption, Config } from './remoteClient';
import CustomError from '../customError';

interface BatchResult {
  stdout: string;
  stderr: string;
}

function splitArgs(value: string): string[] {
  return value.match(/(?:[^\s"]+|"(?:[^"\\]|\\.)*")+/g) || [];
}

export default class SSHClient extends RemoteClient {
  protected _client = new EventEmitter();
  private emitter = this._client;
  private askpassServer: net.Server;
  private askpassPort: number;
  private askpassToken: string;
  private askpassConfig: Config;
  private interactiveAnswers: string[] = [];
  private passwordUsed = false;
  private passphraseUsed = false;
  private askpassPath: string;
  private ended = false;
  private running: Set<any> = new Set();

  _initClient() {
    return this.emitter;
  }

  _hasProvideAuth(connectOption: ConnectOption) {
    return (
      connectOption.interactiveAuth === true ||
      (Array.isArray(connectOption.interactiveAuth) && !!connectOption.interactiveAuth.length) ||
      ['password', 'agent', 'privateKeyPath'].some(key => connectOption[key] != undefined)
    );
  }

  async _doConnect(connectOption: ConnectOption, config: Config): Promise<void> {
    this._option = connectOption;
    this.askpassConfig = config;
    this.interactiveAnswers = Array.isArray(connectOption.interactiveAuth)
      ? connectOption.interactiveAuth.slice()
      : [];
    this.passwordUsed = false;
    this.passphraseUsed = false;
    if (connectOption.passphrase === true) {
      connectOption.passphrase = await config.askForPasswd(
        `[${connectOption.host}]: Enter your passphrase`
      );
      if (connectOption.passphrase === undefined) {
        throw new CustomError(ErrorCode.CONNECT_CANCELLED, 'cancelled');
      }
    }
    this.startAskpassServer();

    try {
      await this.runBatch(['pwd']);
    } catch (error) {
      this.end();
      throw new Error(`[${connectOption.host}]: ${error.message}`);
    }
  }

  private startAskpassServer() {
    this.askpassServer = net.createServer(socket => {
      let data = '';
      let replied = false;
      socket.setEncoding('utf8');
      socket.on('data', chunk => {
        data += chunk;
        if (!data.includes('\n')) return;
        let prompt = '';
        try {
          prompt = JSON.parse(data.split('\n')[0]).prompt || '';
        } catch {
          prompt = '';
        }

        const respond = (value?: string, error?: Error) => {
          if (replied || socket.destroyed) return;
          replied = true;
          const response = error ? { error: error.message } : { answer: value };
          socket.end(JSON.stringify(response) + '\n');
        };
        let request;
        try {
          request = JSON.parse(data.split('\n')[0]);
        } catch (error) {
          respond(undefined, error);
          return;
        }
        if (request.token !== this.askpassToken) {
          respond(undefined, new Error('Invalid askpass token'));
          return;
        }
        let predefined: string | undefined;
        if (/passphrase/i.test(prompt) && typeof this._option.passphrase === 'string' && !this.passphraseUsed) {
          predefined = this._option.passphrase;
          this.passphraseUsed = true;
        } else if (/password/i.test(prompt) && this._option.password && !this.passwordUsed) {
          predefined = this._option.password;
          this.passwordUsed = true;
        } else {
          predefined = this.interactiveAnswers.shift();
        }
        const answer = predefined !== undefined
          ? Promise.resolve(predefined)
          : this.askpassConfig.askForPasswd(`[${this._option.host}]: ${prompt}`);
        answer.then(value => {
          if (value === undefined) return respond(undefined, new Error('cancelled'));
          respond(value);
        }, error => respond(undefined, error));
      });
    });

    this.askpassToken = crypto.randomBytes(16).toString('hex');
    this.askpassServer.on('error', error => {
      this.emitter.emit('error', error);
    });
    this.askpassServer.listen(0, '127.0.0.1');
    this.askpassServer.on('listening', () => {
      const address = this.askpassServer.address() as net.AddressInfo;
      this.askpassPort = address.port;
    });
  }

  private async ensureAskpassReady() {
    if (this.askpassPort) return;
    await new Promise<void>((resolve, reject) => {
      this.askpassServer.once('listening', resolve);
      this.askpassServer.once('error', reject);
    });
  }

  async runBatch(commands: string[]): Promise<BatchResult> {
    await this.ensureAskpassReady();
    if (this.ended) throw new Error('SSH connection is closed');

    const batchPath = path.join(tmpdir(), `vscode-sftp-${crypto.randomBytes(12).toString('hex')}.txt`);
    fs.writeFileSync(batchPath, commands.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });

    const option = this._option;
    const args = ['-b', batchPath.replace(/\\/g, '/'), '-P', String(option.port || 22)];
    if (option.sshConfigPath) args.push('-F', option.sshConfigPath);
    if (option.privateKeyPath) args.push('-i', option.privateKeyPath);
    if (option.connectTimeout) args.push('-o', `ConnectTimeout=${Math.max(1, Math.ceil(option.connectTimeout / 1000))}`);
    args.push('-o', 'BatchMode=no', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'UpdateHostKeys=no');
    if (option.sshCustomParams) args.push(...splitArgs(option.sshCustomParams));
    if (option.hop) {
      const hops = Array.isArray(option.hop) ? option.hop : [option.hop];
      const jump = hops.map(item => `${item.username ? `${item.username}@` : ''}${item.host}${item.port && item.port !== 22 ? `:${item.port}` : ''}`).join(',');
      args.push('-J', jump);
    }
    args.push(`${option.username ? `${option.username}@` : ''}${option.sshConfigHost || option.host}`);

    this.askpassPath = path.join(__dirname, process.platform === 'win32' ? 'askpass-runner.cmd' : 'askpass-runner');
    const nodeOptions = process.platform === 'win32'
      ? `${process.env.NODE_OPTIONS || ''} --require="${path.join(__dirname, 'askpass-argv.js')}"`.trim()
      : process.env.NODE_OPTIONS;
    const env: any = {
      ...process.env,
      SFTP_ASKPASS_ACTIVE: '1',
      SSH_ASKPASS: this.askpassPath,
      SSH_ASKPASS_REQUIRE: 'force',
      DISPLAY: process.env.DISPLAY || 'sftp:0',
      NODE_OPTIONS: nodeOptions,
      SFTP_ASKPASS_PORT: String(this.askpassPort),
      SFTP_ASKPASS_TOKEN: this.askpassToken,
    };
    if (option.agent) env.SSH_AUTH_SOCK = option.agent;

    const executable = process.platform === 'win32' ? 'sftp.exe' : 'sftp';
    return new Promise<BatchResult>((resolve, reject) => {
      const child = spawn(executable, args, { env, windowsHide: process.platform === 'win32' });
      this.running.add(child);
      child.once('spawn', () => this.emitter.emit('ready'));
      let settled = false;
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk.toString(); });
      child.stderr.on('data', chunk => { stderr += chunk.toString(); });
      child.once('error', error => {
        if (settled) return;
        settled = true;
        this.running.delete(child);
        try { fs.unlinkSync(batchPath); } catch { /* ignore */ }
        reject(error);
      });
      child.once('close', code => {
        if (settled) return;
        settled = true;
        this.running.delete(child);
        try { fs.unlinkSync(batchPath); } catch { /* ignore */ }
        if (code === 0) {
          resolve({ stdout, stderr });
        } else {
          const message = `${stderr}${stdout}`.trim() || `sftp exited with code ${code}`;
          if (/cancelled/i.test(message)) {
            reject(new CustomError(ErrorCode.CONNECT_CANCELLED, 'cancelled'));
            return;
          }
          const error: any = new Error(message);
          if (/no such file|does not exist|not found/i.test(message)) error.code = 2;
          reject(error);
        }
      });
    });
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    this.running.forEach(child => child.kill());
    if (this.askpassServer) this.askpassServer.close();
    this.emitter.emit('end');
    this.emitter.emit('close');
  }

  getFsClient() {
    return this;
  }
}
