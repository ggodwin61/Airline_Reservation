// Run once with the application stopped. The SQLite source is opened read-only.
const path = require('node:path');
const { openDatabase } = require('../database');
const tables = ['users','airports','aircraft','seats','flights','flight_instances','bookings','passengers','booking_passengers','seat_allocations','payments'];

async function migrateSQLite(filename, db) {
  const { DatabaseSync } = require('node:sqlite');
  const source = new DatabaseSync(path.resolve(filename), { readOnly: true });
  try {
    const version = source.prepare('PRAGMA user_version').get().user_version;
    if (version !== 2) throw new Error('Import requires SQLite schema version 2. Upgrade the source with the previous app first.');
    if (source.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Source foreign key checks failed.');
    return await db.transaction(async () => {
      for (const table of tables) {
        if ((await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).count) throw new Error('Import requires an empty MySQL application database.');
      }
      const cancelled = [];
      const counts = {};
      for (const table of tables) {
        const rows = source.prepare(`SELECT * FROM ${table}`).all();
        for (const original of rows) {
          const row = { ...original };
          if (table === 'bookings' && row.status === 'cancelled') {
            cancelled.push({ id: row.id, at: row.cancelled_at });
            row.status = 'confirmed'; row.cancelled_at = null;
          }
          const columns = Object.keys(row);
          await db.prepare(`INSERT INTO ${table} (${columns.map(c => `\`${c}\``).join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(c => row[c]));
        }
        counts[table] = rows.length;
        if ((await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).count !== rows.length) throw new Error(`Row count verification failed for ${table}.`);
      }
      for (const row of cancelled) await db.prepare("UPDATE bookings SET status='cancelled', cancelled_at=? WHERE id=?").run(row.at, row.id);
      return counts;
    }).immediate();
  } finally { source.close(); }
}
async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: npm run db:migrate:sqlite -- /absolute/path/airline.db');
  const db = await openDatabase({}, { seedDemo: false });
  try { console.log('Import complete. Verified row counts:', await migrateSQLite(process.argv[2], db)); }
  finally { await db.close(); }
}
if (require.main === module) main().catch(error => { console.error('Import failed:', error.code || error.message); process.exitCode = 1; });
module.exports = { migrateSQLite };
