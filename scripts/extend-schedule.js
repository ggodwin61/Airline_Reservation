const path = require('node:path');
const { openDatabase, extendDemoSchedule } = require('../database');
const db = openDatabase(process.env.DB_PATH || path.join(__dirname, '..', 'airline.db'), { seedDemo: false });
try {
  const endDate = process.argv[2] || `${new Date().getUTCFullYear()}-12-31`;
  const added = extendDemoSchedule(db, endDate);
  console.log(`Added ${added} demo departures through ${endDate}. Existing departures and bookings preserved.`);
} finally { db.close(); }
