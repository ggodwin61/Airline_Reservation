const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase, extendDemoSchedule } = require('../database');
test('demo schedule extension preserves departures, cadence and fares and is repeatable', () => {
  const db = openDatabase(':memory:');
  try {
    const before = db.prepare('SELECT * FROM flight_instances ORDER BY id').all();
    const latest = before.reduce((max, row) => row.departure > max ? row.departure : max, '');
    const endDate = `${Number(latest.slice(0,4)) + 1}-12-31`;
    assert.ok(extendDemoSchedule(db, endDate) > 0);
    assert.deepEqual(db.prepare('SELECT * FROM flight_instances WHERE id<=? ORDER BY id').all(before.at(-1).id), before);
    const added = db.prepare('SELECT * FROM flight_instances WHERE id>? ORDER BY departure').all(before.at(-1).id);
    for (const row of added) {
      const previous = new Date(Date.parse(`${row.departure}:00Z`) - 3 * 86400000).toISOString().slice(0,16);
      const source = db.prepare('SELECT * FROM flight_instances WHERE flight_id=? AND departure=?').get(row.flight_id, previous);
      assert.ok(source);assert.equal(row.price_cents, source.price_cents);
      assert.equal(Date.parse(`${row.arrival}:00Z`)-Date.parse(`${row.departure}:00Z`),Date.parse(`${source.arrival}:00Z`)-Date.parse(`${source.departure}:00Z`));
    }
    assert.equal(db.prepare('SELECT max(substr(departure,1,10)) last FROM flight_instances').get().last,endDate);
    assert.equal(extendDemoSchedule(db,endDate),0);
    assert.deepEqual(db.pragma('foreign_key_check'),[]);
    assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  } finally { db.close(); }
});
