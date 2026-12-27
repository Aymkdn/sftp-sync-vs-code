# FAQ

## SFTP reports `Failure`

`Failure` is a generic response from the remote SFTP server. Verify that `remotePath` exists, that the account can access it, and that the account can perform the requested operation. Server-side SFTP logs may reveal the underlying cause.

## SFTP reports `Connection closed`

Check the SFTP output for the SSH error. Confirm that OpenSSH is installed and available on `PATH`, and verify your SSH configuration and server logs. For legacy servers, configure compatible algorithms in your SSH config file or through `sshCustomParams`; the `algorithms` option from the previous SSH backend does not configure OpenSSH.

## Upload changed files does not work

The **SFTP: Upload Changed Files** command uses the files changed or added since the latest Git commit. Confirm that your project is a Git repository and that the files have changed since that commit.

## Upload folder contents without uploading the folder itself

Set `context` to the local subfolder whose contents you want to upload. For example, use `"context": "./build"` to map that directory to `remotePath`.

## Upload files as root

The extension connects using the configured SSH user. If elevated access is required, configure an appropriate server-side SFTP account or SSH setup. Do not assume an interactive shell command such as `sudo` will work with SFTP batch transfers.

## Automatically sync local changes

Configure `watcher.files` and enable `watcher.autoUpload` in `.vscode/sftp.json`. Set `watcher.autoDelete` only if you intend local deletions to remove remote files.

```json
{
  "watcher": {
    "files": "**/*",
    "autoUpload": true,
    "autoDelete": false
  }
}
```

## Show hidden files in Remote Explorer

The SFTP backend requests detailed listings, including hidden files. FTP servers may require server-side configuration to include dotfiles in directory listings.
