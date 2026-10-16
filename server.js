const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const { createReservationService } = require('./reservations');
const { createAuth, requireAuth, requireAdmin, csrfProtection, RegistrationError, normalizeEmail } = require('./auth');
const { SQLiteSessionStore } = require('./session-store');
const { createAdminRouter } = require('./admin-router');
const { searchInput, validEmail } = require('./request-validation');
const { BookingValidationError, SeatSelectionError, CancellationError, parsePassengers, parseSeatChoices, canCancel } = require('./booking-input');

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

  const airports = Object.create(null);
  app.use((req, res, next) => {
    for (const code of Object.keys(airports)) delete airports[code];
    for (const airport of db.prepare('SELECT code, city FROM airports ORDER BY city').all()) airports[airport.code] = airport.city;
    next();
  });
  const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const dateLabel = value => new Date(`${value.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const timeLabel = value => new Date(`${value}:00Z`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  const helpers = { airports, money, dateLabel, timeLabel };
  const { availableSql, getFlight } = reservations;
  function renderConfirmation(res, booking, error = null) {
    res.render('confirmation', { ...helpers, booking, error,
      passengerDetails: reservations.getPassengerDetails(booking.id),
      payments: reservations.getPaymentDetails(booking.id), cancelEligible: canCancel(booking) });
  }
  function renderPassengerForm(res, flight, count, passengerValues, error = null) {
    res.render('book', { ...helpers, flight, error, values: {}, count,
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
  function renderSeats(res, flight, passengers, error = null) {
    res.render('seats', { ...helpers, flight, passengerValues: passengers, seats: reservations.getSeats(flight.id), error });
  }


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
  app.get('/account', requireAuth, (req, res) => {
    res.render('account', { ...helpers, bookings: reservations.getOwnedBookings(req.user.id) });
  });
  app.get('/account/bookings/:reference', requireAuth, (req, res) => {
    const booking = reservations.getOwnedBooking(String(req.params.reference).toUpperCase(), req.user.id);
    if (!booking) return res.status(404).render('error', { message: 'Booking not found.' });
    renderConfirmation(res, booking);
  });
  app.get('/account/bookings/:reference/cancel', requireAuth, (req, res) => {
    const booking = reservations.getOwnedBooking(String(req.params.reference).toUpperCase(), req.user.id);
    if (!booking) return res.status(404).render('error', { message: 'Booking not found.' });
    if (!canCancel(booking)) return res.status(409).render('error', {
      message: booking.status === 'cancelled' ? 'This booking has already been cancelled.' : 'Bookings cannot be cancelled after departure.'
    });
    res.render('cancel-booking', { ...helpers, booking, error: null });
  });
  app.post('/account/bookings/:reference/cancel', requireAuth, (req, res, next) => {
    const reference = String(req.params.reference).toUpperCase();
    const booking = reservations.getOwnedBooking(reference, req.user.id);
    if (!booking) return res.status(404).render('error', { message: 'Booking not found.' });
    if (!canCancel(booking)) {
      res.status(409);
      return renderConfirmation(res, booking, booking.status === 'cancelled' ? 'This booking has already been cancelled.' : 'Bookings cannot be cancelled after departure.');
    }
    if (req.body.confirm_cancel !== 'yes') return res.status(400).render('cancel-booking', {
      ...helpers, booking, error: 'Confirm that you want to cancel this booking.'
    });
    try {
      reservations.cancelOwnedBooking({ reference, userId: req.user.id });
      res.redirect(303, `/account/bookings/${reference}`);
    } catch (error) {
      if (!(error instanceof CancellationError)) return next(error);
      res.status(409);
      renderConfirmation(res, reservations.getOwnedBooking(reference, req.user.id), error.message);
    }
  });
  app.use('/admin', requireAdmin, createAdminRouter({ db, reservations, helpers }));

  app.get('/', (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const { from, to, date, error } = searchInput(req.query, today);
    const searched = Boolean(from || to || date || error);
    if (error) return res.status(400).render('home', { ...helpers, flights: [], from, to, date, searched, today, error });
    const flights = db.prepare(`SELECT * FROM (${availableSql})
      WHERE departure >= ? AND (? = '' OR origin = ?) AND (? = '' OR destination = ?)
        AND (? = '' OR substr(departure, 1, 10) = ?)
      ORDER BY departure LIMIT 60`).all(new Date().toISOString().slice(0,16), from, from, to, to, date, date);
    res.render('home', { ...helpers, flights, from, to, date, searched, today, error: null });
  });
  app.get('/flights/:id', (req, res) => {
    const flight = getFlight(req.params.id);
    if (!flight) return res.status(404).render('error', { message: 'Flight not found.' });
    if (req.user) {
      const count = /^[1-6]$/.test(String(req.query.travelers || '1')) ? Number(req.query.travelers || 1) : 1;
      const passengers = Array.from({ length: count }, (_, n) => ({
        first_name: n === 0 ? req.user.first_name : '', last_name: n === 0 ? req.user.last_name : '', date_of_birth: '', gender: ''
      }));
      return renderPassengerForm(res, flight, count, passengers,
        req.query.travelers && !/^[1-6]$/.test(String(req.query.travelers)) ? 'Choose 1 to 6 travelers.' : null);
    }
    res.render('book', { ...helpers, flight, error: null, values: {} });
  });
  app.post('/flights/:id/seats', requireAuth, (req, res) => {
    const flight = getFlight(req.params.id);
    if (!flight) return res.status(404).render('error', { message: 'Flight not found.' });
    try {
      const passengers = parsePassengers(req.body);
      if (flight.departure <= new Date().toISOString().slice(0, 16)) throw new BookingValidationError('This flight is no longer available.');
      if (flight.seats_left < passengers.length) throw new BookingValidationError('There are not enough seats left. Choose fewer travelers or another flight.');
      renderSeats(res, flight, passengers);
    } catch (error) {
      if (!(error instanceof BookingValidationError)) throw error;
      const count = /^[1-6]$/.test(req.body.passenger_count) ? Number(req.body.passenger_count) : 1;
      res.status(400);
      renderPassengerForm(res, flight, count, retainedPassengers(req.body, count), error.message);
    }
  });
  app.post('/flights/:id/book', (req, res, next) => {
    if (req.body.passenger_count !== undefined && !req.user) return res.redirect(303, '/login');
    const flight = getFlight(req.params.id);
    if (!flight) return res.status(404).render('error', { message: 'Flight not found.' });
    if (req.user) {
      let passengers;
      try {
        passengers = parsePassengers(req.body);
        const selected = parseSeatChoices(passengers);
        const { reference } = reservations.createBooking({
          userId: req.user.id, flightInstanceId: flight.id, passengers: selected, requireManualSeats: true
        });
        return res.redirect(303, `/account/bookings/${reference}`);
      } catch (error) {
        if (error instanceof SeatSelectionError) {
          res.status(409);
          return renderSeats(res, getFlight(flight.id), passengers.map(passenger => ({ ...passenger, seat_id: '' })), error.message);
        }
        if (error instanceof BookingValidationError) {
          const count = /^[1-6]$/.test(req.body.passenger_count) ? Number(req.body.passenger_count) : 1;
          res.status(400);
          return renderPassengerForm(res, flight, count, retainedPassengers(req.body, count), error.message);
        }
        if (error.message === 'This flight is no longer available.' || error.message === 'User not found.') return res.status(409).render('error', { message: 'This booking can no longer be completed. Choose another flight or log in again.' });
        return next(error);
      }
    }
    const values = {
      first_name: typeof req.body.first_name === 'string' ? req.body.first_name.trim() : '',
      last_name: typeof req.body.last_name === 'string' ? req.body.last_name.trim() : '',
      email: normalizeEmail(req.body.email),
      passengers: typeof req.body.passengers === 'string' ? req.body.passengers : '1'
    };
    const passengers = Number(values.passengers);
    let error = null;
    if (['first_name', 'last_name', 'email', 'passengers'].some(field => req.body[field] !== undefined && typeof req.body[field] !== 'string')) error = 'Enter each guest detail once.';
    else if (!values.first_name || !values.last_name || values.first_name.length > 80 || values.last_name.length > 80 || /[\u0000-\u001f\u007f]/.test(values.first_name + values.last_name)) error = 'Enter a first and last name (up to 80 characters each).';
    else if (!validEmail(values.email)) error = 'Enter a valid email address.';
    else if (!Number.isInteger(passengers) || passengers < 1 || passengers > 6) error = 'Choose 1 to 6 travelers.';
    else if (flight.seats_left < passengers) error = 'There are not enough seats left on this flight.';
    else if (flight.departure <= new Date().toISOString().slice(0, 16)) error = 'This flight is no longer available.';
    if (error) return res.status(400).render('book', { ...helpers, flight, error, values });
    try {
      const { reference } = reservations.createGuestBooking({ flightInstanceId: flight.id, ...values, passengers });
      res.redirect(303, `/booking/${reference}?email=${encodeURIComponent(values.email)}`);
    } catch (error) {
      if (error instanceof SeatSelectionError) return res.status(409).render('book', { ...helpers, flight: getFlight(flight.id), error: error.message, values });
      return next(error);
    }
  });
  app.get('/manage', (req, res) => res.render('manage', { error: null, values: {} }));
  app.post('/manage', (req, res) => {
    const reference = String(req.body.reference || '').trim().toUpperCase();
    const email = normalizeEmail(req.body.email);
    const booking = db.prepare('SELECT id FROM bookings WHERE reference = ? AND email = ? AND user_id IS NULL').get(reference, email);
    if (!booking) return res.status(404).render('manage', {
      error: 'No guest booking matched that reference and email. For account bookings, log in and visit Account.', values: { reference, email }
    });
    res.redirect(303, `/booking/${reference}?email=${encodeURIComponent(email)}`);
  });
  app.get('/booking/:reference', (req, res) => {
    const booking = reservations.getConfirmation(String(req.params.reference).toUpperCase(), normalizeEmail(req.query.email));
    if (!booking) return res.status(404).render('error', { message: 'Booking not found. Check your guest reference and email, or log in to your account.' });
    renderConfirmation(res, booking);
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
    res.status(status).render('error', { message: messages[status] || 'Something went wrong. Please try again.' });
  });
  return app;
}

if (require.main === module) {
  const db = require('./db');
  const store = new SQLiteSessionStore(process.env.SESSION_DB_PATH || path.join(path.dirname(path.resolve(db.name)), 'sessions.db'));
  store.on('error', error => console.error('[session store] Maintenance failed:', error.code || error.name));
  const app = createApp({ db, sessionStore: store });
  const port = Number(process.env.PORT) || 3001;
  const server = app.listen(port, () => console.log(`Northstar Air is running at http://localhost:${port}`));
  server.on('error', error => { console.error('[startup] Unable to listen:', error.code || error.name); store.close(); db.close(); process.exitCode = 1; });
  function shutdown() { server.close(() => { store.close(); db.close(); }); }
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
}

module.exports = { createApp };
