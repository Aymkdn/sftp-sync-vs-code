import { Readable } from 'stream';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  FileEntry,
  FileType,
  FileStats,
  FileOption,
} from './fileSystem';
import RemoteFileSystem from './remoteFileSystem';
import { SSHClient } from '../remote-client';

interface SFTPFileDescriptor {
  path: string;
  flags: string;
  mode?: number;
}

function quoteSftp(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function errorCode(message: string): number | undefined {
  if (/no such file|does not exist|not found/i.test(message)) return 2;
  if (/permission denied/i.test(message)) return 3;
  if (/file exists/i.test(message)) return 11;
  return undefined;
}

export default class SFTPFileSystem extends RemoteFileSystem {
  private tempFiles: Set<string> = new Set();

  get sftp(): SSHClient {
    return this.getClient().getFsClient();
  }

  _createClient(option) {
    return new SSHClient(option);
  }

  async lstat(remotePath: string): Promise<FileStats> {
    if (remotePath === '/') {
      return { type: FileType.Directory, mode: 0o755, size: 0, mtime: 0, atime: 0 };
    }
    const parent = this.pathResolver.dirname(remotePath);
    const name = this.pathResolver.basename(remotePath);
    const entries = await this.list(parent);
    const entry = entries.find(item => item.name === name);
    if (!entry) {
      const error: any = new Error(`No such file: ${remotePath}`);
      error.code = 2;
      throw error;
    }
    return entry;
  }

  async open(remotePath: string, flags: string, mode?: number): Promise<SFTPFileDescriptor> {
    if (flags.indexOf('w') !== -1) {
      return { path: remotePath, flags, mode };
    }
    if (flags.indexOf('r') !== -1) await this.lstat(remotePath);
    return { path: remotePath, flags, mode };
  }

  close(_fd: SFTPFileDescriptor): Promise<void> {
    return Promise.resolve();
  }

  fstat(fd: SFTPFileDescriptor): Promise<FileStats> {
    return this.lstat(fd.path);
  }

  futimes(_fd: SFTPFileDescriptor, _atime: number, _mtime: number): Promise<void> {
    return Promise.resolve();
  }

  async get(remotePath: string, _option?: FileOption): Promise<Readable> {
    const localPath = this.createTempPath();
    try {
      await this.runBatch([`get ${quoteSftp(remotePath)} ${quoteSftp(localPath.replace(/\\/g, '/'))}`]);
    } catch (error) {
      this.removeTempFile(localPath);
      throw error;
    }
    const stream = fs.createReadStream(localPath);
    stream.once('close', () => this.removeTempFile(localPath));
    stream.once('error', () => this.removeTempFile(localPath));
    return stream;
  }

  async put(input: Readable, remotePath: string, option?: FileOption): Promise<void> {
    const localPath = this.createTempPath();
    try {
      await new Promise<void>((resolve, reject) => {
        const output = fs.createWriteStream(localPath);
        output.once('error', reject).once('finish', resolve);
        input.once('error', reject);
        input.pipe(output);
      });
      if (option && option.atime !== undefined && option.mtime !== undefined) {
        await new Promise<void>((resolve, reject) => {
          fs.utimes(localPath, option.atime! / 1000, option.mtime! / 1000, error => error ? reject(error) : resolve());
        });
      }
      const commands = [`put ${quoteSftp(localPath.replace(/\\/g, '/'))} ${quoteSftp(remotePath)}`];
      if (option && option.mode !== undefined && option.mode > 0) {
        commands.push(`chmod ${option.mode.toString(8)} ${quoteSftp(remotePath)}`);
      }
      await this.runBatch(commands);
    } finally {
      this.removeTempFile(localPath);
    }
  }

  async chmod(remotePath: string, mode: number): Promise<void> {
    await this.runBatch([`chmod ${mode.toString(8)} ${quoteSftp(remotePath)}`]);
  }

  async rename(srcPath: string, destPath: string): Promise<void> {
    await this.runBatch([`rename ${quoteSftp(srcPath)} ${quoteSftp(destPath)}`]);
  }

  renameAtomic(srcPath: string, destPath: string): Promise<void> {
    return this.rename(srcPath, destPath);
  }

  async readlink(remotePath: string): Promise<string> {
    const result = await this.runBatch([`ls -l ${quoteSftp(remotePath)}`]);
    const line = result.stdout.trim().split(/\r?\n/).pop() || '';
    const match = line.match(/\s->\s(.*)$/);
    if (!match) throw new Error(`Unable to read symbolic link: ${remotePath}`);
    return match[1];
  }

  async symlink(targetPath: string, remotePath: string): Promise<void> {
    await this.runBatch([`symlink ${quoteSftp(targetPath)} ${quoteSftp(remotePath)}`]);
  }

  async mkdir(remotePath: string): Promise<void> {
    await this.runBatch([`mkdir ${quoteSftp(remotePath)}`]);
  }

  async ensureDir(remotePath: string): Promise<void> {
    if (remotePath === '/' || /^[a-zA-Z]:(\/|\\)\1?$/.test(remotePath)) return;
    try {
      await this.mkdir(remotePath);
    } catch (error) {
      const parentPath = this.pathResolver.dirname(remotePath);
      if (parentPath === remotePath) throw error;
      try {
        const stat = await this.lstat(remotePath);
        if (stat.type === FileType.Directory) return;
        throw error;
      } catch (statError) {
        if (statError === error) throw error;
        await this.ensureDir(parentPath);
        await this.mkdir(remotePath);
        return;
      }
    }
  }

  async list(remotePath: string, _option?: { showHiddenFiles?: boolean }): Promise<FileEntry[]> {
    const result = await this.runBatch([`ls -la ${quoteSftp(remotePath)}`]);
    return result.stdout.split(/\r?\n/).map(line => this.parseFileEntry(remotePath, line)).filter(Boolean) as FileEntry[];
  }

  async unlink(remotePath: string): Promise<void> {
    await this.runBatch([`rm ${quoteSftp(remotePath)}`]);
  }

  async rmdir(remotePath: string, recursive: boolean): Promise<void> {
    if (!recursive) {
      await this.runBatch([`rmdir ${quoteSftp(remotePath)}`]);
      return;
    }
    const entries = await this.list(remotePath);
    await Promise.all(entries.map(entry => entry.type === FileType.Directory
      ? this.rmdir(entry.fspath, true)
      : this.unlink(entry.fspath)));
    await this.runBatch([`rmdir ${quoteSftp(remotePath)}`]);
  }

  end() {
    this.tempFiles.forEach(file => this.removeTempFile(file));
    super.end();
  }

  private parseFileEntry(dir: string, line: string): FileEntry | undefined {
    const match = line.match(/^([bcdlps-][rwxStTs*-]{9})\s+\S+\s+\S+\s+\S+\s+(\d+)\s+([A-Z][a-z]{2}\s+\d{1,2}\s+(?:\d{2}:\d{2}|\d{4}))\s+(.+)$/);
    if (!match) return undefined;
    const modeString = match[1];
    const nameAndLink = match[4];
    const symlink = modeString[0] === 'l';
    const arrow = symlink ? nameAndLink.indexOf(' -> ') : -1;
    const listedName = arrow === -1 ? nameAndLink : nameAndLink.slice(0, arrow);
    const name = this.pathResolver.basename(listedName);
    if (name === '.' || name === '..') return undefined;
    const target = arrow === -1 ? undefined : nameAndLink.slice(arrow + 4);
    const modeBits = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
    const mode = modeString.includes('*') ? 0 : modeString.slice(1).split('').reduce((value, char, index) =>
      /[rwxst]/i.test(char) ? value + modeBits[index] : value, 0);
    const isDirectory = modeString[0] === 'd';
    const mtime = this.toLocalTime(this.parseDate(match[3]));
    return {
      fspath: this.pathResolver.join(dir, name),
      name,
      type: isDirectory ? FileType.Directory : symlink ? FileType.SymbolicLink : modeString[0] === '-' ? FileType.File : FileType.Unknown,
      mode,
      size: Number(match[2]),
      mtime,
      atime: mtime,
      target,
    };
  }

  private parseDate(value: string): number {
    const now = new Date();
    const parts = value.split(/\s+/);
    const year = parts[2].includes(':') ? now.getFullYear() : Number(parts[2]);
    const time = parts[2].includes(':') ? parts[2] : '00:00';
    return new Date(`${parts[0]} ${parts[1]} ${year} ${time}`).getTime();
  }

  private createTempPath(): string {
    const file = path.join(os.tmpdir(), `vscode-sftp-${crypto.randomBytes(12).toString('hex')}`);
    this.tempFiles.add(file);
    return file;
  }

  private removeTempFile(file: string) {
    this.tempFiles.delete(file);
    try { fs.unlinkSync(file); } catch { /* ignore */ }
  }

  private async runBatch(commands: string[]) {
    try {
      return await this.sftp.runBatch(commands);
    } catch (error) {
      const code = errorCode(error.message);
      if (code !== undefined) (error as any).code = code;
      throw error;
    }
  }
}
