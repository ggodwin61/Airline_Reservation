const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const airportData = {
  JFK: ['John F. Kennedy International', 'New York', 'NY'],
  LAX: ['Los Angeles International', 'Los Angeles', 'CA'],
  SFO: ['San Francisco International', 'San Francisco', 'CA'],
  BOS: ['Boston Logan International', 'Boston', 'MA'],
  MIA: ['Miami International', 'Miami', 'FL'],
  ORD: ["Chicago O'Hare International", 'Chicago', 'IL'],
  SEA: ['Seattle-Tacoma International', 'Seattle', 'WA']
};

function ensureAirport(db, code) {
  const known = airportData[code];
  const data = known || [code, code, null];
  db.prepare('INSERT INTO airports(code, name, city, state, country) VALUES (?, ?, ?, ?, ?) ON CONFLICT(code) DO NOTHING')
    .run(code, ...data, known ? 'US' : 'Unknown');
  return db.prepare('SELECT id FROM airports WHERE code = ?').get(code).id;
}

function importFlight(db, row) {
  const origin = ensureAirport(db, row.origin);
  const destination = ensureAirport(db, row.destination);
  let flight = db.prepare('SELECT f.*, a.seat_capacity FROM flights f JOIN aircraft a ON a.id = f.aircraft_id WHERE flight_no = ?').get(row.flight_no);
  if (flight && (flight.origin_airport_id !== origin || flight.destination_airport_id !== destination || flight.seat_capacity !== row.seats_total)) {
    throw new Error(`Legacy flight ${row.flight_no} has inconsistent route/capacity; migration rolled back`);
  }
  if (!flight) {
    const aircraftId = Number(db.prepare('INSERT INTO aircraft(model, registration_number, seat_capacity) VALUES (?, ?, ?)')
      .run('Demo aircraft', `DEMO-${row.flight_no.replace(/\s/g, '')}`, row.seats_total).lastInsertRowid);
    const insertSeat = db.prepare('INSERT INTO seats(aircraft_id, seat_number, seat_class) VALUES (?, ?, ?)');
    for (let n = 0; n < row.seats_total; n++) insertSeat.run(aircraftId, `${Math.floor(n / 4) + 1}${'ABCD'[n % 4]}`, 'economy');
    const id = Number(db.prepare('INSERT INTO flights(flight_no, origin_airport_id, destination_airport_id, aircraft_id) VALUES (?, ?, ?, ?)')
      .run(row.flight_no, origin, destination, aircraftId).lastInsertRowid);
    flight = { id };
  }
  db.prepare('INSERT INTO flight_instances(id, flight_id, departure, arrival, price_cents) VALUES (?, ?, ?, ?, ?)')
    .run(row.id ?? null, flight.id, row.departure, row.arrival, row.price_cents);
}

function availableSeats(db, instanceId) {
  return db.prepare(`SELECT s.id FROM seats s JOIN flights f ON f.aircraft_id = s.aircraft_id
    JOIN flight_instances fi ON fi.flight_id = f.id
    WHERE fi.id = ? AND NOT EXISTS (SELECT 1 FROM seat_allocations sa WHERE sa.flight_instance_id = fi.id AND sa.seat_id = s.id)
    ORDER BY s.id`).all(instanceId);
}

function addPassenger(db, bookingId, instanceId, seatId, passenger, complete) {
  const id = Number(db.prepare('INSERT INTO passengers(first_name, last_name, date_of_birth, gender) VALUES (?, ?, ?, ?)')
    .run(passenger.first_name, passenger.last_name, passenger.date_of_birth ?? null, passenger.gender ?? null).lastInsertRowid);
  db.prepare('INSERT INTO booking_passengers(booking_id, passenger_id, assigned_seat_id, details_complete) VALUES (?, ?, ?, ?)')
    .run(bookingId, id, seatId, complete ? 1 : 0);
  db.prepare('INSERT INTO seat_allocations(booking_id, passenger_id, flight_instance_id, seat_id) VALUES (?, ?, ?, ?)')
    .run(bookingId, id, instanceId, seatId);
}

function migrate(db) {
  const version = db.pragma('user_version', { simple: true });
  if (version === 2) return;
  if (version === 1) {
    if (db.pragma('foreign_key_check').length) throw new Error('Existing database has broken foreign keys; no changes made');
    if (db.name !== ':memory:') {
      const backup = `${db.name}.pre-v2-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.bak`;
      db.prepare('VACUUM INTO ?').run(backup);
      console.log(`Database migration backup: ${backup}`);
    }
    db.transaction(() => {
      db.exec(fs.readFileSync(path.join(__dirname, 'migrations/002-seat-editing.sql'), 'utf8'));
      if (db.pragma('foreign_key_check').length) throw new Error('Migration foreign key verification failed');
      db.pragma('user_version = 2');
    }).immediate();
    return;
  }
  if (version !== 0) throw new Error(`Unsupported database version ${version}`);
  const legacy = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'flights'").get());
  if (legacy && !db.prepare('PRAGMA table_info(flights)').all().some(column => column.name === 'departure')) {
    throw new Error('Unrecognized database schema; no changes made');
  }
  if (db.pragma('foreign_key_check').length) throw new Error('Existing database has broken foreign keys; no changes made');
  if (legacy) {
    // VACUUM INTO captures committed WAL data in a standalone backup before any DDL.
    const filename = db.name;
    const backup = `${filename}.pre-v1-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.bak`;
    db.prepare('VACUUM INTO ?').run(backup);
    console.log(`Database migration backup: ${backup}`);
  }
  db.transaction(() => {
    const flights = legacy ? db.prepare('SELECT * FROM flights ORDER BY id').all() : [];
    const bookings = legacy ? db.prepare('SELECT * FROM bookings ORDER BY id').all() : [];
    if (legacy) {
      db.exec('ALTER TABLE bookings RENAME TO legacy_bookings; ALTER TABLE flights RENAME TO legacy_flights; DROP INDEX IF EXISTS bookings_flight_idx; DROP INDEX IF EXISTS flights_schedule_idx;');
    }
    db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    for (const row of flights) importFlight(db, row);
    for (const row of bookings) {
      db.prepare(`INSERT INTO bookings(id, reference, user_id, flight_instance_id, first_name, last_name, email, passengers, total_cents, created_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`).run(row.id, row.reference, row.flight_id, row.first_name, row.last_name, row.email, row.passengers, row.total_cents, row.created_at);
      const seats = availableSeats(db, row.flight_id);
      if (seats.length < row.passengers) throw new Error(`Legacy booking ${row.reference} exceeds capacity; migration rolled back`);
      for (let n = 0; n < row.passengers; n++) {
        addPassenger(db, row.id, row.flight_id, seats[n].id, {
          first_name: n === 0 ? row.first_name : 'Unknown',
          last_name: n === 0 ? row.last_name : `Traveler ${n + 1}`
        }, false);
      }
      db.prepare('INSERT INTO payments(booking_id, amount_cents, payment_status, payment_method, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(row.id, row.total_cents, 'simulated_paid', 'simulated', row.created_at);
    }
    if (legacy) db.exec('DROP TABLE legacy_bookings; DROP TABLE legacy_flights;');
    if (db.pragma('foreign_key_check').length) throw new Error('Migration foreign key verification failed');
    db.pragma('user_version = 2');
  }).immediate();
}

function seed(db) {
  if (db.prepare('SELECT COUNT(*) count FROM flight_instances').get().count) return;
  const routes = [
    ['NS 204', 'JFK', 'LAX', 7, 35, 10, 55, 28900, 28],
    ['NS 218', 'JFK', 'SFO', 9, 10, 12, 40, 32400, 30],
    ['NS 116', 'BOS', 'MIA', 8, 20, 11, 35, 19800, 24],
    ['NS 451', 'ORD', 'SEA', 12, 5, 14, 35, 25400, 26],
    ['NS 309', 'LAX', 'JFK', 14, 15, 22, 35, 31200, 28],
    ['NS 552', 'MIA', 'BOS', 16, 40, 19, 50, 21900, 24],
    ['NS 627', 'SFO', 'SEA', 10, 15, 12, 20, 14900, 26],
    ['NS 704', 'SEA', 'ORD', 11, 30, 17, 15, 23200, 26]
  ];
  const at = (day, hour, minute) => {
    const date = new Date();
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() + day);
    date.setUTCHours(hour, minute);
    return date.toISOString().slice(0, 16);
  };
  db.transaction(() => {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const yearEnd = Date.UTC(today.getUTCFullYear(), 11, 31);
    const days = Math.max(30, Math.round((yearEnd - today.getTime()) / 86400000));
    for (let day = 1; day <= days; day++) routes.forEach(([no, from, to, dh, dm, ah, am, price, seats], index) => {
      if ((day + index) % 3 !== 0) importFlight(db, { flight_no: no, origin: from, destination: to, departure: at(day, dh, dm), arrival: at(day, ah, am), price_cents: price, seats_total: seats });
    });
  }).immediate();
}

// Continue the demo's repeating three-day schedule without rewriting existing departures.
function extendDemoSchedule(db, endDate = `${new Date().getUTCFullYear()}-12-31`) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || !Number.isFinite(Date.parse(`${endDate}T00:00:00Z`)) || new Date(`${endDate}T00:00:00Z`).toISOString().slice(0, 10) !== endDate) throw new Error('Use a valid end date (YYYY-MM-DD).');
  const shift = (value, days) => new Date(Date.parse(`${value}:00Z`) + days * 86400000).toISOString().slice(0, 16);
  return db.transaction(() => {
    const routes = db.prepare(`SELECT f.id, max(fi.departure) AS latest FROM flights f
      JOIN aircraft a ON a.id=f.aircraft_id JOIN flight_instances fi ON fi.flight_id=f.id
      WHERE a.registration_number LIKE 'DEMO-%' GROUP BY f.id`).all();
    const insert = db.prepare('INSERT INTO flight_instances(flight_id,departure,arrival,price_cents) VALUES (?,?,?,?) ON CONFLICT(flight_id,departure) DO NOTHING');
    let added = 0;
    for (const route of routes) {
      const templates = db.prepare('SELECT * FROM flight_instances WHERE flight_id=? AND departure>? ORDER BY departure').all(route.id, shift(route.latest, -3));
      for (const template of templates) {
        for (let days = 3; shift(template.departure, days).slice(0, 10) <= endDate; days += 3) {
          added += insert.run(route.id, shift(template.departure, days), shift(template.arrival, days), template.price_cents).changes;
        }
      }
    }
    return added;
  }).immediate();
}

function openDatabase(filename, { seedDemo = true } = {}) {
  const db = new Database(filename);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    migrate(db);
    if (seedDemo) seed(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openDatabase, availableSeats, addPassenger, extendDemoSchedule };
