const { spawn } = require('node:child_process');
if (!process.env.MYSQL_TEST_URL) {
  console.error('Beta validation requires MYSQL_TEST_URL for an isolated MySQL test account. Integration tests must not be skipped.');
  process.exit(1);
}
const child = spawn(process.execPath, ['--test', '--test-reporter=tap', 'test/*.test.js'], {
  stdio: ['inherit', 'pipe', 'inherit']
});
let tail = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  tail = (tail + chunk).slice(-4096);
});
child.on('error', error => {
  console.error('Could not start beta validation:', error.message);
  process.exitCode = 1;
});
child.on('close', code => {
  const skipped = tail.match(/^# skipped (\d+)$/m);
  process.exitCode = code === 0 && skipped && Number(skipped[1]) === 0 ? 0 : 1;
});
