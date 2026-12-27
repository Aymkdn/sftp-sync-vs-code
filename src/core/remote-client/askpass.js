if (process.env.SFTP_ASKPASS_ACTIVE === '1') {
  const path = require('path');
  const prompt = process.argv[1] || '';
  process.argv.splice(1, 1, path.join(__dirname, 'askpass-runner.js'), prompt);
}
