const crypto = require('node:crypto');
const { recordAudit } = require('./audit');
const { priceSeats, fareFingerprint } = require('./fare-pricing');
const { availableSeats, addPassenger } = require('./database');
const { validEmail } = require('./request-validation');
const { SeatSelectionError, CancellationError, validName: nameValid, validatePassengers, canCancel } = require('./booking-input');

const availableSql = `SELECT fi.id, f.flight_no, origin.code AS origin, destination.code AS destination,
  fi.departure, fi.arrival, fi.price_cents, a.model AS aircraft_model, a.seat_capacity AS seats_total,
  (SELECT COUNT(*) FROM seats s WHERE s.aircraft_id = f.aircraft_id) -
  (SELECT COUNT(*) FROM seat_allocations sa WHERE sa.flight_instance_id = fi.id) AS seats_left
  FROM flight_instances fi JOIN flights f ON f.id = fi.flight_id
  JOIN airports origin ON origin.id = f.origin_airport_id
  JOIN airports destination ON destination.id = f.destination_airport_id
  JOIN aircraft a ON a.id = f.aircraft_id`;

function createReservationService(db) {
  const getFlight = async id => (await db.prepare(`SELECT * FROM (${availableSql}) AS available_flights WHERE id = ?`).get(id));
  const getCabinProfile = async instanceId => {
    const row=await db.prepare(`SELECT c.layout_json FROM aircraft_cabins c JOIN flights f ON f.aircraft_id=c.aircraft_id
      JOIN flight_instances fi ON fi.flight_id=f.id WHERE fi.id=?`).get(instanceId);
    return row ? JSON.parse(row.layout_json) : null;
  };
  const create = db.transaction(async input => {
    if (input.requestKey) {
      const fingerprint = crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
      await db.prepare(`INSERT INTO booking_requests(request_key, fingerprint) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE request_key=request_key`).run(input.requestKey, fingerprint);
      const request = await db.prepare('SELECT * FROM booking_requests WHERE request_key=? FOR UPDATE').get(input.requestKey);
      if (request.fingerprint !== fingerprint) throw new SeatSelectionError('This booking form was already used with different details. Start a new booking.');
      if (request.booking_id) return await db.prepare('SELECT id, reference, total_cents FROM bookings WHERE id=?').get(request.booking_id);
    }
    // Serialize reservations for this departure before checking remaining seats.
    await db.prepare('SELECT id FROM flight_instances WHERE id=? FOR UPDATE').get(input.flightInstanceId);
    const flight = (await getFlight(input.flightInstanceId));
    if (!flight) throw new Error('Flight not found.');
    if (flight.departure <= new Date().toISOString().slice(0, 16)) throw new Error('This flight is no longer available.');
    const travelers = input.travelers;
    if (!Array.isArray(travelers) || travelers.length < 1 || travelers.length > 6) throw new Error('Choose 1 to 6 travelers.');
    if (flight.seats_left < travelers.length) throw new SeatSelectionError('There are not enough seats left on this flight. Please select seats again or choose another flight.');
    let contact;
    if (input.guest) {
      contact = input.contact;
    } else {
      if (!Number.isInteger(input.userId)) throw new Error('A valid user is required.');
      contact = (await db.prepare('SELECT first_name, last_name, email FROM users WHERE id = ?').get(input.userId));
      if (!contact) throw new Error('User not found.');
    }
    if (!contact || !nameValid(contact.first_name) || !nameValid(contact.last_name) || typeof contact.email !== 'string' ||
      !validEmail(contact.email)) throw new Error('Enter valid contact details.');
    if (!input.incomplete) validatePassengers(travelers);
    for (const traveler of travelers) {
      if (!nameValid(traveler.first_name) || !nameValid(traveler.last_name)) throw new Error('Enter valid passenger names.');
      if (traveler.gender != null && (typeof traveler.gender !== 'string' || traveler.gender.length > 40)) throw new Error('Enter a valid gender value.');
    }
    const profile=await getCabinProfile(flight.id);
    const allSeats=await db.prepare(`SELECT s.id,s.seat_number,s.seat_class FROM seats s JOIN flights f ON f.aircraft_id=s.aircraft_id
      JOIN flight_instances fi ON fi.flight_id=f.id WHERE fi.id=? ORDER BY s.id FOR UPDATE`).all(flight.id);
    const priced=priceSeats(flight.price_cents,allSeats,profile);
    if(input.expectedFareFingerprint && input.expectedFareFingerprint!==fareFingerprint(flight.id,priced)) throw new SeatSelectionError('Seat prices have changed. Review the updated prices before confirming again.');
    const freeIds=new Set((await availableSeats(db,flight.id)).map(seat=>seat.id));
    let freeSeats=priced.filter(seat=>freeIds.has(seat.id));
    if (input.guest) freeSeats=freeSeats.filter(seat=>seat.fare_type==='economy');
    if (freeSeats.length<travelers.length) throw new SeatSelectionError(input.guest ? 'There are not enough Economy seats for this guest booking. Log in to choose another cabin.' : 'There are not enough seats left on this flight.');
    // Reserve explicit choices first so an automatic choice cannot consume one.
    const selected = new Set();
    const choices = travelers.map(traveler => {
      if (traveler.seat_id == null) {
        if (input.requireManualSeats) throw new SeatSelectionError('Choose one seat per passenger. Please select seats again.');
        return null;
      }
      if (!Number.isInteger(traveler.seat_id) || !freeSeats.some(seat => seat.id === traveler.seat_id) || selected.has(traveler.seat_id)) {
        throw new SeatSelectionError('Selected seat is unavailable, duplicated, or does not belong to this flight. Please select seats again.');
      }
      selected.add(traveler.seat_id);
      return traveler.seat_id;
    });
    for (let n = 0; n < travelers.length; n++) {
      if (choices[n] === null) {
        choices[n] = freeSeats.find(seat => !selected.has(seat.id)).id;
        selected.add(choices[n]);
      }
    }
    const chosen=choices.map(id=>freeSeats.find(seat=>seat.id===id));
    const total=chosen.reduce((sum,seat)=>sum+seat.fare_cents,0);
    if (!Number.isSafeInteger(total) || total>2147483647) throw new Error('Fare exceeds the supported amount.');
    const reference = `NS${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const bookingId = Number((await db.prepare(`INSERT INTO bookings(reference, user_id, flight_instance_id, first_name, last_name, email, passengers, total_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(reference, input.guest ? null : input.userId, flight.id,
      contact.first_name.trim(), contact.last_name.trim(), contact.email.trim().toLowerCase(), travelers.length, total)).lastInsertRowid);
    for (let n = 0; n < travelers.length; n++) {
      const passengerId=await addPassenger(db, bookingId, flight.id, choices[n], {
        ...travelers[n], first_name: travelers[n].first_name.trim(), last_name: travelers[n].last_name.trim()
      }, !input.incomplete);
      await db.prepare('INSERT INTO booking_passenger_fares(booking_id,passenger_id,amount_cents,cabin_name,fare_type) VALUES (?,?,?,?,?)')
        .run(bookingId,passengerId,chosen[n].fare_cents,chosen[n].cabin_name,chosen[n].fare_type);
    }
    (await db.prepare('INSERT INTO payments(booking_id, amount_cents, payment_status, payment_method) VALUES (?, ?, ?, ?)')
      .run(bookingId, total, 'simulated_paid', 'simulated'));
    if (input.requestKey) await db.prepare('UPDATE booking_requests SET booking_id=? WHERE request_key=?').run(bookingId, input.requestKey);
    return { id: bookingId, reference, total_cents: total };
  });

  const cancelConfirmed = db.transaction(async ({ reference, userId, admin }) => {
    if (admin && (await db.prepare('SELECT role FROM users WHERE id=?').get(userId))?.role !== 'admin') {
      throw new CancellationError('Administrator access is required.');
    }
    const booking = (await db.prepare(`SELECT b.id, b.status, fi.departure FROM bookings b
      JOIN flight_instances fi ON fi.id = b.flight_instance_id
      WHERE b.reference = ? AND (? = 1 OR b.user_id = ?) FOR UPDATE`).get(reference, admin ? 1 : 0, userId));
    if (!booking) throw new CancellationError('Booking not found or access denied.');
    if (booking.status === 'cancelled') throw new CancellationError('This booking has already been cancelled.');
    if (!canCancel(booking)) throw new CancellationError('Bookings cannot be cancelled after departure.');
    (await db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?").run(booking.id));
    if (admin) await recordAudit(db, userId, 'cancel', 'bookings', reference);
  });

  return {
    availableSql,
    getFlight,
    getCabinProfile,
    async getSeats(instanceId) {
      return (await db.prepare(`SELECT s.id, s.seat_number, s.seat_class,
        EXISTS(SELECT 1 FROM seat_allocations sa WHERE sa.flight_instance_id = fi.id AND sa.seat_id = s.id) AS occupied
        FROM seats s JOIN flights f ON f.aircraft_id = s.aircraft_id JOIN flight_instances fi ON fi.flight_id = f.id
        WHERE fi.id = ? ORDER BY s.id`).all(instanceId));
    },
    async getPassengerDetails(bookingId) {
      return (await db.prepare(`SELECT p.first_name, p.last_name, p.date_of_birth, p.gender, s.seat_number, s.seat_class, bp.details_complete, pf.amount_cents AS fare_cents, pf.cabin_name, pf.fare_type
        FROM booking_passengers bp JOIN passengers p ON p.id = bp.passenger_id JOIN seats s ON s.id = bp.assigned_seat_id
        LEFT JOIN booking_passenger_fares pf ON pf.booking_id=bp.booking_id AND pf.passenger_id=bp.passenger_id
        WHERE bp.booking_id = ? ORDER BY p.id`).all(bookingId));
    },
    async getPaymentDetails(bookingId) {
      return (await db.prepare('SELECT amount_cents, payment_status, payment_method, created_at FROM payments WHERE booking_id = ? ORDER BY id').all(bookingId));
    },
    // Authenticated routes supply userId from the server session, never the form.
    async createBooking({ userId, flightInstanceId, passengers, requireManualSeats = false, requestKey, expectedFareFingerprint }) {
      return (await create.immediate({ userId, flightInstanceId, travelers: passengers, guest: false, requireManualSeats, requestKey, expectedFareFingerprint }));
    },
    async createFormBooking({ userId, flightInstanceId, first_name, last_name, passengers }) {
      if (!Number.isInteger(passengers) || passengers < 1 || passengers > 6) throw new Error('Choose 1 to 6 travelers.');
      return (await create.immediate({ userId, flightInstanceId, guest: false, incomplete: true,
        travelers: Array.from({ length: passengers }, (_, n) => ({
          first_name: n === 0 ? first_name : 'Unknown', last_name: n === 0 ? last_name : `Traveler ${n + 1}`
        })) }));
    },
    async createGuestBooking({ flightInstanceId, first_name, last_name, email, passengers, requestKey, expectedFareFingerprint }) {
      validatePassengers(passengers);
      return await create.immediate({ flightInstanceId, guest: true, requestKey, expectedFareFingerprint, contact: { first_name, last_name, email },
        travelers: passengers.map(({ seat_id, ...passenger }) => passenger) });
    },
    async cancelOwnedBooking({ reference, userId }) {
      return (await cancelConfirmed.immediate({ reference, userId, admin: false }));
    },
    async cancelAdminBooking({ reference, userId }) {
      return (await cancelConfirmed.immediate({ reference, userId, admin: true }));
    },
    async cancelBooking({ bookingId, userId }) {
      return (await db.transaction(async () => {
        const user = (await db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId ?? null));
        const booking = (await db.prepare('SELECT * FROM bookings WHERE id = ? FOR UPDATE').get(bookingId));
        if (!user || !booking || (booking.user_id !== user.id && user.role !== 'admin')) throw new Error('Booking not found or access denied.');
        if (booking.status === 'cancelled') return false;
        (await db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?").run(bookingId));
        return true;
      }).immediate());
    },
    async getOwnedBookings(userId) {
      return (await db.prepare(`SELECT b.id, b.reference, b.first_name, b.last_name, b.passengers, b.total_cents, b.status,
        b.created_at, b.cancelled_at, f.flight_no, origin.code AS origin, destination.code AS destination, fi.departure, fi.arrival,
        CASE WHEN b.status = 'cancelled' THEN 'Simulated refund' ELSE 'Simulated payment' END AS payment_status
        FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
        JOIN flights f ON f.id = fi.flight_id JOIN airports origin ON origin.id = f.origin_airport_id
        JOIN airports destination ON destination.id = f.destination_airport_id
        WHERE b.user_id = ? ORDER BY b.created_at DESC, b.id DESC`).all(userId));
    },
    async getOwnedBooking(reference, userId) {
      return (await db.prepare(`SELECT b.*, f.flight_no, origin.code AS origin, destination.code AS destination, fi.departure, fi.arrival,
        CASE WHEN b.status = 'cancelled' THEN 'Simulated refund' ELSE 'Simulated payment' END AS payment_status
        FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
        JOIN flights f ON f.id = fi.flight_id JOIN airports origin ON origin.id = f.origin_airport_id
        JOIN airports destination ON destination.id = f.destination_airport_id
        WHERE b.reference = ? AND b.user_id = ?`).get(reference, userId));
    },
    async getConfirmation(reference, email) {
      return (await db.prepare(`SELECT b.*, f.flight_no, origin.code AS origin, destination.code AS destination,
        fi.departure, fi.arrival, CASE WHEN b.status = 'cancelled' THEN 'Simulated refund' ELSE 'Simulated payment' END AS payment_status
        FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
        JOIN flights f ON f.id = fi.flight_id
        JOIN airports origin ON origin.id = f.origin_airport_id JOIN airports destination ON destination.id = f.destination_airport_id
        WHERE b.reference = ? AND b.email = ? AND b.user_id IS NULL`).get(reference, email));
    }
  };
}

module.exports = { createReservationService };
