const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const session = require('express-session');
const { csrfProtection } = require('../auth');
const { createMobileAPI } = require('../mobile-api');
const { createClient } = require('../test-support/http');

function fixture() {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'mobile-api-test-secret', resave: false, saveUninitialized: false }));
  app.use((req, res, next) => {
    req.user = req.session.userId ? { id: req.session.userId, first_name: 'Test', last_name: 'Traveler', email: 'test@example.com' } : null;
    next();
  });
  app.use(csrfProtection);
  const calls = [];
  const flight = { id: 1, departure: '2099-01-01T10:00', price_cents: 10000 };
  const seats = [{ id: 1, seat_number: '1A', seat_class: 'economy', occupied: 0 }, { id: 2, seat_number: '1B', seat_class: 'economy', occupied: 1 }];
  app.use('/api/mobile', createMobileAPI({
    db: { prepare() { return { all: async () => [] }; } },
    auth: { authenticate: async (email, password) => password === 'correct' ? { id: 7, credentialHash: 'private', email } : null },
    reservations: {
      getFlight: async () => flight, getCabinProfile: async () => null, getSeats: async () => seats,
      createBooking: async input => { calls.push(input); return { reference: 'NSCONFIRMED' }; },
      getOwnedBookings: async id => { calls.push(id); return []; },
      getOwnedBooking: async (reference, id) => id === 7 && reference === 'NSMINE' ? { id: 3, departure: '2099-01-01T10:00', status: 'confirmed' } : null,
      getPassengerDetails: async () => [], cancelOwnedBooking: async input => { calls.push(input); }
    }
  }));
  return { client: createClient(app), calls };
}
async function login(client) {
  const before = JSON.parse((await client.get('/api/mobile/session')).html);
  const response = await client.post('/api/mobile/login', { _csrf: before.csrf, email: 'test@example.com', password: 'correct' });
  assert.equal(response.status, 200);
  const after = JSON.parse(response.html);
  assert.notEqual(after.csrf, before.csrf);
  assert.equal(after.credentialHash, undefined);
  assert.equal(after.user.credentialHash, undefined);
  return after.csrf;
}
test('mobile endpoints require a session, rotate CSRF on login and reject missing CSRF', async () => {
  const { client } = fixture();
  assert.equal((await client.get('/api/mobile/bookings')).status, 401);
  const csrf = await login(client);
  const denied = await client.post('/api/mobile/bookings/NSMINE/cancel', {});
  assert.equal(denied.status, 403);
  assert.match(denied.headers['content-type'], /json/);
  assert.equal((await client.post('/api/mobile/logout', { _csrf: csrf })).status, 200);
  assert.equal((await client.get('/api/mobile/bookings')).status, 401);
});
test('mobile seat maps expose occupancy and booking submits server-bound fare and user identity', async () => {
  const { client, calls } = fixture();
  const csrf = await login(client);
  const map = JSON.parse((await client.get('/api/mobile/flights/1/seats')).html);
  assert.equal(map.cabin.sections[0].rows[0].blocks[1][0].occupied, 1);
  assert.equal(map.seats[1].fare_cents, 10000);
  const fields = { _csrf: csrf, booking_token: map.booking_token, fare_quote: map.fare_quote,
    userId: '99', passengers: JSON.stringify([{ first_name: 'Test', last_name: 'Traveler', date_of_birth: '1990-01-01', seat_id: 1 }]) };
  assert.equal((await client.post('/api/mobile/flights/1/book', { ...fields, fare_quote: 'tampered' })).status, 400);
  assert.equal((await client.post('/api/mobile/flights/1/book', { ...fields, passengers: '{' })).status, 400);
  assert.equal((await client.post('/api/mobile/flights/1/book', fields)).status, 201);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].userId, 7);
  assert.equal(calls[0].requireManualSeats, true);
  assert.equal(calls[0].passengers[0].seat_id, 1);
  assert.ok(calls[0].requestKey);
  assert.ok(calls[0].expectedFareFingerprint);
});
test('mobile booking details enforce ownership and cancellation requires explicit confirmation', async () => {
  const { client, calls } = fixture();
  const csrf = await login(client);
  assert.equal((await client.get('/api/mobile/bookings/OTHER')).status, 404);
  assert.equal((await client.get('/api/mobile/bookings/NSMINE')).status, 200);
  assert.equal((await client.post('/api/mobile/bookings/NSMINE/cancel', { _csrf: csrf })).status, 400);
  assert.equal((await client.post('/api/mobile/bookings/NSMINE/cancel', { _csrf: csrf, confirm_cancel: 'yes' })).status, 200);
  assert.deepEqual(calls, [{ reference: 'NSMINE', userId: 7 }]);
});
