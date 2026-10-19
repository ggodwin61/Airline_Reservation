const { test, openDatabase } = require('../test-support/mysql');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

const { MySQLSessionStore } = require('../session-store');
const { createApp } = require('../server');
const { createReservationService } = require('../reservations');
const { createClient, token, bookingToken, fareQuote } = require('../test-support/http');
const { validatePassengers, parsePassengers } = require('../booking-input');
// Low-cost hashes are isolated test fixtures; registration always uses cost 12.
const fixtureHash = bcrypt.hash('Fixture123!', 4);
const first = { first_name:'Alice', last_name:'Fictional', date_of_birth:'1990-04-12', gender:'Woman' };
const second = { first_name:'Bob', last_name:'Example', date_of_birth:'2001-06-20', gender:'' };
function payload(passengers) {
  const body = { passenger_count:String(passengers.length) };
  passengers.forEach((passenger, n) => {
    for(const field of ['first_name','last_name','date_of_birth','gender','seat_id']) {
      if(passenger[field] !== undefined) body[`passenger_${n}_${field}`] = String(passenger[field]);
    }
  });
  return body;
}
function counts(db) {
  return Promise.all(['bookings','passengers','booking_passengers','seat_allocations','payments'].map(async table => (await db.prepare(`SELECT count(*) count FROM ${table}`).get()).count));
}
async function setup(t) {
  const db=(await openDatabase());const store=await new MySQLSessionStore(db).initialize();
  const app=createApp({db,sessionStore:store,sessionSecret:'test-only-customer-booking-secret-123456789',production:false});
  t.after(async ()=>{store.close();(await db.close());});
  const hash=await fixtureHash;
  for(const [name,email] of [['Customer','customer@example.com'],['Other','other@example.com']]) {
    (await db.prepare('INSERT INTO users(first_name,last_name,email,password_hash) VALUES (?,?,?,?)').run(name,'Demo',email,hash));
  }
  const service=createReservationService(db);const instance=(await db.prepare('SELECT id FROM flight_instances LIMIT 1').get()).id;
  async function login(email) {
    const client=createClient(app);const page=await client.get('/login');
    assert.equal((await client.post('/login',{_csrf:token(page),email,password:'Fixture123!'})).status,303);
    return client;
  }
  const client=await login('customer@example.com');
  const page=await client.get(`/flights/${instance}?travelers=2`);
  const userId=(await db.prepare('SELECT id FROM users WHERE email=?').get('customer@example.com')).id;
  const seats=(await service.getSeats(instance));
  async function book(passengers=[{...first,seat_id:seats[0].id},{...second,seat_id:seats[1].id}], caller=client) {
    const form=await caller.get(`/flights/${instance}`);
    return caller.post(`/flights/${instance}/book`,{_csrf:token(form),booking_token:bookingToken(form),fare_quote:fareQuote(form),...payload(passengers)});
  }
  return {db,store,app,client,service,instance,userId,seats,page,book,login};
}

test('traveler count renders exactly the matching number of passenger fieldsets', async t => {
  const {client,instance}=await setup(t);
  for(const count of [1,3,6]) {
    const response=await client.get(`/flights/${instance}?travelers=${count}`);
    assert.equal((response.html.match(/class="passenger-fields"/g)||[]).length,count);
    assert.match(response.html,new RegExp(`name="passenger_count" value="${count}"`));
  }
});
test('passenger step validates individual fields and creates no booking before seat confirmation', async t => {
  const {client,instance,page,db}=await setup(t);
  let response=await client.post(`/flights/${instance}/seats`,{_csrf:token(page),...payload([first,second])});
  assert.equal(response.status,200);assert.match(response.html,/Choose your seats/);assert.match(response.html,/Alice Fictional/);
  assert.deepEqual((await counts(db)),[0,0,0,0,0]);
  response=await client.post(`/flights/${instance}/seats`,{_csrf:token(page),...payload([{...first,date_of_birth:'2025-02-30'}])});
  assert.equal(response.status,400);assert.match(response.html,/valid date of birth/);assert.match(response.html,/value="Alice"/);
});
test('malformed passengers, count mismatches and missing required fields are rejected', async t => {
  const {client,instance,page,db}=await setup(t);
  const bodies=[{...payload([first]),passenger_count:'2'},{...payload([first,second]),passenger_count:'1'},
    {...payload([first]),passenger_count:'2.0'},{...payload([first]),passenger_count:'7'},
    payload([{...first,last_name:''}]),payload([{...first,first_name:'x'.repeat(81)}]),
    payload([{...first,date_of_birth:'2999-01-01'}]),payload([{...first,gender:'x'.repeat(41)}])];
  for(const body of bodies) assert.equal((await client.post(`/flights/${instance}/seats`,{_csrf:token(page),...body})).status,400);
  assert.throws(()=>validatePassengers([null]),/Passenger 1/);
  assert.throws(()=>parsePassengers({...payload([first]),passenger_0_first_name:['Alice','Bob']}),/Malformed/);
  assert.deepEqual((await counts(db)),[0,0,0,0,0]);
});
test('seat page uses only the assigned aircraft and clearly marks occupied seats', async t => {
  const {client,instance,page,seats,book,service}=await setup(t);
  await book([{...first,seat_id:seats[0].id}]);
  const response=await client.post(`/flights/${instance}/seats`,{_csrf:token(page),...payload([second])});
  assert.equal(response.status,200);
  assert.equal((response.html.match(/data-seat-id=/g)||[]).length,seats.length);
  assert.match(response.html,new RegExp(`data-seat-id="${seats[0].id}"[^>]*data-occupied="true"[^>]*disabled`));
  assert.ok(!response.html.includes(`<option value="${seats[0].id}">`));
  assert.match(response.html,/Available/);assert.match(response.html,/Occupied/);assert.match(response.html,/Selected/);
  assert.equal((await service.getSeats(instance))[0].occupied,1);
});
test('multiple passengers receive requested seats, complete details, fare and one simulated payment', async t => {
  const {db,book,seats,userId}=await setup(t);const response=await book();
  assert.equal(response.status,303);assert.match(response.headers.location,/^\/account\/bookings\//);
  assert.deepEqual((await counts(db)),[1,2,2,2,1]);
  const booking=(await db.prepare('SELECT * FROM bookings').get());assert.equal(booking.user_id,userId);assert.equal(booking.total_cents,57800);
  const allocated=(await db.prepare('SELECT seat_id FROM seat_allocations ORDER BY passenger_id').all());
  assert.deepEqual(allocated.map(row=>row.seat_id),[seats[0].id,seats[1].id]);
  assert.equal((await db.prepare('SELECT count(*) count FROM booking_passengers WHERE details_complete=1').get()).count,2);
  assert.deepEqual((await db.prepare('SELECT date_of_birth FROM passengers ORDER BY id').all()).map(row=>row.date_of_birth),['1990-04-12','2001-06-20']);
});
test('manual confirmation shows all names, assigned seat numbers, fare and payment status', async t => {
  const {client,book,seats}=await setup(t);const result=await book();const response=await client.get(result.headers.location);
  assert.equal(response.status,200);assert.match(response.html,/Alice Fictional/);assert.match(response.html,/Bob Example/);
  for(const seat of seats.slice(0,2)) assert.ok(response.html.includes(`${seat.seat_number} · Economy`));
  assert.match(response.html,/\$578\.00/);assert.match(response.html,/Simulated payment/);assert.match(response.html,/Cancel Booking/);
});
test('duplicate requested seats are rejected and passenger details survive reselection', async t => {
  const {db,book,seats}=await setup(t);
  const response=await book([{...first,seat_id:seats[0].id},{...second,seat_id:seats[0].id}]);
  assert.equal(response.status,409);assert.match(response.html,/select seats again/);assert.match(response.html,/value="Alice"/);
  assert.deepEqual((await counts(db)),[0,0,0,0,0]);
});
test('invalid, missing and wrong-aircraft seat IDs are rejected', async t => {
  const {db,book,instance,seats}=await setup(t);
  const wrong=(await db.prepare(`SELECT s.id FROM seats s WHERE s.aircraft_id <> (SELECT f.aircraft_id FROM flights f
    JOIN flight_instances fi ON fi.flight_id=f.id WHERE fi.id=?) LIMIT 1`).get(instance)).id;
  for(const seat of [undefined,'abc',0,-1,'1.5','9007199254740993',wrong]) {
    assert.equal((await book([{...first,seat_id:seat}])).status,409);
  }
  assert.deepEqual((await counts(db)),[0,0,0,0,0]);
  assert.equal((await book([{...first,seat_id:seats[0].id}])).status,303);
});
test('one occupied seat in a multi-passenger request rolls back the entire attempted booking', async t => {
  const {db,book,seats}=await setup(t);
  await book([{...first,seat_id:seats[1].id}]);const before=(await counts(db));
  const response=await book([{...first,seat_id:seats[0].id},{...second,seat_id:seats[1].id}]);
  assert.equal(response.status,409);assert.match(response.html,/unavailable/);assert.deepEqual((await counts(db)),before);
  assert.equal((await db.prepare('SELECT count(*) count FROM seat_allocations WHERE seat_id=?').get(seats[0].id)).count,0);
});
test('seat availability is rechecked after a different user books between the two steps', async t => {
  const {client,instance,page,seats,book,login,db}=await setup(t);
  const prepared=await client.post(`/flights/${instance}/seats`,{_csrf:token(page),...payload([first])});assert.equal(prepared.status,200);
  const other=await login('other@example.com');await book([{...second,seat_id:seats[0].id}],other);
  const before=(await counts(db));
  const response=await client.post(`/flights/${instance}/book`,{_csrf:token(prepared),booking_token:bookingToken(prepared),fare_quote:fareQuote(prepared),...payload([{...first,seat_id:seats[0].id}])});
  assert.equal(response.status,409);assert.match(response.html,/select seats again/);assert.deepEqual((await counts(db)),before);
});
test('payment failure after manual allocations leaves no partial booking', async t => {
  const {db,book}=await setup(t);
  (await db.exec("CREATE TRIGGER test_manual_payment_failure BEFORE INSERT ON payments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced payment failure'"));
  assert.equal((await book()).status,500);assert.deepEqual((await counts(db)),[0,0,0,0,0]);
});
test('cancellation confirmation GET changes nothing; POST releases seats and retains all history', async t => {
  const {db,client,book,seats,service,instance}=await setup(t);const created=await book();
  const beforeSeats=(await service.getFlight(instance)).seats_left;const before=(await db.prepare('SELECT created_at,total_cents FROM bookings').get());
  const confirmation=await client.get(created.headers.location+'/cancel');assert.equal(confirmation.status,200);assert.match(confirmation.html,/confirm that I want to cancel/);
  assert.deepEqual((await counts(db)),[1,2,2,2,1]);
  const response=await client.post(created.headers.location+'/cancel',{_csrf:token(confirmation),confirm_cancel:'yes'});
  assert.equal(response.status,303);assert.equal(response.headers.location,created.headers.location);
  assert.deepEqual((await counts(db)),[1,2,2,0,1]);assert.equal((await service.getFlight(instance)).seats_left,beforeSeats+2);
  const booking=(await db.prepare('SELECT * FROM bookings').get());assert.equal(booking.status,'cancelled');assert.ok(booking.cancelled_at);
  assert.equal(booking.created_at,before.created_at);assert.equal(booking.total_cents,before.total_cents);
  assert.equal((await db.prepare('SELECT payment_status FROM payments').get()).payment_status,'simulated_refunded');
  const history=await client.get(created.headers.location);assert.match(history.html,/historical seats/);assert.match(history.html,/Simulated refund/);
  assert.match(history.html,/Alice Fictional/);for(const seat of seats.slice(0,2)) assert.ok(history.html.includes(`${seat.seat_number} · Economy`));
  assert.doesNotMatch(history.html,/Cancel Booking/);assert.match((await client.get('/account')).html,/Cancelled/);
  assert.equal((await book()).status,303);
});
test('second cancellation is rejected with no history changes', async t => {
  const {db,client,book}=await setup(t);const created=await book();const page=await client.get(created.headers.location+'/cancel');
  await client.post(created.headers.location+'/cancel',{_csrf:token(page),confirm_cancel:'yes'});
  const before=(await db.prepare('SELECT cancelled_at FROM bookings').get()).cancelled_at;
  const response=await client.post(created.headers.location+'/cancel',{_csrf:token(page),confirm_cancel:'yes'});
  assert.equal(response.status,409);assert.match(response.html,/already been cancelled/);
  assert.equal((await db.prepare('SELECT cancelled_at FROM bookings').get()).cancelled_at,before);
  assert.deepEqual((await counts(db)),[1,2,2,0,1]);assert.equal((await client.get(created.headers.location+'/cancel')).status,409);
});
test('cancellation requires both a CSRF token and explicit confirmation', async t => {
  const {db,client,book}=await setup(t);const created=await book();const page=await client.get(created.headers.location+'/cancel');
  assert.equal((await client.post(created.headers.location+'/cancel',{confirm_cancel:'yes'})).status,403);
  assert.equal((await client.post(created.headers.location+'/cancel',{_csrf:token(page)})).status,400);
  assert.deepEqual((await counts(db)),[1,2,2,2,1]);
});
test('another customer, even an admin using customer routes, cannot view or cancel an owned booking', async t => {
  const {db,client,book,login}=await setup(t);const created=await book();const other=await login('other@example.com');
  const page=await other.get('/account');
  for(const url of [created.headers.location,created.headers.location+'/cancel']) assert.equal((await other.get(url)).status,404);
  assert.equal((await other.post(created.headers.location+'/cancel',{_csrf:token(page),confirm_cancel:'yes'})).status,404);
  (await db.prepare("UPDATE users SET role='admin' WHERE email=?").run('other@example.com'));
  assert.equal((await other.post(created.headers.location+'/cancel',{_csrf:token(page),confirm_cancel:'yes'})).status,404);
  const reference=(await db.prepare('SELECT reference FROM bookings').get()).reference;
  assert.equal((await other.get(`/booking/${reference}?email=customer@example.com`)).status,404);
  assert.deepEqual((await counts(db)),[1,2,2,2,1]);assert.equal((await client.get(created.headers.location)).status,200);
});
test('anonymous callers cannot cancel or use the authenticated passenger step', async t => {
  const {app,book,instance}=await setup(t);const created=await book();const guest=createClient(app);const page=await guest.get('/login');
  const csrf=token(page);
  for(const url of [created.headers.location+'/cancel',`/flights/${instance}/seats`]) {
    assert.equal((await guest.post(url,{_csrf:csrf,confirm_cancel:'yes',...payload([first])})).headers.location,'/login');
  }
  assert.equal((await guest.post(`/flights/${instance}/book`,{_csrf:csrf,...payload([first])})).status,400);
});
test('departed bookings cannot be cancelled and have no cancel action', async t => {
  const {db,client,book,instance}=await setup(t);const created=await book();
  (await db.prepare('UPDATE flight_instances SET departure=?,arrival=? WHERE id=?').run('2020-01-01T10:00','2020-01-01T12:00',instance));
  const page=await client.get(created.headers.location);assert.doesNotMatch(page.html,/Cancel Booking/);
  const response=await client.post(created.headers.location+'/cancel',{_csrf:token(page),confirm_cancel:'yes'});
  assert.equal(response.status,409);assert.equal((await db.prepare('SELECT status FROM bookings').get()).status,'confirmed');
});
test('refund failure rolls back the customer cancellation completely', async t => {
  const {db,client,book}=await setup(t);const created=await book();const page=await client.get(created.headers.location+'/cancel');
  (await db.exec("CREATE TRIGGER test_customer_refund_failure BEFORE UPDATE ON payments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced refund failure'"));
  const response=await client.post(created.headers.location+'/cancel',{_csrf:token(page),confirm_cancel:'yes'});
  assert.equal(response.status,500);assert.deepEqual((await counts(db)),[1,2,2,2,1]);assert.equal((await db.prepare('SELECT status FROM bookings').get()).status,'confirmed');
});
