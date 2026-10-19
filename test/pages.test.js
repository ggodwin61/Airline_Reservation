const { test, openDatabase } = require('../test-support/mysql');
const assert = require('node:assert/strict');

const { MySQLSessionStore } = require('../session-store');
const { createApp } = require('../server');
const { createClient, token, bookingToken, fareQuote } = require('../test-support/http');

test('existing search, booking, lookup and confirmation work through the full middleware pipeline', async t => {
  const db = (await openDatabase());
  const store = await new MySQLSessionStore(db).initialize();
  t.after(async () => { store.close();(await db.close()); });
  const client = createClient(createApp({db,sessionStore:store}));
  const instance = (await db.prepare('SELECT id FROM flight_instances ORDER BY id LIMIT 1').get()).id;
  assert.match((await client.get('/')).html,/Upcoming flights/);
  assert.match((await client.get('/?from=XXX')).html,/No flights found/);
  let page = await client.get(`/flights/${instance}`);
  assert.match(page.html,/Guest booking/);
  assert.equal((await client.get('/flights/999999')).status,404);
  assert.equal((await client.post(`/flights/${instance}/book`,{_csrf:token(page)})).status,400);
  const result = await client.post(`/flights/${instance}/book`,{_csrf:token(page),booking_token:bookingToken(page),fare_quote:fareQuote(page),first_name:'Demo',last_name:'Traveler',email:'demo@example.com',passenger_count:'2',passenger_0_first_name:'Demo',passenger_0_last_name:'Traveler',passenger_0_date_of_birth:'2000-01-01',passenger_1_first_name:'Other',passenger_1_last_name:'Traveler',passenger_1_date_of_birth:'2001-01-01'});
  assert.equal(result.status,303);
  const url = new URL(result.headers.location,'http://example.test');
  const reference = url.pathname.split('/')[2];
  const confirmation = await client.get(url.pathname+url.search);
  assert.match(confirmation.html,/Booking confirmed/);assert.match(confirmation.html,/\$578\.00/);
  page = await client.get('/manage');
  assert.match(page.html,/Find your booking/);
  assert.equal((await client.post('/manage',{_csrf:token(page),reference,email:'demo@example.com'})).status,303);
  assert.equal((await client.post('/manage',{_csrf:token(page),reference,email:'wrong@example.com'})).status,404);
  assert.equal((await client.get(`/booking/${reference}?email=wrong@example.com`)).status,404);
});
