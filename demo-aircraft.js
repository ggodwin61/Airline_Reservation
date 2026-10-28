const { randomInt } = require('node:crypto');
const { templates, templateSeats } = require('./aircraft-templates');

// Assign once, so refreshing or restarting never changes a flight's seat map.
async function assignDemoAircraft(db) {
  return db.transaction(async () => {
    // Booked flights cannot switch aircraft or rename historical seats. Expand
    // their original 2–2 inventory in place into a 76-seat regional cabin.
    const bookedAircraft = await db.prepare(`SELECT DISTINCT a.id FROM aircraft a
      JOIN flights f ON f.aircraft_id=a.id
      WHERE a.model='Demo aircraft' AND a.registration_number LIKE 'DEMO-%'
      AND EXISTS (SELECT 1 FROM flight_instances fi JOIN bookings b ON b.flight_instance_id=fi.id WHERE fi.flight_id=f.id)
      ORDER BY a.id`).all();
    for (const aircraft of bookedAircraft) {
      await db.prepare('SELECT id FROM aircraft WHERE id=? FOR UPDATE').get(aircraft.id);
      const existing = await db.prepare('SELECT seat_number,seat_class FROM seats WHERE aircraft_id=?').all(aircraft.id);
      const labels = new Set(existing.map(seat => seat.seat_number));
      const expected = new Set(Array.from({ length: 76 }, (_, n) => `${Math.floor(n / 4) + 1}${'ABCD'[n % 4]}`));
      if (existing.some(seat => seat.seat_class !== 'economy' || !expected.has(seat.seat_number))) {
        throw new Error('Legacy demo cabin has unexpected seats; cannot safely expand it.');
      }
      await db.prepare('UPDATE aircraft SET model=?,seat_capacity=76 WHERE id=?').run('Embraer 175', aircraft.id);
      for (const label of expected) {
        if (!labels.has(label)) await db.prepare('INSERT INTO seats(aircraft_id,seat_number,seat_class) VALUES (?,?,?)')
          .run(aircraft.id, label, 'economy');
      }
    }
    const flights = await db.prepare(`SELECT f.id FROM flights f
      JOIN aircraft a ON a.id=f.aircraft_id
      WHERE a.model='Demo aircraft' AND a.registration_number LIKE 'DEMO-%'
      AND NOT EXISTS (SELECT 1 FROM flight_instances fi JOIN bookings b ON b.flight_instance_id=fi.id WHERE fi.flight_id=f.id)
      ORDER BY f.id FOR UPDATE`).all();
    const choices = [...templates];
    for (let i = choices.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    for (const [index, flight] of flights.entries()) {
      const template = choices[index % choices.length];
      const registration = `DEMO-CABIN-${flight.id}`;
      let aircraft = await db.prepare('SELECT id FROM aircraft WHERE registration_number=?').get(registration);
      if (!aircraft) {
        const result = await db.prepare('INSERT INTO aircraft(model,registration_number,seat_capacity) VALUES (?,?,?)')
          .run(template.model, registration, template.capacity);
        aircraft = { id: Number(result.lastInsertRowid) };
        for (const seat of templateSeats(template)) {
          await db.prepare('INSERT INTO seats(aircraft_id,seat_number,seat_class) VALUES (?,?,?)')
            .run(aircraft.id, seat.seat_number, seat.seat_class);
        }
        await db.prepare('INSERT INTO aircraft_cabins(aircraft_id,template_id,layout_json) VALUES (?,?,?)')
          .run(aircraft.id, template.id, JSON.stringify(template));
      }
      await db.prepare('UPDATE flights SET aircraft_id=? WHERE id=?').run(aircraft.id, flight.id);
    }
    return flights.length;
  }).immediate();
}

module.exports = { assignDemoAircraft };
