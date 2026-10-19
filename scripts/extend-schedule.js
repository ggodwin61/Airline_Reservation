const { openDatabase, extendDemoSchedule } = require('../database');
async function main() {
const db = (await openDatabase({}, { seedDemo: false }));
try {
  const endDate = process.argv[2] || `${new Date().getUTCFullYear()}-12-31`;
  const added = (await extendDemoSchedule(db, endDate));
  console.log(`Added ${added} demo departures through ${endDate}. Existing departures and bookings preserved.`);
} finally { (await db.close()); }

}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
