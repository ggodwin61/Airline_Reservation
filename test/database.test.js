const { test, openDatabase } = require('../test-support/mysql');
const assert = require('node:assert/strict');
const { createReservationService } = require('../reservations');
const { SeatSelectionError } = require('../booking-input');

async function setup(t) {
  const db = await openDatabase(); t.after(() => db.close());
  const service = createReservationService(db);
  const instance = (await db.prepare('SELECT id FROM flight_instances ORDER BY id LIMIT 1').get()).id;
  const seat = (await service.getSeats(instance))[0].id;
  const book = () => service.createGuestBooking({ flightInstanceId: instance, first_name: 'Demo', last_name: 'Traveler', email: 'demo@example.com', passengers: [{first_name:'Demo',last_name:'Traveler',date_of_birth:'2000-01-01'}] });
  return { db, service, instance, seat, book };
}

test('MySQL initializes all tables, trigger safeguards, and version marker', async t => {
  const { db } = await setup(t);
  assert.deepEqual((await db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).map(row=>row.version), [1,2,3,4]);
  assert.equal((await db.prepare('SELECT COUNT(*) count FROM information_schema.triggers WHERE trigger_schema=DATABASE()').get()).count, 12);
  await assert.rejects(db.prepare('INSERT INTO seats(aircraft_id,seat_number) VALUES (?,?)').run(999999, '1A'));
  await assert.rejects(db.prepare('UPDATE flight_instances SET price_cents=-1 WHERE id=1').run(), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
});

test('concurrent bookings for one selected seat produce one complete reservation', async t => {
  const { db, service, instance, seat } = await setup(t);
  const user = (await db.prepare('INSERT INTO users(first_name,last_name,email,password_hash) VALUES (?,?,?,?)').run('Demo','User','user@example.com','test-hash')).lastInsertRowid;
  const attempt = () => service.createBooking({ userId: user, flightInstanceId: instance, requireManualSeats: true,
    passengers: [{ first_name: 'Demo', last_name: 'User', date_of_birth: '2000-01-01', seat_id: seat }] });
  const results = await Promise.allSettled([attempt(), attempt()]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(results.find(r => r.status === 'rejected').reason instanceof SeatSelectionError);
  for (const table of ['bookings','passengers','booking_passengers','seat_allocations','payments']) {
    assert.equal((await db.prepare(`SELECT COUNT(*) count FROM ${table}`).get()).count, 1);
  }
});

test('failed payment rolls back every booking row', async t => {
  const { db, book } = await setup(t);
  await db.exec("CREATE TRIGGER fail_payment BEFORE INSERT ON payments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced failure'");
  await assert.rejects(book(), { code: 'ER_SIGNAL_EXCEPTION' });
  for (const table of ['bookings','passengers','booking_passengers','seat_allocations','payments']) assert.equal((await db.prepare(`SELECT COUNT(*) count FROM ${table}`).get()).count, 0);
});

test('direct cancellation releases seats, refunds payment, and retains immutable history', async t => {
  const { db, book } = await setup(t); const booking = await book();
  await db.prepare("UPDATE bookings SET status='cancelled', cancelled_at=CURRENT_TIMESTAMP WHERE id=?").run(booking.id);
  assert.equal((await db.prepare('SELECT COUNT(*) count FROM seat_allocations').get()).count, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) count FROM booking_passengers').get()).count, 1);
  assert.equal((await db.prepare('SELECT payment_status FROM payments').get()).payment_status, 'simulated_refunded');
  await assert.rejects(db.prepare("UPDATE bookings SET status='confirmed', cancelled_at=NULL WHERE id=?").run(booking.id), { code: 'ER_SIGNAL_EXCEPTION' });
  await assert.rejects(db.prepare('UPDATE bookings SET total_cents=0 WHERE id=?').run(booking.id), { code: 'ER_SIGNAL_EXCEPTION' });
  await assert.rejects(db.prepare('DELETE FROM bookings WHERE id=?').run(booking.id), { code: 'ER_ROW_IS_REFERENCED_2' });
});

test('SQLite import retains cancelled history and IDs and rejects a populated destination', async t => {
  const fs = require('node:fs'); const path = require('node:path'); const os = require('node:os');
  const { DatabaseSync } = require('node:sqlite');
  const { migrateSQLite } = require('../scripts/migrate-sqlite');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mysql-import-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'source.db');
  const source = new DatabaseSync(filename);
  source.exec(fs.readFileSync(path.join(__dirname, '../test-support/legacy/schema.sql'), 'utf8'));
  source.exec(`PRAGMA foreign_keys=ON; PRAGMA user_version=2;
    INSERT INTO airports VALUES(10,'AAA','Alpha','Alpha',NULL,'US');
    INSERT INTO airports VALUES(11,'BBB','Beta','Beta',NULL,'US');
    INSERT INTO aircraft VALUES(20,'Demo','DEMO-IMPORT',1);
    INSERT INTO seats VALUES(30,20,'1A','economy');
    INSERT INTO flights VALUES(40,'NS 999',10,11,20);
    INSERT INTO flight_instances VALUES(50,40,'2099-01-01T10:00','2099-01-01T12:00',12345);
    INSERT INTO users(id,first_name,last_name,email,password_hash) VALUES(60,'Demo','Owner','owner@example.com','preserved-hash');
    INSERT INTO bookings(id,reference,user_id,flight_instance_id,first_name,last_name,email,passengers,total_cents)
      VALUES(70,'PRESERVED',60,50,'Demo','Owner','owner@example.com',1,12345);
    INSERT INTO passengers VALUES(80,'Demo','Traveler','2000-01-01',NULL);
    INSERT INTO booking_passengers VALUES(70,80,30,1);
    INSERT INTO seat_allocations(id,booking_id,passenger_id,flight_instance_id,seat_id) VALUES(90,70,80,50,30);
    INSERT INTO payments(id,booking_id,amount_cents,payment_status) VALUES(100,70,12345,'simulated_paid');
    UPDATE bookings SET status='cancelled',cancelled_at='2026-10-19 12:00:00' WHERE id=70;`);
  source.close();
  const before = fs.readFileSync(filename);
  const db = await openDatabase({ seedDemo: false }); t.after(() => db.close());
  const counts = await migrateSQLite(filename, db);
  assert.equal(counts.bookings, 1);
  assert.equal((await db.prepare('SELECT password_hash FROM users WHERE id=60').get()).password_hash, 'preserved-hash');
  assert.deepEqual(await db.prepare('SELECT reference,status,cancelled_at,total_cents FROM bookings WHERE id=70').get(),
    { reference: 'PRESERVED', status: 'cancelled', cancelled_at: '2026-10-19 12:00:00', total_cents: 12345 });
  assert.equal((await db.prepare('SELECT assigned_seat_id FROM booking_passengers WHERE booking_id=70').get()).assigned_seat_id, 30);
  assert.equal((await db.prepare('SELECT payment_status FROM payments WHERE id=100').get()).payment_status, 'simulated_refunded');
  assert.equal((await db.prepare('SELECT COUNT(*) count FROM seat_allocations').get()).count, 0);
  assert.deepEqual(fs.readFileSync(filename), before);
  await assert.rejects(migrateSQLite(filename, db), /empty MySQL/);
});
