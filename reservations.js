const crypto = require('node:crypto');
const { availableSeats, addPassenger } = require('./database');
const { validEmail } = require('./request-validation');
const { SeatSelectionError, CancellationError, validName: nameValid, validatePassengers, canCancel } = require('./booking-input');

const availableSql = `SELECT fi.id, f.flight_no, origin.code AS origin, destination.code AS destination,
  fi.departure, fi.arrival, fi.price_cents, a.seat_capacity AS seats_total,
  (SELECT COUNT(*) FROM seats s WHERE s.aircraft_id = f.aircraft_id) -
  (SELECT COUNT(*) FROM seat_allocations sa WHERE sa.flight_instance_id = fi.id) AS seats_left
  FROM flight_instances fi JOIN flights f ON f.id = fi.flight_id
  JOIN airports origin ON origin.id = f.origin_airport_id
  JOIN airports destination ON destination.id = f.destination_airport_id
  JOIN aircraft a ON a.id = f.aircraft_id`;

function createReservationService(db) {
  const getFlight = id => db.prepare(`SELECT * FROM (${availableSql}) WHERE id = ?`).get(id);
  const create = db.transaction(input => {
    const flight = getFlight(input.flightInstanceId);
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
      contact = db.prepare('SELECT first_name, last_name, email FROM users WHERE id = ?').get(input.userId);
      if (!contact) throw new Error('User not found.');
    }
    if (!contact || !nameValid(contact.first_name) || !nameValid(contact.last_name) || typeof contact.email !== 'string' ||
      !validEmail(contact.email)) throw new Error('Enter valid contact details.');
    if (!input.guest && !input.incomplete) validatePassengers(travelers);
    for (const traveler of travelers) {
      if (!nameValid(traveler.first_name) || !nameValid(traveler.last_name)) throw new Error('Enter valid passenger names.');
      if (traveler.gender != null && (typeof traveler.gender !== 'string' || traveler.gender.length > 40)) throw new Error('Enter a valid gender value.');
    }
    const total = flight.price_cents * travelers.length;
    if (!Number.isSafeInteger(total)) throw new Error('Fare exceeds the supported amount.');
    const reference = `NS${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const bookingId = Number(db.prepare(`INSERT INTO bookings(reference, user_id, flight_instance_id, first_name, last_name, email, passengers, total_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(reference, input.guest ? null : input.userId, flight.id,
      contact.first_name.trim(), contact.last_name.trim(), contact.email.trim().toLowerCase(), travelers.length, total).lastInsertRowid);
    const freeSeats = availableSeats(db, flight.id);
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
      addPassenger(db, bookingId, flight.id, choices[n], {
        ...travelers[n], first_name: travelers[n].first_name.trim(), last_name: travelers[n].last_name.trim()
      }, !input.guest && !input.incomplete);
    }
    db.prepare('INSERT INTO payments(booking_id, amount_cents, payment_status, payment_method) VALUES (?, ?, ?, ?)')
      .run(bookingId, total, 'simulated_paid', 'simulated');
    return { id: bookingId, reference, total_cents: total };
  });

  const cancelConfirmed = db.transaction(({ reference, userId, admin }) => {
    if (admin && db.prepare('SELECT role FROM users WHERE id=?').get(userId)?.role !== 'admin') {
      throw new CancellationError('Administrator access is required.');
    }
    const booking = db.prepare(`SELECT b.id, b.status, fi.departure FROM bookings b
      JOIN flight_instances fi ON fi.id = b.flight_instance_id
      WHERE b.reference = ? AND (? = 1 OR b.user_id = ?)`).get(reference, admin ? 1 : 0, userId);
    if (!booking) throw new CancellationError('Booking not found or access denied.');
    if (booking.status === 'cancelled') throw new CancellationError('This booking has already been cancelled.');
    if (!canCancel(booking)) throw new CancellationError('Bookings cannot be cancelled after departure.');
    db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?").run(booking.id);
  });

  return {
    availableSql,
    getFlight,
    getSeats(instanceId) {
      return db.prepare(`SELECT s.id, s.seat_number, s.seat_class,
        EXISTS(SELECT 1 FROM seat_allocations sa WHERE sa.flight_instance_id = fi.id AND sa.seat_id = s.id) AS occupied
        FROM seats s JOIN flights f ON f.aircraft_id = s.aircraft_id JOIN flight_instances fi ON fi.flight_id = f.id
        WHERE fi.id = ? ORDER BY s.id`).all(instanceId);
    },
    getPassengerDetails(bookingId) {
      return db.prepare(`SELECT p.first_name, p.last_name, p.date_of_birth, p.gender, s.seat_number, s.seat_class, bp.details_complete
        FROM booking_passengers bp JOIN passengers p ON p.id = bp.passenger_id JOIN seats s ON s.id = bp.assigned_seat_id
        WHERE bp.booking_id = ? ORDER BY p.id`).all(bookingId);
    },
    getPaymentDetails(bookingId) {
      return db.prepare('SELECT amount_cents, payment_status, payment_method, created_at FROM payments WHERE booking_id = ? ORDER BY id').all(bookingId);
    },
    // Authenticated routes supply userId from the server session, never the form.
    createBooking({ userId, flightInstanceId, passengers, requireManualSeats = false }) {
      return create.immediate({ userId, flightInstanceId, travelers: passengers, guest: false, requireManualSeats });
    },
    createFormBooking({ userId, flightInstanceId, first_name, last_name, passengers }) {
      if (!Number.isInteger(passengers) || passengers < 1 || passengers > 6) throw new Error('Choose 1 to 6 travelers.');
      return create.immediate({ userId, flightInstanceId, guest: false, incomplete: true,
        travelers: Array.from({ length: passengers }, (_, n) => ({
          first_name: n === 0 ? first_name : 'Unknown', last_name: n === 0 ? last_name : `Traveler ${n + 1}`
        })) });
    },
    createGuestBooking({ flightInstanceId, first_name, last_name, email, passengers }) {
      if (!Number.isInteger(passengers) || passengers < 1 || passengers > 6) throw new Error('Choose 1 to 6 travelers.');
      return create.immediate({ flightInstanceId, guest: true, contact: { first_name, last_name, email },
        travelers: Array.from({ length: passengers }, (_, n) => ({
          first_name: n === 0 ? first_name : 'Unknown', last_name: n === 0 ? last_name : `Traveler ${n + 1}`
        })) });
    },
    cancelOwnedBooking({ reference, userId }) {
      return cancelConfirmed.immediate({ reference, userId, admin: false });
    },
    cancelAdminBooking({ reference, userId }) {
      return cancelConfirmed.immediate({ reference, userId, admin: true });
    },
    cancelBooking({ bookingId, userId }) {
      return db.transaction(() => {
        const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId ?? null);
        const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        if (!user || !booking || (booking.user_id !== user.id && user.role !== 'admin')) throw new Error('Booking not found or access denied.');
        if (booking.status === 'cancelled') return false;
        db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?").run(bookingId);
        return true;
      }).immediate();
    },
    getOwnedBookings(userId) {
      return db.prepare(`SELECT b.id, b.reference, b.first_name, b.last_name, b.passengers, b.total_cents, b.status,
        b.created_at, b.cancelled_at, f.flight_no, origin.code AS origin, destination.code AS destination, fi.departure, fi.arrival,
        CASE WHEN b.status = 'cancelled' THEN 'Simulated refund' ELSE 'Simulated payment' END AS payment_status
        FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
        JOIN flights f ON f.id = fi.flight_id JOIN airports origin ON origin.id = f.origin_airport_id
        JOIN airports destination ON destination.id = f.destination_airport_id
        WHERE b.user_id = ? ORDER BY b.created_at DESC, b.id DESC`).all(userId);
    },
    getOwnedBooking(reference, userId) {
      return db.prepare(`SELECT b.*, f.flight_no, origin.code AS origin, destination.code AS destination, fi.departure, fi.arrival,
        CASE WHEN b.status = 'cancelled' THEN 'Simulated refund' ELSE 'Simulated payment' END AS payment_status
        FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
        JOIN flights f ON f.id = fi.flight_id JOIN airports origin ON origin.id = f.origin_airport_id
        JOIN airports destination ON destination.id = f.destination_airport_id
        WHERE b.reference = ? AND b.user_id = ?`).get(reference, userId);
    },
    getConfirmation(reference, email) {
      return db.prepare(`SELECT b.*, f.flight_no, origin.code AS origin, destination.code AS destination,
        fi.departure, fi.arrival, CASE WHEN b.status = 'cancelled' THEN 'Simulated refund' ELSE 'Simulated payment' END AS payment_status
        FROM bookings b JOIN flight_instances fi ON fi.id = b.flight_instance_id
        JOIN flights f ON f.id = fi.flight_id
        JOIN airports origin ON origin.id = f.origin_airport_id JOIN airports destination ON destination.id = f.destination_airport_id
        WHERE b.reference = ? AND b.email = ? AND b.user_id IS NULL`).get(reference, email);
    }
  };
}

module.exports = { createReservationService };
