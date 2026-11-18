const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const mysql = require('../test-support/mysql');

test('confirmation print action opens the browser print dialog only on activation', () => {
  let printCount = 0;
  let activate;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/confirmation.js'), 'utf8'), {
    document: { querySelector: () => ({ addEventListener: (event, callback) => { assert.equal(event, 'click'); activate = callback; } }) },
    window: { print: () => { printCount++; } }
  });
  assert.equal(printCount, 0);
  activate();
  assert.equal(printCount, 1);
});

mysql.test('SQL demo seed can run twice without duplicate seats or departures and keeps existing data', async t => {
  const db = await mysql.openDatabase();
  t.after(() => db.close());
  const before = await db.prepare('SELECT COUNT(*) count FROM flight_instances').get();
  const statements = fs.readFileSync(path.join(__dirname, '../seed.sql'), 'utf8')
    .replace(/^--.*$/gm, '').split(';').filter(sql => sql.trim());
  const run = () => db.withConnection(async () => {
    try { for (const sql of statements) await db.exec(sql); }
    catch (error) { await db.exec('ROLLBACK'); throw error; }
  });
  await run();
  await run();
  assert.equal((await db.prepare('SELECT COUNT(*) count FROM flight_instances').get()).count, before.count + 3);
  assert.equal((await db.prepare("SELECT COUNT(*) count FROM seats s JOIN aircraft a ON a.id=s.aircraft_id WHERE a.registration_number='COURSE-DEMO-01'").get()).count, 8);
  assert.equal((await db.prepare("SELECT price_cents FROM flight_instances fi JOIN flights f ON f.id=fi.flight_id WHERE f.flight_no='NS 9001' LIMIT 1").get()).price_cents, 19900);
});
