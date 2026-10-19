const { openDatabase } = require('../database');
const { normalizeEmail } = require('../auth');

async function promoteAdmin(db, email) {
  return (await db.transaction(async () => {
    const user = (await db.prepare('SELECT id FROM users WHERE email = ?').get(normalizeEmail(email)));
    if (!user) throw new Error('Account not found. Register the account first.');
    (await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id));
  }).immediate());
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('This account promotion command is for local development only.');
    process.exitCode = 1;
  } else if (process.argv.length !== 3 || !process.argv[2].trim()) {
    console.error('Usage: npm run admin:promote -- customer@example.com');
    process.exitCode = 1;
  } else {
    const db = (await openDatabase({}, { seedDemo: false }));
    try {
      (await promoteAdmin(db, process.argv[2]));
      console.log('Development account promoted to admin.');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    } finally { (await db.close()); }
  }
}

if (require.main === module) main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
module.exports = { promoteAdmin };
