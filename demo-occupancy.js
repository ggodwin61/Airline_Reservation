const { randomInt } = require('node:crypto');
const { priceSeats } = require('./fare-pricing');

async function seedDemoOccupancy(db) {
  const { addPassenger } = require('./database');
  const departures = await db.prepare(`SELECT fi.id FROM flight_instances fi
    JOIN flights f ON f.id=fi.flight_id JOIN aircraft a ON a.id=f.aircraft_id
    WHERE a.registration_number LIKE 'DEMO-%' AND fi.departure>?
    ORDER BY fi.id`).all(new Date().toISOString().slice(0, 16));
  let added = 0;
  for (const departure of departures) {
    added += await db.transaction(async () => {
      const instance = await db.prepare('SELECT * FROM flight_instances WHERE id=? FOR UPDATE').get(departure.id);
      // A persistent marker prevents refilling seats after cancellations or restarts.
      const seats = await db.prepare(`SELECT s.id,s.seat_number,s.seat_class,
        EXISTS(SELECT 1 FROM seat_allocations sa WHERE sa.flight_instance_id=? AND sa.seat_id=s.id) occupied
        FROM seats s JOIN flights f ON f.aircraft_id=s.aircraft_id WHERE f.id=? ORDER BY s.id`)
        .all(instance.id, instance.flight_id);
      // Capacity is part of the marker so an expanded legacy cabin receives
      // passengers once for its new seats, without duplicating earlier ones.
      const prefix = `DEMO75-${instance.id}-${seats.length}-`;
      if (await db.prepare('SELECT id FROM bookings WHERE reference LIKE ? LIMIT 1').get(`${prefix}%`)) return 0;
      const cabin = await db.prepare(`SELECT c.layout_json FROM aircraft_cabins c
        JOIN flights f ON f.aircraft_id=c.aircraft_id WHERE f.id=?`).get(instance.flight_id);
      const free = priceSeats(instance.price_cents, seats, cabin ? JSON.parse(cabin.layout_json) : null)
        .filter(seat => !seat.occupied);
      const count = Math.max(0, Math.round(seats.length * 0.75) - (seats.length - free.length));
      for (let i = free.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [free[i], free[j]] = [free[j], free[i]];
      }
      const selected = free.slice(0, count);
      for (let offset = 0; offset < selected.length; offset += 6) {
        const group = selected.slice(offset, offset + 6);
        const total = group.reduce((sum, seat) => sum + seat.fare_cents, 0);
        const booking = await db.prepare(`INSERT INTO bookings
          (reference,user_id,flight_instance_id,first_name,last_name,email,passengers,total_cents)
          VALUES (?,NULL,?,'Demo','Passenger','demo-passengers@example.invalid',?,?)`)
          .run(`${prefix}${offset}`, instance.id, group.length, total);
        const bookingId = Number(booking.lastInsertRowid);
        for (const seat of group) {
          const passengerId = await addPassenger(db, bookingId, instance.id, seat.id,
            { first_name: 'Demo', last_name: 'Passenger', date_of_birth: '1990-01-01' }, true);
          await db.prepare(`INSERT INTO booking_passenger_fares
            (booking_id,passenger_id,amount_cents,cabin_name,fare_type) VALUES (?,?,?,?,?)`)
            .run(bookingId, passengerId, seat.fare_cents, seat.cabin_name, seat.fare_type);
        }
        await db.prepare(`INSERT INTO payments(booking_id,amount_cents,payment_status,payment_method)
          VALUES (?,?,'simulated_paid','simulated')`).run(bookingId, total);
      }
      return count;
    }).immediate();
  }
  return added;
}

module.exports = { seedDemoOccupancy };
