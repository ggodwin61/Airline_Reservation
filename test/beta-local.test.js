const test = require('node:test');
const assert = require('node:assert/strict');
const session = require('express-session');
const { createApp } = require('../server');
const { createClient, token, bookingToken, fareQuote } = require('../test-support/http');
const { issueBookingToken, bookingRequestKey } = require('../booking-request');
const { createRecovery } = require('../password-recovery');
const { validatePassengers } = require('../booking-input');

const flight = {id:1,flight_no:'NS 204',origin:'JFK',destination:'LAX',departure:'2099-01-01T10:00',arrival:'2099-01-01T14:00',price_cents:28900,seats_left:10,seats_total:10};
// Read-only fixture: these HTTP checks must never attempt a database mutation.
function client() {
  const db = {transaction() {return {};}, prepare(sql) {
    if (sql.includes('FROM airports ORDER BY city')) return {all: async () => [{code:'JFK',city:'New York'},{code:'LAX',city:'Los Angeles'}]};
    if (sql.includes('available_flights')) return {get: async () => flight};
    if (sql.includes('FROM aircraft_cabins')) return {get:async()=>undefined};
    if (sql.includes('FROM seats s')) return {all:async()=>['1A','1B','1C','1D'].map((seat_number,n)=>({id:n+1,seat_number,seat_class:'economy',occupied:0}))};
    throw new Error(`Unexpected database operation: ${sql}`);
  }};
  return createClient(createApp({db,sessionStore:new session.MemoryStore(),sessionSecret:'local-test-secret',production:false}));
}
test('booking tokens reject tampering and use by another session', () => {
  const value = issueBookingToken('one');
  assert.match(bookingRequestKey(value,'one'), /^[a-f0-9]{64}$/);
  assert.equal(bookingRequestKey(value,'two'), null);
  assert.equal(bookingRequestKey(value.slice(0,-1)+'z','one'), null);
  assert.equal(bookingRequestKey([value],'one'), null);
  assert.notEqual(bookingRequestKey(issueBookingToken('one'),'one'), bookingRequestKey(value,'one'));
});
test('guest forms collect all travelers and label flight times UTC without JavaScript', async () => {
  const response = await client().get('/flights/1?travelers=3');
  assert.equal(response.status,200);
  assert.equal((response.html.match(/name="passenger_\d_date_of_birth"/g)||[]).length,3);
  assert.match(response.html,/name="passenger_count" value="3"/);
  assert.match(response.html,/10:00 AM UTC/);
  assert.match(response.html,/accessibility.js/);
  assert.ok(bookingToken(response));
});
test('guest forms reject incomplete companions and repeated contact fields before writes', async () => {
  const c = client(); const page = await c.get('/flights/1?travelers=2');
  const payload = {_csrf:token(page),booking_token:bookingToken(page),fare_quote:fareQuote(page),first_name:'Demo',last_name:'Traveler',email:'demo@example.com',passenger_count:'2',passenger_0_first_name:'Demo',passenger_0_last_name:'Traveler',passenger_0_date_of_birth:'2000-01-01'};
  let response = await c.post('/flights/1/book',payload);
  assert.equal(response.status,400);assert.match(response.html,/Complete every required field/);
  const repeated = new URLSearchParams(payload); repeated.append('first_name','Other');
  response = await c.post('/flights/1/book',repeated);
  assert.equal(response.status,400);assert.match(response.html,/valid contact/);
  response = await c.post('/flights/1/book',{...payload,booking_token:'bad'});
  assert.equal(response.status,400);assert.match(response.html,/form has expired/);
});
test('recovery page is accessible and invalid codes never reach the database', async () => {
  const c=client();const page=await c.get('/reset-password');
  assert.equal(page.status,200);assert.match(page.html,/autocomplete="new-password"/);assert.match(page.html,/aria-describedby="password-help"/);
  const response=await c.post('/reset-password',{_csrf:token(page),email:'demo@example.com',token:'bad',password:'Password123!',confirm_password:'Password123!'});
  assert.equal(response.status,400);assert.match(response.html,/Invalid or expired/);
  await assert.rejects(createRecovery({}).redeem({email:'demo@example.com',token:'a'.repeat(64),password:'short',confirm_password:'short'}), /matching passwords/);
});
test('public recovery requests share the authentication abuse limit', async () => {
  const c=client();const page=await c.get('/reset-password');
  for (let n=0;n<20;n++) assert.equal((await c.post('/reset-password',{_csrf:token(page)})).status,400);
  const blocked=await c.post('/LOGIN/',{_csrf:token(page)});
  assert.equal(blocked.status,429);assert.match(blocked.headers['retry-after'],/^\d+$/);assert.match(blocked.html,/Please try again later/);
});
test('individual passenger validation rejects impossible dates and malformed names', () => {
  assert.throws(()=>validatePassengers([{first_name:'Demo',last_name:'Traveler',date_of_birth:'2020-02-30'}]),/valid date/);
  assert.throws(()=>validatePassengers([{first_name:'Bad\u0000Name',last_name:'Traveler',date_of_birth:'2000-01-01'}]),/first and last/);
});
test('password changes invalidate stale sessions even if a concurrent request restores an old session', async () => {
  const {createAuth}=require('../auth');const bcrypt=require('bcrypt');
  let row={id:1,first_name:'Demo',last_name:'User',email:'demo@example.com',role:'customer',password_hash:await bcrypt.hash('Original123!',4)};
  const auth=createAuth({prepare:()=>({get:async()=>({...row})})});
  const login=await auth.authenticate('demo@example.com','Original123!');
  const req={session:{userId:1,credentialHash:login.credentialHash}};const res={locals:{}};
  await auth.attachUser(req,res,()=>{});assert.equal(req.user.id,1);assert.equal(req.user.password_hash,undefined);assert.equal(req.user.credentialHash,undefined);
  row.password_hash=await bcrypt.hash('Replacement123!',4);
  await auth.attachUser(req,res,()=>{});assert.equal(req.user,null);assert.equal(req.session.userId,undefined);
});
