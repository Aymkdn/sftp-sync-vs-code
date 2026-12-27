const SFTPFileSystem = require('../../src/core/fs/sftpFileSystem').default;
const upath = require('../../src/core/upath').default;
const { FileType } = require('../../src/core/fs/fileSystem');

describe('SFTPFileSystem', () => {
  test('parses OpenSSH listings with masked permissions and unknown link count', () => {
    const fileSystem = new SFTPFileSystem(upath, { client: {} });
    const entry = fileSystem.parseFileEntry(
      '/home/example/www',
      'drwx******    ? example example        4096 Jul 19 10:10 /home/example/www/site.example'
    );

    expect(entry).toEqual(expect.objectContaining({
      fspath: '/home/example/www/site.example',
      name: 'site.example',
      type: FileType.Directory,
      size: 4096,
      mode: 0,
    }));
  });
});
