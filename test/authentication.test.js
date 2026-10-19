const { test, openDatabase } = require('../test-support/mysql');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { MySQLSessionStore } = require('../session-store');
const { createApp } = require('../server');
const { createReservationService } = require('../reservations');
const { promoteAdmin } = require('../scripts/promote-admin');
const { createClient, token, bookingToken, fareQuote } = require('../test-support/http');
const secret = 'test-session-secret-only-'.repeat(3);
const registration = { first_name:'Demo',last_name:'Customer',email:'demo@example.com',password:'Fictional123!',confirm_password:'Fictional123!' };

async function setup(t, options = {}) {
  const db = (await openDatabase());
  const store = await new MySQLSessionStore(db).initialize();
  const app = createApp({ db, sessionStore:store, sessionSecret:secret, production:false, ...options });
  t.after(async () => {store.close();(await db.close());});
  return { db, store, app, client:createClient(app), service:createReservationService(db), instance:(await db.prepare('SELECT id FROM flight_instances LIMIT 1').get()).id };
}
async function register(client, changes={}) {
  const page = await client.get('/register');
  return client.post('/register',{...registration,...changes,_csrf:token(page)});
}
async function login(client, email=registration.email, password=registration.password) {
  const page = await client.get('/login');
  return client.post('/login',{email,password,_csrf:token(page)});
}

test('registration normalizes email, hashes the password and ignores a submitted admin role', async t => {
  const {db,store,client}=(await setup(t));
  const response=await register(client,{first_name:' Demo ',email:'  DEMO@EXAMPLE.COM  ',role:'admin'});
  assert.equal(response.status,303);assert.equal(response.headers.location,'/login?registered=1');
  const user=(await db.prepare('SELECT * FROM users').get());
  assert.equal(user.email,'demo@example.com');assert.equal(user.first_name,'Demo');assert.equal(user.role,'customer');
  assert.notEqual(user.password_hash,registration.password);assert.equal(bcrypt.getRounds(user.password_hash),12);
  assert.equal(await bcrypt.compare(registration.password,user.password_hash),true);
  const page=await client.get('/login?registered=1');assert.match(page.html,/Your account is ready/);
  assert.ok(!page.html.includes(user.password_hash));assert.ok(!JSON.stringify((await db.prepare('SELECT data FROM sessions').all())).includes(registration.password));
});
test('duplicate normalized email is rejected without changing the existing user', async t => {
  const {db,client}=(await setup(t));await register(client);
  const response=await register(client,{email:' DEMO@EXAMPLE.COM '});
  assert.equal(response.status,400);assert.match(response.html,/already exists/);
  assert.equal((await db.prepare('SELECT count(*) count FROM users').get()).count,1);
});
test('required fields, malformed emails and password confirmation are validated without reflecting passwords', async t => {
  const {db,client}=(await setup(t));
  for(const changes of [{first_name:''},{last_name:''},{email:'bad'},{password:'short',confirm_password:'short'},
    {confirm_password:'Different123!'},{password:'é'.repeat(40),confirm_password:'é'.repeat(40)}]) {
    const response=await register(client,changes);assert.equal(response.status,400);
    assert.ok(!response.html.includes(registration.password));assert.ok(!response.html.includes('Different123!'));
  }
  assert.equal((await db.prepare('SELECT count(*) count FROM users').get()).count,0);
});
test('login verifies bcrypt, regenerates the session and redirects to the account', async t => {
  const {db,store,client}=(await setup(t));await register(client);
  const oldCookie=client.cookie;
  const oldSid=(await db.prepare('SELECT sid FROM sessions').get()).sid;
  const response=await login(client,' DEMO@EXAMPLE.COM ');
  assert.equal(response.status,303);assert.equal(response.headers.location,'/account');assert.notEqual(client.cookie,oldCookie);
  assert.equal((await db.prepare('SELECT sid FROM sessions WHERE sid=?').get(oldSid)),undefined);
  const data=JSON.parse((await db.prepare('SELECT data FROM sessions').get()).data);
  assert.equal(data.userId,(await db.prepare('SELECT id FROM users').get()).id);
  assert.equal(data.password,undefined);assert.equal(data.password_hash,undefined);
  assert.match(response.headers['set-cookie'][0],/HttpOnly/);assert.match(response.headers['set-cookie'][0],/SameSite=Lax/);
  assert.doesNotMatch(response.headers['set-cookie'][0],/; Secure/);
});
test('wrong password, missing account, empty fields and SQL-like inputs reject login', async t => {
  const {client}=(await setup(t));await register(client);
  for(const [email,password] of [['demo@example.com','WrongPassword!'],['missing@example.com','Fictional123!'],['',''],["' OR 1=1 --",'Fictional123!']]) {
    const response=await login(client,email,password);assert.equal(response.status,401);assert.match(response.html,/Invalid email or password/);
    assert.equal((await client.get('/account')).headers.location,'/login');
  }
});
test('logout destroys the session, clears the cookie, and invalidates a copied cookie', async t => {
  const {app,store,client,db}=(await setup(t));await register(client);await login(client);
  const page=await client.get('/account');const oldCookie=client.cookie;
  const oldSid=(await db.prepare('SELECT sid FROM sessions').get()).sid;
  const response=await client.post('/logout',{_csrf:token(page)});
  assert.equal(response.status,303);assert.equal(response.headers.location,'/');
  assert.match(response.headers['set-cookie'][0],/Expires=Thu, 01 Jan 1970/);
  assert.equal((await db.prepare('SELECT sid FROM sessions WHERE sid=?').get(oldSid)),undefined);
  const attacker=createClient(app);attacker.cookie=oldCookie;
  assert.equal((await attacker.get('/account')).headers.location,'/login');
  assert.equal((await client.get('/logout')).status,404);
});
test('anonymous account and owned-booking requests redirect to login', async t => {
  const {client}=(await setup(t));
  for(const route of ['/account','/account/bookings/NSUNKNOWN']) {
    const response=await client.get(route);assert.equal(response.status,303);assert.equal(response.headers.location,'/login');
  }
});
test('account shows only owned bookings including cancelled history and never password hashes', async t => {
  const {db,app,client,service,instance}=(await setup(t));
  await register(client);await login(client);
  const otherClient=createClient(app);await register(otherClient,{email:'other@example.com'});
  const owner=(await db.prepare('SELECT id,password_hash FROM users WHERE email=?').get('demo@example.com'));
  const other=(await db.prepare('SELECT id FROM users WHERE email=?').get('other@example.com'));
  const owned=(await service.createFormBooking({userId:owner.id,flightInstanceId:instance,first_name:'Demo',last_name:'Customer',passengers:2}));
  const hidden=(await service.createFormBooking({userId:other.id,flightInstanceId:instance,first_name:'Other',last_name:'Customer',passengers:1}));
  (await service.cancelBooking({bookingId:owned.id,userId:owner.id}));
  const response=await client.get('/account');assert.equal(response.status,200);
  assert.match(response.html,/demo@example.com/);assert.ok(response.html.includes(owned.reference));assert.ok(!response.html.includes(hidden.reference));
  assert.match(response.html,/Cancelled/);assert.match(response.html,/\$578\.00/);assert.match(response.html,/JFK → LAX/);
  assert.ok(!response.html.includes(owner.password_hash));
  const detail=await client.get(`/account/bookings/${owned.reference}`);assert.equal(detail.status,200);assert.match(detail.html,/Booking cancelled/);
});
test('customers cannot access another owner via account, legacy lookup or legacy confirmation', async t => {
  const {db,app,client,service,instance}=(await setup(t));await register(client);await login(client);
  const other=createClient(app);await register(other,{email:'other@example.com'});await login(other,'other@example.com');
  const owner=(await db.prepare('SELECT id FROM users WHERE email=?').get('demo@example.com'));
  const booking=(await service.createFormBooking({userId:owner.id,flightInstanceId:instance,first_name:'Demo',last_name:'Customer',passengers:1}));
  assert.equal((await other.get(`/account/bookings/${booking.reference}`)).status,404);
  assert.equal((await other.get(`/booking/${booking.reference}?email=demo@example.com`)).status,404);
  const page=await other.get('/manage');
  assert.equal((await other.post('/manage',{_csrf:token(page),reference:booking.reference,email:'demo@example.com'})).status,404);
  assert.equal((await client.get(`/account/bookings/${booking.reference}`)).status,200);
});
test('authenticated form bookings use session ownership and ignore forged owner/email values', async t => {
  const {db,client,instance}=(await setup(t));await register(client);await login(client);
  const owner=(await db.prepare('SELECT id FROM users').get()).id;
  const page=await client.get(`/flights/${instance}`);
  const seats=(await db.prepare(`SELECT s.id FROM seats s JOIN flights f ON f.aircraft_id=s.aircraft_id
    JOIN flight_instances fi ON fi.flight_id=f.id WHERE fi.id=? ORDER BY s.id LIMIT 2`).all(instance));
  const response=await client.post(`/flights/${instance}/book`,{_csrf:token(page),booking_token:bookingToken(page),fare_quote:fareQuote(page),email:'forged@example.com',user_id:999999,passenger_count:'2',
    passenger_0_first_name:'Fictional',passenger_0_last_name:'Traveler',passenger_0_date_of_birth:'2000-01-01',passenger_0_seat_id:seats[0].id,
    passenger_1_first_name:'Second',passenger_1_last_name:'Traveler',passenger_1_date_of_birth:'2001-01-01',passenger_1_seat_id:seats[1].id});
  assert.equal(response.status,303);assert.match(response.headers.location,/^\/account\/bookings\//);
  const booking=(await db.prepare('SELECT * FROM bookings').get());assert.equal(booking.user_id,owner);assert.equal(booking.email,'demo@example.com');
  assert.equal((await db.prepare('SELECT count(*) count FROM booking_passengers WHERE details_complete=1').get()).count,2);
  assert.equal((await client.get(response.headers.location)).status,200);
});
test('customer admin access is forbidden; promoted admin has the dashboard and link', async t => {
  const {db,client}=(await setup(t));await register(client);await login(client);
  let response=await client.get('/admin');assert.equal(response.status,403);
  assert.doesNotMatch((await client.get('/account')).html,/href="\/admin"/);
  (await promoteAdmin(db,' DEMO@EXAMPLE.COM '));
  response=await client.get('/admin');assert.equal(response.status,200);assert.match(response.html,/Admin dashboard/);
  assert.match(response.html,/href="\/admin"/);
  (await db.prepare("UPDATE users SET role='customer' WHERE email=?").run('demo@example.com'));
  assert.equal((await client.get('/admin')).status,403);
  await assert.rejects(async ()=>(await promoteAdmin(db,'missing@example.com')),/Account not found/);
});
test('anonymous admin access redirects and logged-out navigation offers login/register', async t => {
  const {client}=(await setup(t));const response=await client.get('/admin');assert.equal(response.headers.location,'/login');
  const home=await client.get('/');assert.match(home.html,/href="\/login"/);assert.match(home.html,/href="\/register"/);assert.doesNotMatch(home.html,/href="\/admin"/);
});
test('missing, invalid and Unicode form tokens reject state-changing requests', async t => {
  const {db,client}=(await setup(t));const page=await client.get('/register');
  for(const value of [undefined,'wrong','é'.repeat(64)]) {
    const response=await client.post('/register',{...registration,...(value===undefined?{}:{_csrf:value})});assert.equal(response.status,403);
  }
  assert.equal((await db.prepare('SELECT count(*) count FROM users').get()).count,0);
  await client.post('/register',{...registration,_csrf:token(page)});await login(client);
  assert.equal((await client.post('/logout',{})).status,403);
  assert.equal((await client.get('/account')).status,200);
});
test('sessions expire and forged cookie signatures do not authenticate', async t => {
  const {app,store,client,db}=(await setup(t));await register(client);await login(client);
  const forged=createClient(app);forged.cookie=client.cookie+'tampered';
  assert.equal((await forged.get('/account')).headers.location,'/login');
  (await db.prepare('UPDATE sessions SET expires_at=?').run(Date.now()-1));
  assert.equal((await client.get('/account')).headers.location,'/login');
});
test('HTTPS cookies are Secure and production rejects a missing signing secret', async t => {
  const {db,store,app}=(await setup(t,{production:true}));
  const tlsClient=createClient(app,{encrypted:true});
  const response=await tlsClient.get('/login');assert.match(response.headers['set-cookie'][0],/; Secure/);
  assert.match(response.headers['set-cookie'][0],/HttpOnly/);
  assert.throws(()=>createApp({db,sessionStore:store,production:true,sessionSecret:''}),/SESSION_SECRET/);
  assert.equal((await createClient(app).get('/login')).headers['set-cookie'],undefined);
});
test('a saved session survives reopening its MySQL store with the same signing secret', async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'airline-session-test-'));
  const db=(await openDatabase());const filename=path.join(directory,'sessions.db');
  const first=await new MySQLSessionStore(db).initialize();let second;
  t.after(async ()=>{if(second)second.close();else first.close();(await db.close());fs.rmSync(directory,{recursive:true,force:true});});
  const client=createClient(createApp({db,sessionStore:first,sessionSecret:secret,production:false}));
  await register(client);await login(client);const cookie=client.cookie;first.close();
  second=await new MySQLSessionStore(db).initialize();
  const restarted=createClient(createApp({db,sessionStore:second,sessionSecret:secret,production:false}));restarted.cookie=cookie;
  const response=await restarted.get('/account');assert.equal(response.status,200);assert.match(response.html,/demo@example.com/);
});
