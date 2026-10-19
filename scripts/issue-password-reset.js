// Run only after verifying the invited tester's identity through your established contact.
const { openDatabase } = require('../database');
const { createRecovery } = require('../password-recovery');
async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: npm run account:reset -- account@example.com');
  const db = await openDatabase({}, { seedDemo: false });
  try {
    const code = await createRecovery(db).issue(process.argv[2]);
    console.log('Single-use reset code (expires in 30 minutes). Deliver privately to the verified account owner:');
    console.log(code);
    console.log('Enter this code and the account email at /reset-password.');
  } finally { await db.close(); }
}
main().catch(error => { console.error('Unable to issue reset code:', error.code || error.message); process.exitCode = 1; });
