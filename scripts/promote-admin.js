const path = require('node:path');
const { openDatabase } = require('../database');
const { normalizeEmail } = require('../auth');

function promoteAdmin(db, email) {
  return db.transaction(() => {
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizeEmail(email));
    if (!user) throw new Error('Account not found. Register the account first.');
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
  }).immediate();
}

if (require.main === module) {
  if (process.env.NODE_ENV === 'production') {
    console.error('This account promotion command is for local development only.');
    process.exitCode = 1;
  } else if (process.argv.length !== 3 || !process.argv[2].trim()) {
    console.error('Usage: npm run admin:promote -- customer@example.com');
    process.exitCode = 1;
  } else {
    const db = openDatabase(process.env.DB_PATH || path.join(__dirname, '..', 'airline.db'), { seedDemo: false });
    try {
      promoteAdmin(db, process.argv[2]);
      console.log('Development account promoted to admin.');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    } finally { db.close(); }
  }
}

module.exports = { promoteAdmin };
