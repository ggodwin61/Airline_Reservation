const { spawnSync } = require('node:child_process');
if (!process.env.MYSQL_TEST_URL) {
  console.error('Beta validation requires MYSQL_TEST_URL for an isolated MySQL test account. Integration tests must not be skipped.');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/*.test.js'], { encoding: 'utf8' });
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
const skipped = (result.stdout || '').match(/^# skipped (\d+)$/m);
process.exit(result.status === 0 && skipped && Number(skipped[1]) === 0 ? 0 : 1);
