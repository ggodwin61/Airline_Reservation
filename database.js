const fs = require('node:fs');
const path = require('node:path');

const airportData = {
  JFK: ['John F. Kennedy International', 'New York', 'NY'],
  LAX: ['Los Angeles International', 'Los Angeles', 'CA'],
  SFO: ['San Francisco International', 'San Francisco', 'CA'],
  BOS: ['Boston Logan International', 'Boston', 'MA'],
  MIA: ['Miami International', 'Miami', 'FL'],
  ORD: ["Chicago O'Hare International", 'Chicago', 'IL'],
  SEA: ['Seattle-Tacoma International', 'Seattle', 'WA']
};

async function ensureAirport(db, code) {
  const known = airportData[code];
  const data = known || [code, code, null];
  (await db.prepare('INSERT INTO airports(code, name, city, state, country) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE code=code')
    .run(code, ...data, known ? 'US' : 'Unknown'));
  return (await db.prepare('SELECT id FROM airports WHERE code = ?').get(code)).id;
}

async function importFlight(db, row) {
  const origin = (await ensureAirport(db, row.origin));
  const destination = (await ensureAirport(db, row.destination));
  let flight = (await db.prepare('SELECT f.*, a.seat_capacity FROM flights f JOIN aircraft a ON a.id = f.aircraft_id WHERE flight_no = ?').get(row.flight_no));
  if (flight && (flight.origin_airport_id !== origin || flight.destination_airport_id !== destination || flight.seat_capacity !== row.seats_total)) {
    throw new Error(`Legacy flight ${row.flight_no} has inconsistent route/capacity; migration rolled back`);
  }
  if (!flight) {
    const aircraftId = Number((await db.prepare('INSERT INTO aircraft(model, registration_number, seat_capacity) VALUES (?, ?, ?)')
      .run('Demo aircraft', `DEMO-${row.flight_no.replace(/\s/g, '')}`, row.seats_total)).lastInsertRowid);
    const insertSeat = db.prepare('INSERT INTO seats(aircraft_id, seat_number, seat_class) VALUES (?, ?, ?)');
    for (let n = 0; n < row.seats_total; n++) (await insertSeat.run(aircraftId, `${Math.floor(n / 4) + 1}${'ABCD'[n % 4]}`, 'economy'));
    const id = Number((await db.prepare('INSERT INTO flights(flight_no, origin_airport_id, destination_airport_id, aircraft_id) VALUES (?, ?, ?, ?)')
      .run(row.flight_no, origin, destination, aircraftId)).lastInsertRowid);
    flight = { id };
  }
  (await db.prepare('INSERT INTO flight_instances(id, flight_id, departure, arrival, price_cents) VALUES (?, ?, ?, ?, ?)')
    .run(row.id ?? null, flight.id, row.departure, row.arrival, row.price_cents));
}

async function availableSeats(db, instanceId) {
  return (await db.prepare(`SELECT s.id, s.seat_number, s.seat_class FROM seats s JOIN flights f ON f.aircraft_id = s.aircraft_id
    JOIN flight_instances fi ON fi.flight_id = f.id
    WHERE fi.id = ? AND NOT EXISTS (SELECT 1 FROM seat_allocations sa WHERE sa.flight_instance_id = fi.id AND sa.seat_id = s.id)
    ORDER BY s.id`).all(instanceId));
}

async function addPassenger(db, bookingId, instanceId, seatId, passenger, complete) {
  const id = Number((await db.prepare('INSERT INTO passengers(first_name, last_name, date_of_birth, gender) VALUES (?, ?, ?, ?)')
    .run(passenger.first_name, passenger.last_name, passenger.date_of_birth ?? null, passenger.gender ?? null)).lastInsertRowid);
  (await db.prepare('INSERT INTO booking_passengers(booking_id, passenger_id, assigned_seat_id, details_complete) VALUES (?, ?, ?, ?)')
    .run(bookingId, id, seatId, complete ? 1 : 0));
  (await db.prepare('INSERT INTO seat_allocations(booking_id, passenger_id, flight_instance_id, seat_id) VALUES (?, ?, ?, ?)')
    .run(bookingId, id, instanceId, seatId));
  return id;
}

async function seed(db) {
  if ((await db.prepare('SELECT COUNT(*) count FROM flight_instances').get()).count) return;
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
  (await db.transaction(async () => {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const yearEnd = Date.UTC(today.getUTCFullYear(), 11, 31);
    const days = Math.max(30, Math.round((yearEnd - today.getTime()) / 86400000));
    for (let day = 1; day <= days; day++) for (const [index, [no, from, to, dh, dm, ah, am, price, seats]] of routes.entries()) {
      if ((day + index) % 3 !== 0) (await importFlight(db, { flight_no: no, origin: from, destination: to, departure: at(day, dh, dm), arrival: at(day, ah, am), price_cents: price, seats_total: seats }));
    }
  }).immediate());
}

// Continue the demo's repeating three-day schedule without rewriting existing departures.
async function extendDemoSchedule(db, endDate = `${new Date().getUTCFullYear()}-12-31`) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || !Number.isFinite(Date.parse(`${endDate}T00:00:00Z`)) || new Date(`${endDate}T00:00:00Z`).toISOString().slice(0, 10) !== endDate) throw new Error('Use a valid end date (YYYY-MM-DD).');
  const shift = (value, days) => new Date(Date.parse(`${value}:00Z`) + days * 86400000).toISOString().slice(0, 16);
  return (await db.transaction(async () => {
    const routes = (await db.prepare(`SELECT f.id, max(fi.departure) AS latest FROM flights f
      JOIN aircraft a ON a.id=f.aircraft_id JOIN flight_instances fi ON fi.flight_id=f.id
      WHERE a.registration_number LIKE 'DEMO-%' GROUP BY f.id`).all());
    const insert = db.prepare('INSERT INTO flight_instances(flight_id,departure,arrival,price_cents) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE flight_id=flight_id');
    let added = 0;
    for (const route of routes) {
      const templates = (await db.prepare('SELECT * FROM flight_instances WHERE flight_id=? AND departure>? ORDER BY departure').all(route.id, shift(route.latest, -3)));
      for (const template of templates) {
        for (let days = 3; shift(template.departure, days).slice(0, 10) <= endDate; days += 3) {
          if (!(await db.prepare('SELECT id FROM flight_instances WHERE flight_id=? AND departure=?').get(route.id, shift(template.departure, days)))) {
            (await insert.run(route.id, shift(template.departure, days), shift(template.arrival, days), template.price_cents));
            added++;
          }
        }
      }
    }
    return added;
  }).immediate());
}

async function openDatabase(options = {}, { seedDemo = process.env.SEED_DEMO !== '0', populateDemoCabins = true } = {}) {
  if (typeof options !== 'object' || options === null) throw new Error('Use MySQL connection options, not a SQLite filename.');
  const mysql = require('mysql2/promise');
  const { createDatabase, connectionOptions } = require('./mysql-client');
  const pool = mysql.createPool({ ...connectionOptions(), ...options });
  pool.on('connection', connection => {
    connection.query("SET time_zone = '+00:00'");
    connection.query("SET SESSION sql_mode = CONCAT_WS(',', @@sql_mode, 'STRICT_TRANS_TABLES')");
  });
  const db = createDatabase(pool);
  try {
    await initialize(db);
    if (seedDemo) await db.transaction(async () => {
      await db.prepare('SELECT version FROM schema_migrations WHERE version=1 FOR UPDATE').get();
      await seed(db);
      if (populateDemoCabins) {
        await require('./demo-aircraft').assignDemoAircraft(db);
        await require('./demo-occupancy').seedDemoOccupancy(db);
      }
    }).immediate();
    return db;
  } catch (error) { await db.close(); throw error; }
}

async function initialize(db) {
  // DDL implicitly commits in MySQL. A named lock serializes initialization;
  // the version marker is written only after every table and trigger succeeds.
  await db.withConnection(async () => {
    const lock = await db.prepare("SELECT GET_LOCK(CONCAT(DATABASE(), ':schema'), 30) AS acquired").get();
    if (lock.acquired !== 1) throw new Error('Database initialization lock timed out.');
    try {
      await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY) ENGINE=InnoDB');
      if (await db.prepare('SELECT version FROM schema_migrations WHERE version=1').get()) {
        await initializeBeta(db);
        await initializeAircraft(db);
        await initializeFares(db);
        return;
      }
      const existing = await db.prepare("SELECT COUNT(*) AS count FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='users'").get();
      if (existing.count) throw new Error('Incomplete or unrecognized MySQL schema. Use a new empty database or restore a backup.');
      const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
      const [tables, triggers] = sql.split('DELIMITER $$');
      for (const statement of tables.split(';')) if (statement.trim()) await db.exec(statement);
      for (const statement of triggers.replace('DELIMITER ;', '').split('$$')) if (statement.trim()) await db.exec(statement);
      await db.prepare('INSERT INTO schema_migrations(version) VALUES (1)').run();
      await initializeBeta(db);
      await initializeAircraft(db);
      await initializeFares(db);
    } finally { await db.prepare("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':schema'))").get(); }
  });
}

module.exports = { openDatabase, availableSeats, addPassenger, extendDemoSchedule };

async function initializeBeta(db) {
  if (await db.prepare('SELECT version FROM schema_migrations WHERE version=2').get()) return;
  const sql = fs.readFileSync(path.join(__dirname, 'beta-schema.sql'), 'utf8');
  for (const statement of sql.split(';')) if (statement.trim()) await db.exec(statement);
  await db.prepare('INSERT INTO schema_migrations(version) VALUES (2)').run();
}

async function initializeAircraft(db) {
  if (await db.prepare('SELECT version FROM schema_migrations WHERE version=3').get()) return;
  const sql = fs.readFileSync(path.join(__dirname, 'aircraft-schema.sql'), 'utf8');
  for (const statement of sql.split(';')) if (statement.trim()) await db.exec(statement);
  await db.prepare('INSERT INTO schema_migrations(version) VALUES (3)').run();
}

async function initializeFares(db) {
  if (await db.prepare('SELECT version FROM schema_migrations WHERE version=4').get()) return;
  const sql = fs.readFileSync(path.join(__dirname, 'fare-schema.sql'), 'utf8');
  for (const statement of sql.split(';')) if (statement.trim()) await db.exec(statement);
  await db.prepare('INSERT INTO schema_migrations(version) VALUES (4)').run();
}
