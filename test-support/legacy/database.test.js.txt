const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const Database = require('better-sqlite3');
const { openDatabase } = require('../database');
const { createReservationService } = require('../reservations');

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'airline-db-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, 'test.db');
}
function setup(t) {
  const filename = temporary(t);
  const db = openDatabase(filename);
  t.after(() => db.close());
  const service = createReservationService(db);
  const instance = db.prepare('SELECT id FROM flight_instances ORDER BY id LIMIT 1').get().id;
  const userId = Number(db.prepare('INSERT INTO users(first_name,last_name,email,password_hash) VALUES (?,?,?,?)')
    .run('Demo', 'Customer', 'demo@example.com', 'test-only-hash').lastInsertRowid);
  const seat = db.prepare(`SELECT s.id FROM seats s JOIN flights f ON f.aircraft_id = s.aircraft_id
    JOIN flight_instances fi ON fi.flight_id = f.id WHERE fi.id = ? ORDER BY s.id LIMIT 1`).get(instance).id;
  return { db, service, instance, userId, seat, filename };
}
const traveler = seatId => ({ first_name: 'Fictional', last_name: 'Traveler', date_of_birth: '2000-01-01', seat_id: seatId });
function counts(db) {
  return ['bookings', 'passengers', 'booking_passengers', 'seat_allocations', 'payments']
    .map(table => db.prepare(`SELECT COUNT(*) count FROM ${table}`).get().count);
}
function legacy(filename, passengerCount = 2) {
  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE flights(id INTEGER PRIMARY KEY, flight_no TEXT NOT NULL, origin TEXT NOT NULL, destination TEXT NOT NULL,
    departure TEXT NOT NULL, arrival TEXT NOT NULL, price_cents INTEGER NOT NULL, seats_total INTEGER NOT NULL);
    CREATE TABLE bookings(id INTEGER PRIMARY KEY,reference TEXT NOT NULL UNIQUE,flight_id INTEGER NOT NULL REFERENCES flights(id),
    first_name TEXT NOT NULL,last_name TEXT NOT NULL,email TEXT NOT NULL,passengers INTEGER NOT NULL CHECK(passengers BETWEEN 1 AND 6),
    total_cents INTEGER NOT NULL,payment_status TEXT NOT NULL DEFAULT 'Simulated payment',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX bookings_flight_idx ON bookings(flight_id);
    CREATE UNIQUE INDEX flights_schedule_idx ON flights(flight_no,departure);`);
  db.prepare('INSERT INTO flights VALUES (?,?,?,?,?,?,?,?)').run(41, 'NS 204', 'JFK', 'LAX', '2030-01-01T07:35', '2030-01-01T10:55', 28900, 2);
  db.prepare('INSERT INTO bookings VALUES (?,?,?,?,?,?,?,?,?,?)').run(17, 'NSLEGACY', 41, 'Original', 'Customer', 'original@example.com', passengerCount, 57800, 'Simulated payment', '2026-10-02 10:30:00');
  db.close();
}

test('fresh schema, indexes, foreign keys and idempotent startup', t => {
  const { db, filename } = setup(t);
  assert.equal(db.pragma('user_version', { simple: true }), 2);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM sqlite_master WHERE type='table'").get().count, 11);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  const before = db.prepare('SELECT COUNT(*) count FROM flight_instances').get().count;
  const second = openDatabase(filename);assert.equal(second.prepare('SELECT COUNT(*) count FROM flight_instances').get().count, before);second.close();
});
test('migration retains IDs, references, fares and times and makes a restorable backup', t => {
  const filename = temporary(t);legacy(filename);
  const db = openDatabase(filename);t.after(() => db.close());
  const row = db.prepare('SELECT * FROM bookings WHERE id=?').get(17);
  assert.equal(row.reference, 'NSLEGACY');assert.equal(row.total_cents, 57800);
  assert.equal(row.created_at, '2026-10-02 10:30:00');assert.equal(row.flight_instance_id, 41);assert.equal(row.user_id, null);
  assert.equal(db.prepare('SELECT departure FROM flight_instances WHERE id=?').get(41).departure, '2030-01-01T07:35');
  assert.deepEqual(counts(db), [1,2,2,2,1]);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM booking_passengers WHERE details_complete=0').get().count, 2);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM passengers WHERE date_of_birth IS NULL').get().count, 2);
  const backups = fs.readdirSync(path.dirname(filename)).filter(file => file.endsWith('.bak'));assert.equal(backups.length, 1);
  const backup = new Database(path.join(path.dirname(filename), backups[0]), { readonly: true });
  assert.equal(backup.prepare('SELECT reference FROM bookings').get().reference, 'NSLEGACY');backup.close();
  const second = openDatabase(filename);assert.deepEqual(counts(second), [1,2,2,2,1]);second.close();
  assert.equal(fs.readdirSync(path.dirname(filename)).filter(file => file.endsWith('.bak')).length, 1);
});
test('failed migration rolls back the complete original schema and data', t => {
  const filename = temporary(t);legacy(filename, 3);
  assert.throws(() => openDatabase(filename), /exceeds capacity/);
  const db = new Database(filename);t.after(() => db.close());
  assert.equal(db.pragma('user_version', { simple: true }), 0);
  assert.equal(db.prepare('SELECT passengers FROM bookings').get().passengers, 3);
  assert.equal(db.prepare('SELECT seats_total FROM flights').get().seats_total, 2);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM sqlite_master WHERE type='table'").get().count, 2);
});
test('authenticated multi-passenger booking saves all rows and correct integer fare', t => {
  const { db, service, userId, instance, seat } = setup(t);
  const result = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(), traveler(seat)] });
  assert.equal(result.total_cents, service.getFlight(instance).price_cents * 2);
  assert.deepEqual(counts(db), [1,2,2,2,1]);
  assert.equal(db.prepare('SELECT user_id FROM bookings').get().user_id, userId);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM booking_passengers WHERE details_complete=1').get().count, 2);
  assert.equal(service.getFlight(instance).seats_left, service.getFlight(instance).seats_total - 2);
});
test('guest compatibility records are explicitly incomplete and persist after reopen', t => {
  const { db, service, instance, filename } = setup(t);
  const result = service.createGuestBooking({ flightInstanceId: instance, first_name: 'Demo', last_name: 'Guest', email: 'guest@example.com', passengers: 2 });
  assert.equal(db.prepare('SELECT user_id FROM bookings').get().user_id, null);
  const second = openDatabase(filename);
  assert.equal(createReservationService(second).getConfirmation(result.reference, 'guest@example.com').total_cents, result.total_cents);
  assert.deepEqual(counts(second), [1,2,2,2,1]);second.close();
});
test('duplicate requested seats and already booked seats leave no partial records', t => {
  const { db, service, userId, instance, seat } = setup(t);
  assert.throws(() => service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat), traveler(seat)] }), /unavailable/);
  assert.deepEqual(counts(db), [0,0,0,0,0]);
  service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] });
  assert.throws(() => service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] }), /unavailable/);
  assert.deepEqual(counts(db), [1,1,1,1,1]);
});
test('database UNIQUE constraint rejects duplicate active seats even without service checks', t => {
  const { db, service, userId, instance, seat } = setup(t);
  service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] });
  const second = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler()] });
  const passengerId = db.prepare('SELECT passenger_id FROM booking_passengers WHERE booking_id=?').get(second.id).passenger_id;
  db.prepare('DELETE FROM seat_allocations WHERE booking_id=?').run(second.id);
  // Create a valid historical association with the conflicting seat to exercise UNIQUE itself.
  const thirdId = Number(db.prepare('INSERT INTO bookings(reference,user_id,flight_instance_id,first_name,last_name,email,passengers,total_cents) VALUES (?,?,?,?,?,?,?,?)')
    .run('NSDIRECT', userId, instance, 'Demo', 'User', 'demo@example.com', 1, 28900).lastInsertRowid);
  db.prepare('INSERT INTO booking_passengers VALUES (?,?,?,?)').run(thirdId, passengerId, seat, 1);
  assert.throws(() => db.prepare('INSERT INTO seat_allocations(booking_id,passenger_id,flight_instance_id,seat_id) VALUES (?,?,?,?)')
    .run(thirdId, passengerId, instance, seat), /UNIQUE constraint failed: seat_allocations.flight_instance_id, seat_allocations.seat_id/);
});
test('mid-booking payment failure rolls back booking, passengers and allocations', t => {
  const { db, service, userId, instance } = setup(t);
  db.exec("CREATE TRIGGER test_payment_failure BEFORE INSERT ON payments BEGIN SELECT RAISE(ABORT,'test payment failure'); END;");
  assert.throws(() => service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler()] }), /test payment failure/);
  assert.deepEqual(counts(db), [0,0,0,0,0]);
});
test('cancellation releases seats, preserves history, refunds simulated payment and is idempotent', t => {
  const { db, service, userId, instance, seat } = setup(t);
  const result = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] });
  assert.equal(service.cancelBooking({ bookingId: result.id, userId }), true);
  assert.equal(service.cancelBooking({ bookingId: result.id, userId }), false);
  assert.deepEqual(counts(db), [1,1,1,0,1]);
  const booking = db.prepare('SELECT * FROM bookings').get();assert.equal(booking.status, 'cancelled');assert.ok(booking.cancelled_at);
  assert.equal(db.prepare('SELECT assigned_seat_id FROM booking_passengers').get().assigned_seat_id, seat);
  assert.equal(db.prepare('SELECT payment_status FROM payments').get().payment_status, 'simulated_refunded');
  assert.equal(service.getFlight(instance).seats_left, service.getFlight(instance).seats_total);
  service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] });
  assert.throws(() => db.prepare("UPDATE bookings SET status='confirmed',cancelled_at=NULL WHERE id=?").run(result.id), /reactivated/);
});
test('unauthorized cancellation is rejected; administrator can cancel guest bookings', t => {
  const { db, service, userId, instance } = setup(t);
  const other = Number(db.prepare('INSERT INTO users(first_name,last_name,email,password_hash) VALUES (?,?,?,?)').run('Other','User','other@example.com','test-only-hash').lastInsertRowid);
  const result = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler()] });
  assert.throws(() => service.cancelBooking({ bookingId: result.id, userId: other }), /access denied/);
  assert.equal(db.prepare('SELECT status FROM bookings').get().status, 'confirmed');
  const guest = service.createGuestBooking({ flightInstanceId: instance, first_name: 'Guest', last_name: 'User', email: 'guest@example.com', passengers: 1 });
  db.prepare("UPDATE users SET role='admin' WHERE id=?").run(other);
  assert.equal(service.cancelBooking({ bookingId: guest.id, userId: other }), true);
});
test('cancellation failure rolls back status, refund and seat release', t => {
  const { db, service, userId, instance } = setup(t);
  const result = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler()] });
  db.exec("CREATE TRIGGER test_refund_failure BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT,'test refund failure'); END;");
  assert.throws(() => service.cancelBooking({ bookingId: result.id, userId }), /test refund failure/);
  assert.equal(db.prepare('SELECT status FROM bookings').get().status, 'confirmed');
  assert.equal(db.prepare('SELECT cancelled_at FROM bookings').get().cancelled_at, null);
  assert.deepEqual(counts(db), [1,1,1,1,1]);
  assert.equal(db.prepare('SELECT payment_status FROM payments').get().payment_status, 'simulated_paid');
});
test('full departure and invalid birth dates are rejected', t => {
  const { db, service, userId, instance } = setup(t);
  for (const date of ['2000-02-30', 'invalid', '2999-01-01', null]) {
    assert.throws(() => service.createBooking({ userId, flightInstanceId: instance, passengers: [{ ...traveler(), date_of_birth: date }] }), /date of birth/);
  }
  while (service.getFlight(instance).seats_left) {
    const count = Math.min(6, service.getFlight(instance).seats_left);
    service.createBooking({ userId, flightInstanceId: instance, passengers: Array.from({ length: count }, () => traveler()) });
  }
  assert.equal(service.getFlight(instance).seats_left, 0);
  const before = counts(db);
  assert.throws(() => service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler()] }), /not enough seats/);
  assert.deepEqual(counts(db), before);
});
test('foreign keys, roles, emails, integer fares and aircraft/seat rules are enforced', t => {
  const { db, service, userId, instance } = setup(t);
  assert.throws(() => db.prepare('INSERT INTO users(first_name,last_name,email,password_hash) VALUES (?,?,?,?)').run('Demo','User','DEMO@EXAMPLE.COM','hash'), /UNIQUE/);
  assert.throws(() => db.prepare('UPDATE users SET role=? WHERE id=?').run('operator', userId), /CHECK/);
  assert.throws(() => db.prepare('UPDATE flight_instances SET price_cents=? WHERE id=?').run(1.5, instance), /INTEGER/);
  assert.throws(() => db.prepare('UPDATE flight_instances SET price_cents=? WHERE id=?').run(-1, instance), /CHECK/);
  assert.throws(() => service.createBooking({ userId: 999999, flightInstanceId: instance, passengers: [traveler()] }), /User not found/);
  const wrongSeat = db.prepare(`SELECT s.id FROM seats s WHERE s.aircraft_id <> (SELECT f.aircraft_id FROM flights f
    JOIN flight_instances fi ON fi.flight_id=f.id WHERE fi.id=?) LIMIT 1`).get(instance).id;
  assert.throws(() => service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(wrongSeat)] }), /does not belong/);
  assert.throws(() => db.prepare('INSERT INTO seats(aircraft_id,seat_number) VALUES (?,?)').run(999999,'1A'), /FOREIGN KEY/);
  const aircraft = db.prepare('SELECT id FROM aircraft LIMIT 1').get().id;
  assert.throws(() => db.prepare('INSERT INTO seats(aircraft_id,seat_number) VALUES (?,?)').run(aircraft,'99Z'), /capacity/);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
});
test('two concurrent connections competing for one seat yield exactly one complete booking', async t => {
  const { db, instance, userId, seat, filename } = setup(t);
  const source = `const {parentPort,workerData}=require('node:worker_threads');
    const {openDatabase}=require(workerData.databaseModule);
    const {createReservationService}=require(workerData.serviceModule);
    const db=openDatabase(workerData.filename);parentPort.postMessage('ready');
    parentPort.once('message',()=>{try{createReservationService(db).createBooking({userId:workerData.userId,flightInstanceId:workerData.instance,
      passengers:[{first_name:'Concurrent',last_name:'Traveler',date_of_birth:'2000-01-01',seat_id:workerData.seat}]});parentPort.postMessage('success');}
      catch(error){parentPort.postMessage(error.message);}finally{db.close();}});`;
  const workers = [1,2].map(() => new Worker(source, { eval: true, workerData: {
    filename, userId, instance, seat, databaseModule: require.resolve('../database'), serviceModule: require.resolve('../reservations')
  } }));
  t.after(async () => { await Promise.all(workers.map(worker => worker.terminate())); });
  await Promise.all(workers.map(worker => new Promise((resolve,reject) => {worker.once('message',resolve);worker.once('error',reject);} )));
  const results = workers.map(worker => new Promise((resolve,reject) => {worker.once('message',resolve);worker.once('error',reject);}));
  workers.forEach(worker => worker.postMessage('go'));
  const outcomes = await Promise.all(results);
  assert.equal(outcomes.filter(value => value === 'success').length, 1);
  assert.ok(outcomes.some(value => /unavailable/.test(value)));
  assert.deepEqual(counts(db), [1,1,1,1,1]);
});
test('the same aircraft seat can be allocated on different departures', t => {
  const { db, service, userId, instance, seat } = setup(t);
  const other = db.prepare(`SELECT id FROM flight_instances WHERE flight_id=(SELECT flight_id FROM flight_instances WHERE id=?) AND id<>? LIMIT 1`).get(instance, instance).id;
  service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] });
  service.createBooking({ userId, flightInstanceId: other, passengers: [traveler(seat)] });
  assert.equal(db.prepare('SELECT COUNT(*) count FROM seat_allocations WHERE seat_id=?').get(seat).count, 2);
});
test('allocation triggers reject mismatched departures and history cannot be cascaded away', t => {
  const { db, service, userId, instance, seat } = setup(t);
  const booking = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler(seat)] });
  const passenger = db.prepare('SELECT passenger_id FROM booking_passengers WHERE booking_id=?').get(booking.id).passenger_id;
  const other = db.prepare('SELECT id FROM flight_instances WHERE id<>? LIMIT 1').get(instance).id;
  assert.throws(() => db.prepare('INSERT INTO seat_allocations(booking_id,passenger_id,flight_instance_id,seat_id) VALUES (?,?,?,?)')
    .run(booking.id, passenger, other, seat), /does not match/);
  assert.throws(() => db.prepare('UPDATE bookings SET user_id=? WHERE id=?').run(null, booking.id), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM bookings WHERE id=?').run(booking.id), /FOREIGN KEY/);
  const second = service.createBooking({ userId, flightInstanceId: instance, passengers: [traveler()] });
  assert.throws(() => db.prepare('UPDATE bookings SET reference=? WHERE id=?').run(booking.reference, second.id), /UNIQUE/);
  service.cancelBooking({ bookingId: booking.id, userId });
  assert.throws(() => db.prepare('DELETE FROM bookings WHERE id=?').run(booking.id), /FOREIGN KEY/);
});
