const express = require('express');
const { searchInput } = require('./request-validation');
const { RegistrationError } = require('./auth');
const { validatePassengers, BookingValidationError, CancellationError, canCancel } = require('./booking-input');
const { priceSeats, fareFingerprint } = require('./fare-pricing');
const { cabinLayout } = require('./cabin-layout');
const { issueBookingToken, bookingRequestKey, issueFareQuote, readFareQuote } = require('./booking-request');

function createMobileAPI({ db, auth, reservations }) {
  const router = express.Router();
  const session = (req, res) => ({ user: req.user || null, csrf: res.locals.csrfToken });
  router.get('/session', (req, res) => res.json(session(req, res)));
  router.post('/register', async (req, res) => {
    try { await auth.register(req.body); res.status(201).json({ ok: true }); }
    catch (error) { if (error instanceof RegistrationError) return res.status(400).json({ error: error.message }); throw error; }
  });
  router.post('/login', async (req, res, next) => {
    const user = await auth.authenticate(req.body.email, req.body.password);
    if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.userId = user.id;
      req.session.credentialHash = user.credentialHash;
      req.session.csrfToken = require('node:crypto').randomBytes(32).toString('hex');
      req.session.save(error => {
        if (error) return next(error);
        const { credentialHash, ...safeUser } = user;
        res.json({ user: safeUser, csrf: req.session.csrfToken });
      });
    });
  });
  router.post('/logout', (req, res, next) => req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('northstar.sid', { path: '/' });
    res.json({ ok: true });
  }));
  router.get('/airports', async (req, res) => res.json({ airports: await db.prepare('SELECT code,city FROM airports ORDER BY city').all() }));
  router.get('/flights', async (req, res) => {
    const { from, to, date, error } = searchInput(req.query, new Date().toISOString().slice(0, 10));
    if (error) return res.status(400).json({ error });
    const flights = await db.prepare(`SELECT * FROM (${reservations.availableSql}) AS available_flights
      WHERE departure>? AND (?='' OR origin=?) AND (?='' OR destination=?)
      AND (?='' OR substr(departure,1,10)=?) ORDER BY departure LIMIT 60`)
      .all(new Date().toISOString().slice(0, 16), from, from, to, to, date, date);
    res.json({ flights });
  });
  router.use((req, res, next) => req.user ? next() : res.status(401).json({ error: 'Log in to continue.' }));
  router.get('/flights/:id/seats', async (req, res) => {
    const flight = await reservations.getFlight(req.params.id);
    if (!flight) return res.status(404).json({ error: 'Flight not found.' });
    const profile = await reservations.getCabinProfile(flight.id);
    const seats = priceSeats(flight.price_cents, await reservations.getSeats(flight.id), profile);
    res.json({ flight, seats, cabin: cabinLayout(seats, profile),
      booking_token: issueBookingToken(req.session.csrfToken),
      fare_quote: issueFareQuote(fareFingerprint(flight.id, seats), req.session.csrfToken) });
  });
  router.post('/flights/:id/book', async (req, res) => {
    const requestKey = bookingRequestKey(req.body.booking_token, req.session.csrfToken);
    const expectedFareFingerprint = readFareQuote(req.body.fare_quote, req.session.csrfToken);
    if (!requestKey || !expectedFareFingerprint) return res.status(400).json({ error: 'This fare quote expired. Refresh the seat map.' });
    let passengers;
    try { passengers = JSON.parse(req.body.passengers); }
    catch { return res.status(400).json({ error: 'Enter valid passenger details.' }); }
    try {
      validatePassengers(passengers);
      const flight = await reservations.getFlight(req.params.id);
      if (!flight) return res.status(404).json({ error: 'Flight not found.' });
      const booking = await reservations.createBooking({ userId: req.user.id, flightInstanceId: flight.id,
        passengers, requireManualSeats: true, requestKey, expectedFareFingerprint });
      res.status(201).json(booking);
    } catch (error) {
      if (error instanceof BookingValidationError || error.message === 'This flight is no longer available.') return res.status(409).json({ error: error.message });
      throw error;
    }
  });
  router.get('/bookings', async (req, res) => res.json({ bookings: await reservations.getOwnedBookings(req.user.id) }));
  router.get('/bookings/:reference', async (req, res) => {
    const booking = await reservations.getOwnedBooking(req.params.reference.toUpperCase(), req.user.id);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    res.json({ booking, passengers: await reservations.getPassengerDetails(booking.id), can_cancel: canCancel(booking) });
  });
  router.post('/bookings/:reference/cancel', async (req, res) => {
    if (req.body.confirm_cancel !== 'yes') return res.status(400).json({ error: 'Confirm cancellation.' });
    try {
      await reservations.cancelOwnedBooking({ reference: req.params.reference.toUpperCase(), userId: req.user.id });
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof CancellationError) return res.status(409).json({ error: error.message });
      throw error;
    }
  });
  router.use((req, res) => res.status(404).json({ error: 'API route not found.' }));
  return router;
}
module.exports = { createMobileAPI };
