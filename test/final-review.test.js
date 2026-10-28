const { test, openDatabase } = require('../test-support/mysql');
const assert=require('node:assert/strict');
const bcrypt=require('bcrypt');

const {MySQLSessionStore}=require('../session-store');
const {createApp}=require('../server');
const {createClient,token,bookingToken,fareQuote}=require('../test-support/http');
async function setup(t){
  const db=(await openDatabase());const store=await new MySQLSessionStore(db).initialize();const errors=[];
  const app=createApp({db,sessionStore:store,production:false,logger:{error:(...args)=>errors.push(args)}});
  t.after(async ()=>{store.close();(await db.close());});return {db,store,client:createClient(app),errors};
}
test('search rejects invalid and past dates and same-airport routes with understandable errors',async t=>{
  const {client}=(await setup(t));
  for(const [query,message] of [['date=2026-02-30',/valid departure date/],['date=not-a-date',/valid departure date/],
    ['date=2000-01-01',/future departure date/],['from=JFK&to=JFK',/must be different/],['date=2026-10-15&date=2026-10-16',/Choose one/]]){
    const response=await client.get('/?'+query);assert.equal(response.status,400);assert.match(response.html,message);
  }
});
test('malformed URLs and oversized forms produce friendly 400/413 pages without internal details',async t=>{
  const {client,errors}=(await setup(t));
  let response=await client.get('/flights/%ZZ');assert.equal(response.status,400);assert.match(response.html,/Check your request/);assert.doesNotMatch(response.html,/URIError|decode_param|node_modules/);
  response=await client.post('/register',{password:'SENSITIVE-DATA-'.repeat(1500)});assert.equal(response.status,413);assert.match(response.html,/too large/);assert.doesNotMatch(response.html,/SENSITIVE-DATA|PayloadTooLargeError|node_modules/);
  assert.equal(errors.length,2);assert.ok(!JSON.stringify(errors).includes('SENSITIVE-DATA'));
});
test('unexpected booking faults return sanitized 500 pages and safe server diagnostics',async t=>{
  const {db,client,errors}=(await setup(t));const hash=await bcrypt.hash('Fixture123!',4);
  (await db.prepare('INSERT INTO users(first_name,last_name,email,password_hash) VALUES(?,?,?,?)').run('Demo','User','review@example.com',hash));
  let page=await client.get('/login');assert.equal((await client.post('/login',{_csrf:token(page),email:'review@example.com',password:'Fixture123!'})).status,303);
  page=await client.get('/flights/1');const seat=(await db.prepare('SELECT id FROM seats LIMIT 1').get()).id;
  (await db.exec("CREATE TRIGGER final_review_failure BEFORE INSERT ON payments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private database diagnostic'"));
  const response=await client.post('/flights/1/book',{_csrf:token(page),booking_token:bookingToken(page),fare_quote:fareQuote(page),passenger_count:'1',passenger_0_first_name:'PrivatePassenger',passenger_0_last_name:'Example',passenger_0_date_of_birth:'2000-01-01',passenger_0_seat_id:seat});
  assert.equal(response.status,500);assert.match(response.html,/Something went wrong/);assert.doesNotMatch(response.html,/private database diagnostic|SQLITE|node_modules|PrivatePassenger/);
  assert.equal(errors.length,1);const logs=JSON.stringify(errors);assert.match(logs,/ER_SIGNAL_EXCEPTION/);assert.doesNotMatch(logs,/private database diagnostic|PrivatePassenger|Fixture123|review@example/);
  assert.equal((await db.prepare('SELECT count(*) count FROM bookings').get()).count,0);
});
test('private project files are never served and unsupported POST bodies fail safely',async t=>{
  const {client}=(await setup(t));
  const home=await client.get('/');assert.equal(home.headers['x-frame-options'],'DENY');assert.match(home.headers['content-security-policy'],/frame-ancestors 'none'/);assert.equal(home.headers['referrer-policy'],'same-origin');assert.match(home.headers['content-security-policy'],/script-src 'self'/);assert.match(home.headers['content-security-policy'],/form-action 'self'/);
  for(const url of ['/.env','/airline.db','/schema.sql','/session-store.js','/package-lock.json']){
    const response=await client.get(url);assert.equal(response.status,404);assert.match(response.html,/couldn’t find that/);
  }
  const response=await client.request('POST','/login',undefined,{'content-type':'application/json'});
  assert.equal(response.status,403);assert.match(response.html,/form has expired/);
});

test('registration and guest booking reject malformed email dots and domain labels',async t=>{
  const {client,db}=(await setup(t));const page=await client.get('/register');const csrf=token(page);
  for(const email of ['.name@example.com','name.@example.com','na..me@example.com','name@ex..ample.com','name@-example.com','name@example_.com']) {
    const response=await client.post('/register',{_csrf:csrf,first_name:'Demo',last_name:'User',email,password:'Fixture123!',confirm_password:'Fixture123!'});
    assert.equal(response.status,400);assert.match(response.html,/valid email/);
    const guestPage=await client.get('/flights/1');
    const guest=await client.post('/flights/1/book',{_csrf:csrf,booking_token:bookingToken(guestPage),fare_quote:fareQuote(guestPage),first_name:'Demo',last_name:'User',email,passengers:'1'});
    assert.equal(guest.status,400);assert.match(guest.html,/valid contact name and email address/);
  }
  assert.equal((await db.prepare('SELECT count(*) count FROM users').get()).count,0);
  assert.equal((await db.prepare('SELECT count(*) count FROM bookings').get()).count,0);
});
test('guest booking rejects repeated fields and control characters without creating records',async t=>{
  const {db,client}=(await setup(t));const page=await client.get('/flights/1');
  for(const changes of [{field:'first_name',value:'Two'},{field:'passenger_count',value:'2'},{field:'first_name',value:'Bad\u0000Name',replace:true}]){
    const body=new URLSearchParams({_csrf:token(page),booking_token:bookingToken(page),fare_quote:fareQuote(page),passenger_count:'1',passenger_0_first_name:'Demo',passenger_0_last_name:'Traveler',passenger_0_date_of_birth:'2000-01-01',first_name:'Demo',last_name:'Traveler',email:'demo@example.com',passengers:'1'});
    if(changes.replace) body.set(changes.field,changes.value);else body.append(changes.field,changes.value);
    const response=await client.post('/flights/1/book',body);
    assert.equal(response.status,400);assert.equal((await db.prepare('SELECT count(*) count FROM bookings').get()).count,0);
  }
});
