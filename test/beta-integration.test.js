const { test, openDatabase } = require('../test-support/mysql');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { createReservationService } = require('../reservations');
const { createRecovery } = require('../password-recovery');
const { MySQLSessionStore } = require('../session-store');
const { createApp } = require('../server');
const { createClient, token, bookingToken, fareQuote } = require('../test-support/http');
async function setup(t) {
  const db=await openDatabase(); const store=await new MySQLSessionStore(db).initialize();
  t.after(async()=>{store.close();await db.close();});
  const hash=await bcrypt.hash('Fixture123!',4);
  const userId=Number((await db.prepare("INSERT INTO users(first_name,last_name,email,password_hash,role) VALUES (?,?,?,?,'admin')").run('Demo','Admin','admin@example.com',hash)).lastInsertRowid);
  const app=createApp({db,sessionStore:store,production:false}); const client=createClient(app);
  const login=await client.get('/login');assert.equal((await client.post('/login',{_csrf:token(login),email:'admin@example.com',password:'Fixture123!'})).status,303);
  const instance=(await db.prepare('SELECT id FROM flight_instances ORDER BY id LIMIT 1').get()).id;
  const input={flightInstanceId:instance,first_name:'Demo',last_name:'Traveler',email:'guest@example.com',passengers:[{first_name:'Alice',last_name:'Example',date_of_birth:'2000-01-01'},{first_name:'Bob',last_name:'Example',date_of_birth:'2001-01-01'}],requestKey:'a'.repeat(64)};
  return {db,store,userId,app,client,instance,input,service:createReservationService(db)};
}
test('concurrent guest retries create one complete booking and reject changed payloads',async t=>{
  const {db,service,input}=await setup(t);
  const [one,two]=await Promise.all([service.createGuestBooking(input),service.createGuestBooking(input)]);
  assert.equal(one.reference,two.reference);
  assert.equal((await db.prepare('SELECT count(*) count FROM bookings').get()).count,1);
  assert.equal((await db.prepare('SELECT count(*) count FROM payments').get()).count,1);
  assert.equal((await db.prepare('SELECT count(*) count FROM booking_passengers WHERE details_complete=1').get()).count,2);
  await assert.rejects(service.createGuestBooking({...input,email:'different@example.com'}),/different details/);
});
test('failed booking rolls back its retry key so the same request can succeed later',async t=>{
  const {db,service,input}=await setup(t);
  await db.exec("CREATE TRIGGER beta_fail_payment BEFORE INSERT ON payments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test failure'");
  await assert.rejects(service.createGuestBooking(input));
  assert.equal((await db.prepare('SELECT count(*) count FROM booking_requests').get()).count,0);
  await db.exec('DROP TRIGGER beta_fail_payment');
  await service.createGuestBooking(input);
  assert.equal((await db.prepare('SELECT count(*) count FROM bookings').get()).count,1);
});
test('authenticated HTTP booking retries return the original confirmation',async t=>{
  const {db,client,instance,service}=await setup(t);
  const page=await client.get(`/flights/${instance}`);const seat=(await service.getSeats(instance))[0].id;
  const body={_csrf:token(page),booking_token:bookingToken(page),fare_quote:fareQuote(page),passenger_count:'1',passenger_0_first_name:'Demo',passenger_0_last_name:'Traveler',passenger_0_date_of_birth:'2000-01-01',passenger_0_seat_id:String(seat)};
  const one=await client.post(`/flights/${instance}/book`,body);const two=await client.post(`/flights/${instance}/book`,body);
  assert.equal(one.status,303);assert.equal(two.status,303);assert.equal(one.headers.location,two.headers.location);
  assert.equal((await db.prepare('SELECT count(*) count FROM bookings').get()).count,1);
});
test('recovery codes are hashed, expire, are single use and revoke old sessions',async t=>{
  const {db,client,app,userId}=await setup(t);const recovery=createRecovery(db);
  const oldCookie=client.cookie;const code=await recovery.issue('admin@example.com');
  const stored=await db.prepare('SELECT * FROM password_resets').get();assert.notEqual(stored.token_hash,code);
  const page=await client.get('/reset-password');const payload={_csrf:token(page),email:'admin@example.com',token:code,password:'Replacement123!',confirm_password:'Replacement123!'};
  assert.equal((await client.post('/reset-password',payload)).status,200);
  const stale=createClient(app);stale.cookie=oldCookie;assert.equal((await stale.get('/account')).headers.location,'/login');
  await assert.rejects(recovery.redeem(payload),/Invalid or expired/);
  const user=await db.prepare('SELECT password_hash FROM users WHERE id=?').get(userId);
  assert.ok(await bcrypt.compare('Replacement123!',user.password_hash));assert.ok(!await bcrypt.compare('Fixture123!',user.password_hash));
  const expired=await recovery.issue('admin@example.com');await db.prepare('UPDATE password_resets SET expires_at=0').run();
  await assert.rejects(recovery.redeem({...payload,token:expired}),/Invalid or expired/);
});
test('admin changes and cancellations record actors; audit failure rolls back the change',async t=>{
  const {db,client,userId,service,input}=await setup(t);const page=await client.get('/admin');
  const payload={_csrf:token(page),code:'ZZZ',name:'Test airport',city:'Test city',country:'US'};
  assert.equal((await client.post('/admin/airports',payload)).status,303);
  const audit=await db.prepare('SELECT * FROM admin_audit').get();assert.equal(audit.actor_id,userId);assert.equal(audit.action,'create');
  const booking=await service.createGuestBooking(input);await service.cancelAdminBooking({reference:booking.reference,userId});
  assert.equal((await db.prepare("SELECT target FROM admin_audit WHERE action='cancel'").get()).target,booking.reference);
  assert.match((await client.get('/admin/audit')).html,/admin@example.com/);
  await db.exec("CREATE TRIGGER beta_audit_fail BEFORE INSERT ON admin_audit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test audit failure'");
  assert.equal((await client.post('/admin/airports',{...payload,code:'YYY'})).status,500);
  assert.equal(await db.prepare("SELECT id FROM airports WHERE code='YYY'").get(),undefined);
});
test('additive upgrade and repeat startup preserve existing reservations',async t=>{
  const {db,service,input}=await setup(t);
  // Simulate the pre-upgrade schema while retaining an existing complete booking.
  const booking=await service.createGuestBooking({...input,requestKey:undefined});
  await db.exec('DROP TABLE booking_requests');await db.exec('DROP TABLE password_resets');await db.exec('DROP TABLE admin_audit');
  await db.prepare('DELETE FROM schema_migrations WHERE version=2').run();
  const {connectionOptions}=require('../mysql-client');const {openDatabase:openApp}=require('../database');
  const {name}=await db.prepare('SELECT DATABASE() AS name').get();
  for(let n=0;n<2;n++) {
    const reopened=await openApp({...connectionOptions({MYSQL_URL:process.env.MYSQL_TEST_URL}),database:name},{seedDemo:false});
    try {
      assert.equal((await reopened.prepare('SELECT reference FROM bookings WHERE id=?').get(booking.id)).reference,booking.reference);
      assert.deepEqual((await reopened.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).map(row=>row.version),[1,2,3,4]);
    } finally {await reopened.close();}
  }
});
