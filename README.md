# SFTP Sync for VS Code

Personal fork maintained by [@Aymkdn](https://github.com/Aymkdn), based on the original SFTP extension. This fork uses the native OpenSSH SFTP client instead of `ssh2`.

## Features

- Upload and download files or folders over SFTP or FTP.
- Sync local and remote directories.
- Upload files when saved.
- Browse remote files in the SFTP Explorer.
- Use multiple server profiles and SSH authentication options.

## Requirements

- Visual Studio Code 1.64.2 or later.
- OpenSSH `sftp` installed and available on `PATH` for SFTP connections.
- FTP connections continue to use the extension's FTP client.

## Install a packaged extension

Download a `.vsix` release, then install it from the VS Code command line:

```powershell
code --install-extension .\sftp-<version>.vsix
```

Or use **Extensions: Install from VSIX...** from the VS Code Command Palette, then reload the window.

## Build and install from source

```powershell
npm install
npm test -- --runInBand
npm run compile
npx --yes @vscode/vsce package
code --install-extension .\sftp-2.0.4.vsix --force
```

After installation, run **Developer: Reload Window** in VS Code.

## Quick start

1. Open a project folder in VS Code.
2. Run **SFTP: Config** from the Command Palette.
3. Edit `.vscode/sftp.json` with your server details.
4. Run **SFTP: Upload Project** or use an SFTP command from the Explorer context menu.

Example SFTP configuration:

```json
{
  "name": "My server",
  "host": "example.com",
  "protocol": "sftp",
  "port": 22,
  "username": "my-user",
  "privateKeyPath": "/path/to/your/private/key",
  "remotePath": "/var/www/my-project/",
  "uploadOnSave": false
}
```

Keep passwords and private keys out of tracked project files. Use an SSH key or enter credentials when prompted.

## Documentation

- [Configuration overview](docs/configuration.md)
- [Common configuration](docs/common_configuration.md)
- [SFTP configuration](docs/sftp_configuration.md)
- [FTP configuration](docs/ftp_configuration.md)
- [Commands](docs/commands.md)
- [Settings](docs/setting.md)
- [FAQ](FAQ.md)

The documentation in this repository describes this fork.

## Contributing

Open issues and pull requests in this repository. Include your VS Code version, extension version, operating system, and relevant SFTP output logs. Remove passwords, private keys, hostnames, and other sensitive details before sharing logs.

[Report a bug](https://github.com/Aymkdn/sftp-sync-vs-code/issues/new?template=bug_report.md) · [Request a feature](https://github.com/Aymkdn/sftp-sync-vs-code/issues/new?template=feature_request.md)

## License and attribution

This fork retains the upstream MIT license and attribution requirements. See [LICENSE](LICENSE) for details.
