const { test, openDatabase } = require('../test-support/mysql');
const assert=require('node:assert/strict');
const bcrypt=require('bcrypt');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');


const {createApp}=require('../server');
const {MySQLSessionStore}=require('../session-store');
const {createReservationService}=require('../reservations');
const {entities}=require('../admin-service');
const {createClient,token}=require('../test-support/http');
const fixtureHash=bcrypt.hash('FixtureAdmin123!',4);
const airport={code:'atl',name:'Fictional Atlanta Airport',city:'Atlanta',state:'GA',country:'US'};
const aircraft={model:'Fictional Jet',registration_number:'test-001',seat_capacity:'4'};
async function setup(t) {
  const db=(await openDatabase());const store=await new MySQLSessionStore(db).initialize();
  const app=createApp({db,sessionStore:store,sessionSecret:'test-only-admin-session-secret-123456789',production:false});
  t.after(async ()=>{store.close();(await db.close());});
  const hash=await fixtureHash;
  for(const [name,email,role] of [['Admin','admin@example.com','admin'],['Customer','customer@example.com','customer']])
    (await db.prepare('INSERT INTO users(first_name,last_name,email,password_hash,role) VALUES(?,?,?,?,?)').run(name,'Demo',email,hash,role));
  async function login(email){const client=createClient(app);const page=await client.get('/login');assert.equal((await client.post('/login',{_csrf:token(page),email,password:'FixtureAdmin123!'})).status,303);return client;}
  const admin=await login('admin@example.com');const customer=await login('customer@example.com');
  const service=createReservationService(db);const instance=(await db.prepare('SELECT id FROM flight_instances ORDER BY id LIMIT 1').get()).id;
  const adminId=(await db.prepare('SELECT id FROM users WHERE role=?').get('admin')).id;
  const customerId=(await db.prepare('SELECT id FROM users WHERE role=?').get('customer')).id;
  async function post(url,values={},client=admin){const page=await client.get(client===admin?'/admin':'/account');return client.post(url,{_csrf:token(page),...values});}
  async function create(key,values){const response=await post(`/admin/${key}`,values);assert.equal(response.status,303,response.html);return Number(response.headers.location.split('/').at(-1));}
  async function book({guest=false,flight=instance,name='Fictional',email='guest@example.com'}={}){
    if(guest)return (await service.createGuestBooking({flightInstanceId:flight,first_name:name,last_name:'Traveler',email,passengers:[{first_name:name,last_name:'Traveler',date_of_birth:'2000-01-01'},{first_name:'Other',last_name:'Traveler',date_of_birth:'2001-01-01'}]}));
    const seats=(await (await service.getSeats(flight)).filter(s=>!s.occupied));
    return (await service.createBooking({userId:customerId,flightInstanceId:flight,requireManualSeats:true,passengers:[
      {first_name:name,last_name:'Traveler',date_of_birth:'2000-01-01',seat_id:seats[0].id},
      {first_name:'Second',last_name:'Passenger',date_of_birth:'2001-01-01',seat_id:seats[1].id}
    ]}));
  }
  return {db,app,admin,customer,service,instance,adminId,customerId,post,create,book};
}
async function row(db,table,id){return (await db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id));}
function counts(db){return Promise.all(['bookings','passengers','booking_passengers','seat_allocations','payments'].map(async table=>(await db.prepare(`SELECT count(*) count FROM ${table}`).get()).count));}

test('customers and anonymous users are denied from every admin section and action',async t=>{
  const {app,admin,customer,post}=await setup(t);const anonymous=createClient(app);
  const routes=['/admin','/admin/bookings','/admin/bookings/NSUNKNOWN','/admin/bookings/NSUNKNOWN/cancel','/admin/not-a-section'];
  for(const key of Object.keys(entities)) routes.push(...[`/admin/${key}`,`/admin/${key}/new`,`/admin/${key}/1`,`/admin/${key}/1/edit`,`/admin/${key}/1/delete`]);
  for(const url of routes){assert.equal((await customer.get(url)).status,403,url);assert.equal((await anonymous.get(url)).headers.location,'/login',url);}
  for(const key of Object.keys(entities)) for(const url of [`/admin/${key}`,`/admin/${key}/1/edit`,`/admin/${key}/1/delete`]) assert.equal((await post(url,{confirm:'yes'},customer)).status,403,url);
  assert.equal((await post('/admin/bookings/NSUNKNOWN/cancel',{confirm:'yes'},customer)).status,403);
  const signedOut=await anonymous.get('/login');assert.equal((await anonymous.post('/admin/airports',{_csrf:token(signedOut)})).headers.location,'/login');
  assert.equal((await admin.get('/admin')).status,200);
});
test('admin dashboard shows all counts, recent bookings and upcoming departures',async t=>{
  const {admin,book,db}=await setup(t);const booking=(await book());const response=await admin.get('/admin');
  assert.equal(response.status,200);for(const label of ['Users','Airports','Aircraft','Seats','Reusable flights','Dated departures','Confirmed bookings','Cancelled bookings','Recent bookings','Upcoming departures']) assert.ok(response.html.includes(label),label);
  assert.ok(response.html.includes(booking.reference));assert.match(response.html,/NS 204/);
  assert.equal((await db.prepare('SELECT count(*) count FROM users').get()).count,2);
});
test('all management list, create, view, edit and delete confirmation pages render',async t=>{
  const {admin,db}=await setup(t);
  for(const [key,entity] of Object.entries(entities)){
    const id=(await db.prepare(`SELECT id FROM ${entity.table} LIMIT 1`).get()).id;
    for(const url of [`/admin/${key}`,`/admin/${key}/new`,`/admin/${key}/${id}`,`/admin/${key}/${id}/edit`,`/admin/${key}/${id}/delete`]) assert.equal((await admin.get(url)).status,200,url);
  }
});
test('airport create/edit normalize code and customer search uses maintained airport records',async t=>{
  const {create,post,db,admin}=await setup(t);const id=await create('airports',airport);assert.equal((await row(db,'airports',id)).code,'ATL');
  assert.equal((await post(`/admin/airports/${id}/edit`,{...airport,code:' atl ',name:'Updated Airport',state:'  '})).status,303);
  assert.equal((await row(db,'airports',id)).name,'Updated Airport');assert.equal((await row(db,'airports',id)).state,null);
  assert.match((await admin.get('/')).html,/Atlanta \(ATL\)/);
});
test('duplicate airport code is rejected with a useful message and no extra row',async t=>{
  const {create,post,db}=await setup(t);await create('airports',airport);
  const response=await post('/admin/airports',{...airport,code:'ATL'});assert.equal(response.status,409);assert.match(response.html,/Airport code already exists/);
  assert.equal((await db.prepare('SELECT count(*) count FROM airports WHERE code=?').get('ATL')).count,1);
});
test('referenced airport deletion is protected while unused airport deletion requires confirmation',async t=>{
  const {db,post,create,admin}=await setup(t);const id=(await db.prepare('SELECT origin_airport_id id FROM flights LIMIT 1').get()).id;
  assert.equal((await post(`/admin/airports/${id}/delete`,{confirm:'yes'})).status,409);assert.ok((await row(db,'airports',id)));
  const unused=await create('airports',airport);assert.equal((await post(`/admin/airports/${unused}/delete`)).status,400);
  assert.equal((await admin.get(`/admin/airports/${unused}/delete`)).status,200);assert.ok((await row(db,'airports',unused)));
  assert.equal((await post(`/admin/airports/${unused}/delete`,{confirm:'yes'})).status,303);assert.equal((await row(db,'airports',unused)),undefined);
});
test('aircraft create/edit normalize registration and preserve capacity safeguards',async t=>{
  const {create,post,db}=await setup(t);const id=await create('aircraft',aircraft);assert.equal((await row(db,'aircraft',id)).registration_number,'TEST-001');
  assert.equal((await post(`/admin/aircraft/${id}/edit`,{...aircraft,model:'Updated Jet',seat_capacity:'8'})).status,303);assert.equal((await row(db,'aircraft',id)).seat_capacity,8);
  const occupied=(await db.prepare('SELECT id,model,registration_number FROM aircraft ORDER BY id LIMIT 1').get());
  assert.equal((await post(`/admin/aircraft/${occupied.id}/edit`,{...occupied,seat_capacity:'1'})).status,409);
});
test('duplicate aircraft registration and referenced aircraft deletion are rejected',async t=>{
  const {create,post,db}=await setup(t);await create('aircraft',aircraft);
  const duplicate=await post('/admin/aircraft',{...aircraft,registration_number:'test-001'});assert.equal(duplicate.status,409);assert.match(duplicate.html,/registration already exists/);
  const referenced=(await db.prepare('SELECT aircraft_id id FROM flights LIMIT 1').get()).id;assert.equal((await post(`/admin/aircraft/${referenced}/delete`,{confirm:'yes'})).status,409);
  const seatsOnly=await create('aircraft',{...aircraft,registration_number:'TEST-SEATS'});await create('seats',{aircraft_id:String(seatsOnly),seat_number:'1A',seat_class:'economy'});
  assert.equal((await post(`/admin/aircraft/${seatsOnly}/delete`,{confirm:'yes'})).status,409);
  const unused=await create('aircraft',{...aircraft,registration_number:'TEST-EMPTY'});assert.equal((await post(`/admin/aircraft/${unused}/delete`,{confirm:'yes'})).status,303);
});
test('seat create/edit allows unused identity updates and rejects duplicate numbers and capacity overflow',async t=>{
  const {create,post,db,admin}=await setup(t);const aircraftId=await create('aircraft',{...aircraft,seat_capacity:'2'});
  const id=await create('seats',{aircraft_id:String(aircraftId),seat_number:'1a',seat_class:'economy'});assert.equal((await row(db,'seats',id)).seat_number,'1A');
  assert.equal((await post(`/admin/seats/${id}/edit`,{aircraft_id:String(aircraftId),seat_number:'2b',seat_class:'business'})).status,303);
  assert.equal((await row(db,'seats',id)).seat_number,'2B');assert.equal((await row(db,'seats',id)).seat_class,'business');
  const duplicate=await post('/admin/seats',{aircraft_id:String(aircraftId),seat_number:'2b',seat_class:'first'});assert.equal(duplicate.status,409);assert.match(duplicate.html,/Seat number already exists/);
  await create('seats',{aircraft_id:String(aircraftId),seat_number:'3A',seat_class:'economy'});
  assert.equal((await post('/admin/seats',{aircraft_id:String(aircraftId),seat_number:'4A',seat_class:'economy'})).status,409);
  const page=await admin.get(`/admin/aircraft/${aircraftId}`);assert.match(page.html,/View \/ edit seats/);
  assert.equal((await post(`/admin/seats/${id}/delete`,{confirm:'yes'})).status,303);
});
test('booked seats cannot be deleted, renamed or reclassified even after cancellation',async t=>{
  const {db,post,book,service,customerId}=await setup(t);const booking=(await book());
  const seat=(await db.prepare('SELECT s.* FROM seats s JOIN booking_passengers bp ON bp.assigned_seat_id=s.id WHERE bp.booking_id=? LIMIT 1').get(booking.id));
  for(const cancelled of [false,true]){
    if(cancelled)(await service.cancelOwnedBooking({reference:booking.reference,userId:customerId}));
    assert.equal((await post(`/admin/seats/${seat.id}/delete`,{confirm:'yes'})).status,409);
    assert.equal((await post(`/admin/seats/${seat.id}/edit`,{...seat,aircraft_id:String(seat.aircraft_id),seat_number:'99Z'})).status,409);
    assert.equal((await post(`/admin/seats/${seat.id}/edit`,{...seat,aircraft_id:String(seat.aircraft_id),seat_class:'first'})).status,409);
  }
});
test('reusable flight create/edit normalizes flight number and validates route and references',async t=>{
  const {db,create,post}=await setup(t);const airports=(await db.prepare('SELECT id FROM airports ORDER BY id LIMIT 3').all());const a=(await db.prepare('SELECT id FROM aircraft LIMIT 1').get()).id;
  const values={flight_no:' ns999 ',origin_airport_id:String(airports[0].id),destination_airport_id:String(airports[1].id),aircraft_id:String(a)};
  const id=await create('flights',values);assert.equal((await row(db,'flights',id)).flight_no,'NS 999');
  assert.equal((await post(`/admin/flights/${id}/edit`,{...values,flight_no:'ns 998',destination_airport_id:String(airports[2].id)})).status,303);
  assert.equal((await row(db,'flights',id)).flight_no,'NS 998');
  const same=await post('/admin/flights',{...values,destination_airport_id:values.origin_airport_id});assert.equal(same.status,400);assert.match(same.html,/must be different/);
  assert.equal((await post('/admin/flights',{...values,aircraft_id:'999999'})).status,400);
  assert.equal((await post('/admin/flights',{...values,flight_no:'NS998'})).status,409);
  assert.equal((await post(`/admin/flights/${id}/delete`,{confirm:'yes'})).status,303);
});
test('dependent reusable flight deletion and historical number/route/aircraft edits are blocked',async t=>{
  const {db,post,book,service,customerId}=await setup(t);const booking=(await book());const flight=(await db.prepare('SELECT f.* FROM flights f JOIN flight_instances fi ON fi.flight_id=f.id WHERE fi.id=(SELECT flight_instance_id FROM bookings WHERE id=?)').get(booking.id));
  assert.equal((await post(`/admin/flights/${flight.id}/delete`,{confirm:'yes'})).status,409);
  for(const cancelled of [false,true]){
    if(cancelled)(await service.cancelOwnedBooking({reference:booking.reference,userId:customerId}));
    const values=Object.fromEntries(Object.entries(flight).map(([key,value])=>[key,String(value)]));
    assert.equal((await post(`/admin/flights/${flight.id}/edit`,{...values,flight_no:'NS777'})).status,409);
    assert.equal((await post(`/admin/flights/${flight.id}/edit`,{...values,origin_airport_id:values.destination_airport_id,destination_airport_id:values.origin_airport_id})).status,409);
  }
});
test('dated departure create/edit stores exact integer cents and enforces valid date ordering',async t=>{
  const {db,create,post}=await setup(t);const flight=(await db.prepare('SELECT id FROM flights LIMIT 1').get()).id;
  const values={flight_id:String(flight),departure:'2035-01-01T10:00',arrival:'2035-01-01T12:00',price_cents:'12345'};
  const id=await create('departures',values);assert.equal((await row(db,'flight_instances',id)).price_cents,12345);
  assert.equal((await post(`/admin/departures/${id}/edit`,{...values,departure:'2035-01-02T10:00',arrival:'2035-01-02T12:00',price_cents:'23456'})).status,303);
  assert.equal((await row(db,'flight_instances',id)).price_cents,23456);
  for(const changes of [{arrival:'2034-01-01T10:00'},{arrival:values.departure},{departure:'2035-02-30T10:00'},{price_cents:'12.50'},{price_cents:'-1'},{price_cents:'9007199254740993'}]) assert.equal((await post('/admin/departures',{...values,...changes})).status,400);
  const response=await post('/admin/departures',{...values,arrival:'2034-01-01T10:00'});assert.match(response.html,/Arrival must be after departure/);
  assert.equal((await post(`/admin/departures/${id}/delete`,{confirm:'yes'})).status,303);
});
test('departure history prevents deletion/schedule changes but fare updates preserve booked total',async t=>{
  const {db,post,book,instance}=await setup(t);const booking=(await book());const before=(await row(db,'bookings',booking.id)).total_cents;const values=(await row(db,'flight_instances',instance));
  const fields=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,String(value)]));
  assert.equal((await post(`/admin/departures/${instance}/delete`,{confirm:'yes'})).status,409);
  assert.equal((await post(`/admin/departures/${instance}/edit`,{...fields,departure:'2035-01-01T10:00',arrival:'2035-01-01T12:00'})).status,409);
  assert.equal((await post(`/admin/departures/${instance}/edit`,{...fields,price_cents:'50000'})).status,303);
  assert.equal((await row(db,'flight_instances',instance)).price_cents,50000);assert.equal((await row(db,'bookings',booking.id)).total_cents,before);
  assert.equal((await db.prepare('SELECT amount_cents FROM payments WHERE booking_id=?').get(booking.id)).amount_cents,before);
});
test('bookings can be filtered by reference, customer/email, flight and status using literal SQL-safe values',async t=>{
  const {db,admin,book,service,customerId}=await setup(t);const one=(await book());const otherInstance=(await db.prepare('SELECT id FROM flight_instances WHERE id<>? ORDER BY id LIMIT 1').get((await row(db,'bookings',one.id)).flight_instance_id)).id;
  const two=(await book({guest:true,flight:otherInstance,name:'Guest',email:'guest@example.com'}));(await service.cancelOwnedBooking({reference:one.reference,userId:customerId}));
  for(const [query,include,exclude] of [[`reference=${one.reference}`,one.reference,two.reference],['customer=customer%40example.com',one.reference,two.reference],['customer=Guest',two.reference,one.reference],['flight=ns204',one.reference,two.reference],['status=cancelled',one.reference,two.reference],['status=confirmed',two.reference,one.reference]]) {
    const response=await admin.get('/admin/bookings?'+query);assert.equal(response.status,200);assert.ok(response.html.includes(`/admin/bookings/${include}`),query);assert.ok(!response.html.includes(`/admin/bookings/${exclude}`),query);
  }
  assert.match((await admin.get('/admin/bookings?reference=%27%20OR%201%3D1%20--')).html,/No matching bookings/);
  assert.equal((await admin.get('/admin/bookings?status=unknown')).status,400);
});
test('admin booking detail shows customer, passengers, seats, route, fare and actual payment status',async t=>{
  const {admin,book,db,customer}=await setup(t);const booking=(await book());const response=await admin.get(`/admin/bookings/${booking.reference}`);
  assert.equal(response.status,200);for(const text of ['customer@example.com','Fictional Traveler','Second Passenger','JFK → LAX','$578.00','simulated_paid','confirmed','1A','1B']) assert.ok(response.html.includes(text),text);
  const guest=(await book({guest:true}));assert.match((await admin.get(`/admin/bookings/${guest.reference}`)).html,/Guest contact/);
  assert.equal((await admin.get(`/account/bookings/${booking.reference}`)).status,404);
  assert.equal((await customer.get(`/account/bookings/${booking.reference}`)).status,200);
  assert.ok(!response.html.includes((await db.prepare('SELECT password_hash FROM users WHERE role=?').get('customer')).password_hash));
});
test('admin cancellation shares transactional rules, preserves history and releases seats',async t=>{
  const {db,admin,post,book,service,instance,customerId}=await setup(t);const booking=(await book());const before=(await service.getFlight(instance)).seats_left;
  const confirmation=await admin.get(`/admin/bookings/${booking.reference}/cancel`);assert.equal(confirmation.status,200);assert.deepEqual((await counts(db)),[1,2,2,2,1]);
  assert.equal((await post(`/admin/bookings/${booking.reference}/cancel`)).status,400);
  const response=await post(`/admin/bookings/${booking.reference}/cancel`,{confirm:'yes'});assert.equal(response.status,303);
  assert.deepEqual((await counts(db)),[1,2,2,0,1]);assert.equal((await service.getFlight(instance)).seats_left,before+2);
  const stored=(await row(db,'bookings',booking.id));assert.equal(stored.status,'cancelled');assert.ok(stored.cancelled_at);
  assert.equal((await db.prepare('SELECT payment_status FROM payments WHERE booking_id=?').get(booking.id)).payment_status,'simulated_refunded');
  const page=await admin.get(response.headers.location);assert.match(page.html,/administrator interface by admin@example.com/);assert.match(page.html,/historical seats/);assert.match(page.html,/1A/);assert.doesNotMatch(page.html,/Cancel Booking/);
  assert.equal((await post(`/admin/bookings/${booking.reference}/cancel`,{confirm:'yes'})).status,409);
  await assert.rejects(async ()=>(await service.cancelAdminBooking({reference:booking.reference,userId:customerId})),/Administrator access/);
});
test('admin can cancel a guest booking; departed bookings and cancellation rollback remain protected',async t=>{
  const {db,post,book,instance}=await setup(t);const guest=(await book({guest:true}));assert.equal((await post(`/admin/bookings/${guest.reference}/cancel`,{confirm:'yes'})).status,303);
  const booking=(await book());(await db.exec("CREATE TRIGGER test_admin_refund_failure BEFORE UPDATE ON payments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced refund failure'"));
  assert.equal((await post(`/admin/bookings/${booking.reference}/cancel`,{confirm:'yes'})).status,500);
  assert.equal((await row(db,'bookings',booking.id)).status,'confirmed');assert.equal((await db.prepare('SELECT count(*) count FROM seat_allocations WHERE booking_id=?').get(booking.id)).count,2);
  (await db.exec('DROP TRIGGER test_admin_refund_failure'));(await db.prepare('UPDATE flight_instances SET departure=?,arrival=? WHERE id=?').run('2020-01-01T10:00','2020-01-01T12:00',instance));
  assert.equal((await post(`/admin/bookings/${booking.reference}/cancel`,{confirm:'yes'})).status,409);
});
test('all admin POST actions reject missing CSRF tokens without mutation',async t=>{
  const {admin,db,book}=await setup(t);const booking=(await book());const before=(await counts(db));
  for(const key of Object.keys(entities)) for(const url of [`/admin/${key}`,`/admin/${key}/1/edit`,`/admin/${key}/1/delete`]) assert.equal((await admin.post(url,{confirm:'yes'})).status,403,url);
  assert.equal((await admin.post(`/admin/bookings/${booking.reference}/cancel`,{confirm:'yes'})).status,403);
  assert.deepEqual((await counts(db)),before);
});
