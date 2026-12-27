if (process.env.SFTP_ASKPASS_ACTIVE === '1' && process.platform === 'win32') {
  const net = require('net');
  const port = Number(process.env.SFTP_ASKPASS_PORT);
  const token = process.env.SFTP_ASKPASS_TOKEN;
  const prompt = process.argv[1] || '';

  if (!port || !token) process.exit(1);

  const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
    socket.write(JSON.stringify({ token, prompt }) + '\n');
  });

  let data = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => {
    data += chunk;
    const end = data.indexOf('\n');
    if (end === -1) return;
    try {
      const response = JSON.parse(data.slice(0, end));
      if (response.answer !== undefined) {
        process.stdout.write(response.answer, () => process.exit(0));
      } else {
        process.exit(1);
      }
    } catch {
      process.exit(1);
    }
  });
  socket.on('error', () => process.exit(1));
  process.argv.splice(1, 1, '');
}
