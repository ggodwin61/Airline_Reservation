const crypto = require('node:crypto');
const { cabinLayout } = require('./cabin-layout');
const { priceSeats, fareFingerprint } = require('./fare-pricing');
const { createRecovery, RecoveryError } = require('./password-recovery');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const { issueBookingToken, bookingRequestKey, issueFareQuote, readFareQuote } = require('./booking-request');
const { createRateLimit } = require('./rate-limit');
const { createReservationService } = require('./reservations');
const { createAuth, requireAuth, requireAdmin, csrfProtection, RegistrationError, normalizeEmail } = require('./auth');
const { MySQLSessionStore } = require('./session-store');
const { createAdminRouter } = require('./admin-router');
const { searchInput, validEmail } = require('./request-validation');
const { BookingValidationError, SeatSelectionError, CancellationError, validName, parsePassengers, parseSeatChoices, canCancel } = require('./booking-input');

function createApp({ db, sessionStore, sessionSecret = process.env.SESSION_SECRET,
  production = process.env.NODE_ENV === 'production', trustProxy = process.env.TRUST_PROXY === '1', logger = console } = {}) {
  if (!db || !sessionStore) throw new Error('Database and session store are required.');
  if (production && (!sessionSecret || Buffer.byteLength(sessionSecret) < 32)) {
    throw new Error('Production requires a SESSION_SECRET of at least 32 bytes.');
  }
  const app = express();
  const reservations = createReservationService(db);
  const auth = createAuth(db);
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: production ? true : 'auto', path: '/' };
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.use((req, res, next) => {
    res.locals.currentUser = null; res.locals.csrfToken = '';
    Object.defineProperty(res.locals, 'httpStatus', { enumerable: true, get: () => res.statusCode });
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    res.set('X-Frame-Options', 'DENY');
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  const authLimit = createRateLimit({ limit: 20, windowMs: 15 * 60 * 1000 });
  const lookupLimit = createRateLimit({ limit: 30, windowMs: 15 * 60 * 1000 });
  app.use((req, res, next) => {
    const route = req.path.toLowerCase().replace(/\/+$/, '');
    if (req.method === 'POST' && ['/login', '/register', '/reset-password', '/api/mobile/login', '/api/mobile/register'].includes(route)) return authLimit(req, res, next);
    if ((req.method === 'POST' && route === '/manage') ||
        (req.method === 'GET' && route.startsWith('/booking/'))) return lookupLimit(req, res, next);
    next();
  });
  app.use((req, res, next) => { req.body ||= {}; next(); });
  app.use(session({
    name: 'northstar.sid', secret: sessionSecret || crypto.randomBytes(32).toString('hex'),
    store: sessionStore, resave: false, saveUninitialized: false, rolling: true,
    cookie: { ...cookieOptions, maxAge: 8 * 60 * 60 * 1000 }
  }));
  app.use(auth.attachUser);
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(csrfProtection);
  app.use('/api/mobile', require('./mobile-api').createMobileAPI({ db, auth, reservations }));
  app.use((req, res, next) => {
    res.locals.bookingToken = issueBookingToken(req.session.csrfToken);
    next();
  });

  app.use(async (req, res, next) => {
    const airports = Object.create(null);
    for (const airport of (await db.prepare('SELECT code, city FROM airports ORDER BY city').all())) airports[airport.code] = airport.city;
    res.locals.airports = airports;
    next();
  });
  const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const dateLabel = value => new Date(`${value.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const timeLabel = value => new Date(`${value}:00Z`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
  const helpers = { money, dateLabel, timeLabel };
  const { availableSql, getFlight } = reservations;
  async function renderConfirmation(res, booking, error = null) {
    res.render('confirmation', { ...helpers, booking, error,
      passengerDetails: (await reservations.getPassengerDetails(booking.id)),
      payments: (await reservations.getPaymentDetails(booking.id)), cancelEligible: canCancel(booking) });
  }
  async function fareData(res, flight) {
    const profile=await reservations.getCabinProfile(flight.id);
    const seats=priceSeats(flight.price_cents,await reservations.getSeats(flight.id),profile);
    const fareQuote=issueFareQuote(fareFingerprint(flight.id,seats),res.locals.csrfToken);
    return {profile,seats,fareQuote};
  }
  async function renderPassengerForm(res, flight, count, passengerValues, error = null) {
    const {fareQuote}=await fareData(res,flight);
    res.render('book', { ...helpers, flight, fareQuote, error, values: {}, count,
      passengerValues, today: new Date().toISOString().slice(0, 10) });
  }
  function retainedPassengers(body, count) {
    return Array.from({ length: count }, (_, n) => Object.fromEntries(
      ['first_name', 'last_name', 'date_of_birth', 'gender'].map(field => {
        const value = body[`passenger_${n}_${field}`];
        return [field, typeof value === 'string' ? value.trim() : ''];
      })
    ));
  }
  async function renderSeats(res, flight, passengers, error = null) {
    const {profile,seats,fareQuote}=await fareData(res,flight);
    const cabin = cabinLayout(seats, profile);
    const namedSeats = cabin ? cabin.sections.flatMap(section=>section.rows.flatMap(row=>row.blocks.flat().filter(Boolean))) : seats;
    res.render('seats', { ...helpers, flight, passengerValues: passengers, seats: namedSeats, cabin, fareQuote, error });
  }


  const recovery = createRecovery(db);
  app.get('/reset-password', (req, res) => res.render('reset-password', { error: null, done: false }));
  app.post('/reset-password', async (req, res, next) => {
    try {
      await recovery.redeem(req.body);
      req.session.destroy(error => {
        if (error) return next(error);
        res.clearCookie('northstar.sid', { ...cookieOptions, secure: production || req.secure });
        res.locals.currentUser = null;
        res.render('reset-password', { error: null, done: true });
      });
    } catch (error) {
      if (!(error instanceof RecoveryError)) return next(error);
      res.status(400).render('reset-password', { error: error.message, done: false });
    }
  });
  app.get('/register', (req, res) => {
    if (req.user) return res.redirect(303, '/account');
    res.render('register', { error: null, values: {} });
  });
  app.post('/register', async (req, res, next) => {
    if (req.user) return res.redirect(303, '/account');
    const values = {
      first_name: typeof req.body.first_name === 'string' ? req.body.first_name.trim() : '',
      last_name: typeof req.body.last_name === 'string' ? req.body.last_name.trim() : '',
      email: normalizeEmail(req.body.email)
    };
    try {
      await auth.register(req.body);
      res.redirect(303, '/login?registered=1');
    } catch (error) {
      if (!(error instanceof RegistrationError)) return next(error);
      res.status(400).render('register', { error: error.message, values });
    }
  });
  app.get('/login', (req, res) => {
    if (req.user) return res.redirect(303, '/account');
    res.render('login', { error: null, email: '', registered: req.query.registered === '1' });
  });
  app.post('/login', async (req, res, next) => {
    const user = await auth.authenticate(req.body.email, req.body.password);
    if (!user) return res.status(401).render('login', {
      error: 'Invalid email or password. Please try again.', email: normalizeEmail(req.body.email), registered: false
    });
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.userId = user.id;
      req.session.credentialHash = user.credentialHash;
      req.session.save(error => {
        if (error) return next(error);
        res.redirect(303, '/account');
      });
    });
  });
  app.post('/logout', (req, res, next) => {
    req.session.destroy(error => {
      if (error) return next(error);
      res.clearCookie('northstar.sid', { ...cookieOptions, secure: production || req.secure });
      res.redirect(303, '/');
    });
  });
  app.get('/account', requireAuth, async (req, res) => {
    res.render('account', { ...helpers, bookings: (await reservations.getOwnedBookings(req.user.id)) });
  });
  app.get('/account/bookings/:reference', requireAuth, async (req, res) => {
    const booking = (await reservations.getOwnedBooking(String(req.params.reference).toUpperCase(), req.user.id));
    if (!booking) return res.status(404).render('error', { message: 'Booking not found.' });
    (await renderConfirmation(res, booking));
  });
  app.get('/account/bookings/:reference/cancel', requireAuth, async (req, res) => {
    const booking = (await reservations.getOwnedBooking(String(req.params.reference).toUpperCase(), req.user.id));
    if (!booking) return res.status(404).render('error', { message: 'Booking not found.' });
    if (!canCancel(booking)) return res.status(409).render('error', {
      message: booking.status === 'cancelled' ? 'This booking has already been cancelled.' : 'Bookings cannot be cancelled after departure.'
    });
    res.render('cancel-booking', { ...helpers, booking, error: null });
  });
  app.post('/account/bookings/:reference/cancel', requireAuth, async (req, res, next) => {
    const reference = String(req.params.reference).toUpperCase();
    const booking = (await reservations.getOwnedBooking(reference, req.user.id));
    if (!booking) return res.status(404).render('error', { message: 'Booking not found.' });
    if (!canCancel(booking)) {
      res.status(409);
      return (await renderConfirmation(res, booking, booking.status === 'cancelled' ? 'This booking has already been cancelled.' : 'Bookings cannot be cancelled after departure.'));
    }
    if (req.body.confirm_cancel !== 'yes') return res.status(400).render('cancel-booking', {
      ...helpers, booking, error: 'Confirm that you want to cancel this booking.'
    });
    try {
      (await reservations.cancelOwnedBooking({ reference, userId: req.user.id }));
      res.redirect(303, `/account/bookings/${reference}`);
    } catch (error) {
      if (!(error instanceof CancellationError)) return next(error);
      res.status(409);
      (await renderConfirmation(res, (await reservations.getOwnedBooking(reference, req.user.id)), error.message));
    }
  });
  app.use('/admin', requireAdmin, createAdminRouter({ db, reservations, helpers }));

  app.get('/', async (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const { from, to, date, error } = searchInput(req.query, today);
    const searched = Boolean(from || to || date || error);
    if (error) return res.status(400).render('home', { ...helpers, flights: [], from, to, date, searched, today, error });
    const flights = (await db.prepare(`SELECT * FROM (${availableSql}) AS available_flights
      WHERE departure >= ? AND (? = '' OR origin = ?) AND (? = '' OR destination = ?)
        AND (? = '' OR substr(departure, 1, 10) = ?)
      ORDER BY departure LIMIT 60`).all(new Date().toISOString().slice(0,16), from, from, to, to, date, date));
    res.render('home', { ...helpers, flights, from, to, date, searched, today, error: null });
  });
  app.get('/flights/:id', async (req, res) => {
    const flight = (await getFlight(req.params.id));
    if (!flight) return res.status(404).render('error', { message: 'Flight not found.' });
    if (req.user) {
      const count = /^[1-6]$/.test(String(req.query.travelers || '1')) ? Number(req.query.travelers || 1) : 1;
      const passengers = Array.from({ length: count }, (_, n) => ({
        first_name: n === 0 ? req.user.first_name : '', last_name: n === 0 ? req.user.last_name : '', date_of_birth: '', gender: ''
      }));
      return renderPassengerForm(res, flight, count, passengers,
        req.query.travelers && !/^[1-6]$/.test(String(req.query.travelers)) ? 'Choose 1 to 6 travelers.' : null);
    }
    const count = /^[1-6]$/.test(String(req.query.travelers || '1')) ? Number(req.query.travelers || 1) : 1;
    const {fareQuote}=await fareData(res,flight);
    res.render('guest-book', { ...helpers, flight, fareQuote, error: null, values: {}, count, passengerValues: retainedPassengers({}, count), today: new Date().toISOString().slice(0,10) });
  });
  app.post('/flights/:id/seats', requireAuth, async (req, res) => {
    const flight = (await getFlight(req.params.id));
    if (!flight) return res.status(404).render('error', { message: 'Flight not found.' });
    try {
      const passengers = parsePassengers(req.body);
      if (flight.departure <= new Date().toISOString().slice(0, 16)) throw new BookingValidationError('This flight is no longer available.');
      if (flight.seats_left < passengers.length) throw new BookingValidationError('There are not enough seats left. Choose fewer travelers or another flight.');
      (await renderSeats(res, flight, passengers));
    } catch (error) {
      if (!(error instanceof BookingValidationError)) throw error;
      const count = /^[1-6]$/.test(req.body.passenger_count) ? Number(req.body.passenger_count) : 1;
      res.status(400);
      return await renderPassengerForm(res, flight, count, retainedPassengers(req.body, count), error.message);
    }
  });
  app.post('/flights/:id/book', async (req, res, next) => {
    const requestKey = bookingRequestKey(req.body.booking_token, req.session.csrfToken);
    if (!requestKey) return res.status(400).render('error', { message: 'This booking form has expired. Start a new booking from the flight page.' });
    const expectedFareFingerprint=readFareQuote(req.body.fare_quote,req.session.csrfToken);
    if (!expectedFareFingerprint) return res.status(400).render('error',{message:'The fare quote has expired. Start a new booking.'});
    const flight = (await getFlight(req.params.id));
    if (!flight) return res.status(404).render('error', { message: 'Flight not found.' });
    if (req.user) {
      let passengers;
      try {
        passengers = parsePassengers(req.body);
        const selected = parseSeatChoices(passengers);
        const { reference } = (await reservations.createBooking({
          userId: req.user.id, flightInstanceId: flight.id, passengers: selected, requireManualSeats: true, requestKey, expectedFareFingerprint
        }));
        return res.redirect(303, `/account/bookings/${reference}`);
      } catch (error) {
        if (error instanceof SeatSelectionError) {
          res.status(409);
          return (await renderSeats(res, (await getFlight(flight.id)), passengers.map(passenger => ({ ...passenger, seat_id: '' })), error.message));
        }
        if (error instanceof BookingValidationError) {
          const count = /^[1-6]$/.test(req.body.passenger_count) ? Number(req.body.passenger_count) : 1;
          res.status(400);
          return await renderPassengerForm(res, flight, count, retainedPassengers(req.body, count), error.message);
        }
        if (error.message === 'This flight is no longer available.' || error.message === 'User not found.') return res.status(409).render('error', { message: 'This booking can no longer be completed. Choose another flight or log in again.' });
        return next(error);
      }
    }
    const values = {
      first_name: typeof req.body.first_name === 'string' ? req.body.first_name.trim() : '',
      last_name: typeof req.body.last_name === 'string' ? req.body.last_name.trim() : '',
      email: normalizeEmail(req.body.email)
    };
    const count = /^[1-6]$/.test(req.body.passenger_count) ? Number(req.body.passenger_count) : 1;
    const renderGuest = async error => {
      const {fareQuote}=await fareData(res,flight);
      return res.render('guest-book', { ...helpers, flight, fareQuote, values, count,
        passengerValues: retainedPassengers(req.body, count), today: new Date().toISOString().slice(0,10), error });
    };
    try {
      if (['first_name', 'last_name', 'email'].some(field => typeof req.body[field] !== 'string') ||
          !validName(values.first_name) || !validName(values.last_name) || !validEmail(values.email)) {
        throw new BookingValidationError('Enter a valid contact name and email address.');
      }
      const passengers = parsePassengers(req.body);
      const { reference } = await reservations.createGuestBooking({ flightInstanceId: flight.id, ...values, passengers, requestKey, expectedFareFingerprint });
      res.redirect(303, `/booking/${reference}?email=${encodeURIComponent(values.email)}`);
    } catch (error) {
      if (error instanceof BookingValidationError) { res.status(error instanceof SeatSelectionError ? 409 : 400); return renderGuest(error.message); }
      if (error.message === 'This flight is no longer available.') return res.status(409).render('error', { message: error.message });
      return next(error);
    }
  });
  app.get('/manage', (req, res) => res.render('manage', { error: null, values: {} }));
  app.post('/manage', async (req, res) => {
    const reference = String(req.body.reference || '').trim().toUpperCase();
    const email = normalizeEmail(req.body.email);
    const booking = (await db.prepare('SELECT id FROM bookings WHERE reference = ? AND email = ? AND user_id IS NULL').get(reference, email));
    if (!booking) return res.status(404).render('manage', {
      error: 'No guest booking matched that reference and email. For account bookings, log in and visit Account.', values: { reference, email }
    });
    res.redirect(303, `/booking/${reference}?email=${encodeURIComponent(email)}`);
  });
  app.get('/booking/:reference', async (req, res) => {
    const booking = (await reservations.getConfirmation(String(req.params.reference).toUpperCase(), normalizeEmail(req.query.email)));
    if (!booking) return res.status(404).render('error', { message: 'Booking not found. Check your guest reference and email, or log in to your account.' });
    (await renderConfirmation(res, booking));
  });
  app.use((req, res) => res.status(404).render('error', { message: 'Page not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = [400,401,403,404,409,413,415].includes(error.status) ? error.status : 500;
    // Do not log request bodies, cookies, URLs with emails, or error messages containing data.
    logger.error(`[server] ${req.method} ${req.route?.path || 'unmatched route'} returned ${status}`, {
      name: error.name, code: error.code || 'UNKNOWN',
      location: production ? undefined : String(error.stack || '').split('\n').slice(1,3).join('\n')
    });
    const messages = {400:'The request could not be read. Reload the form and try again.',413:'The submitted form is too large. Use shorter values and try again.',415:'Submit this request using the form provided on the site.'};
    if (req.path.startsWith('/api/')) return res.status(status).json({ error: messages[status] || 'Something went wrong. Please try again.' });
    res.status(status).render('error', { message: messages[status] || 'Something went wrong. Please try again.' });
  });
  return app;
}

async function start() {
  const { openDatabase } = require('./db');
  const db = await openDatabase();
  const store = new MySQLSessionStore(db);
  try {
    await store.initialize();
    store.on('error', error => console.error('[session store] Maintenance failed:', error.code || error.name));
    const app = createApp({ db, sessionStore: store });
    const port = Number(process.env.PORT) || 3001;
    const server = app.listen(port, () => console.log(`Northstar Air is running at http://localhost:${port}`));
    const cleanup = async () => { store.close(); await db.close(); };
    server.on('error', async error => {
      console.error('[startup] Unable to listen:', error.code || error.name);
      await cleanup(); process.exitCode = 1;
    });
    const shutdown = () => server.close(() => cleanup().catch(() => { process.exitCode = 1; }));
    process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
    return server;
  } catch (error) { store.close(); await db.close(); throw error; }
}
if (require.main === module) start().catch(error => {
  console.error('[startup] MySQL startup failed:', error.code || error.name);
  process.exitCode = 1;
});
module.exports = { createApp, start };
