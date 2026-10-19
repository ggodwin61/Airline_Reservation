const test=require('node:test');
const assert=require('node:assert/strict');
const ejs=require('ejs');const path=require('node:path');
const {templates,getTemplate,templateSeats,validateTemplate}=require('../aircraft-templates');
const {cabinLayout}=require('../cabin-layout');
const {priceSeats,fareFingerprint}=require('../fare-pricing');
const {issueBookingToken,issueFareQuote,readFareQuote,bookingRequestKey}=require('../booking-request');
function inventory(profile){return templateSeats(profile).map((seat,n)=>({...seat,id:n+1,occupied:0}));}
test('published aircraft templates match class counts and never duplicate seats',()=>{
  const expected=[[12,94,263],[40,14,192]];
  templates.forEach((template,n)=>{
    assert.deepEqual(template.sections.map(section=>section.rows.reduce((sum,row)=>sum+row.blocks.flat().filter(Boolean).length,0)),expected[n]);
    const seats=templateSeats(template);assert.equal(seats.length,template.capacity);assert.equal(new Set(seats.map(seat=>seat.seat_number)).size,template.capacity);
  });
  const jal=new Set(templateSeats(getTemplate('jal-a350-900-x11')).map(seat=>seat.seat_number));
  assert.ok(jal.has('12D'));assert.ok(!jal.has('12A'));assert.ok(jal.has('60A'));assert.ok(!jal.has('60B'));assert.ok(!jal.has('60K'));assert.ok(jal.has('61G'));
  const ana=new Set(templateSeats(getTemplate('ana-787-9-246')).map(seat=>seat.seat_number));
  assert.ok(!ana.has('1D'));assert.ok(ana.has('2E'));assert.ok(!ana.has('28D'));assert.ok(ana.has('42F'));assert.ok(!ana.has('42A'));
});
test('imported cabin rendering preserves both aisles, gaps and each database seat ID',async()=>{
  for(const template of templates){
    const seats=inventory(template);seats[5].occupied=1;
    const cabin=cabinLayout(seats,template);
    assert.ok(cabin.configured);assert.equal(cabin.sections.length,3);
    assert.deepEqual(cabin.sections.map(s=>s.widths),template.sections.map(s=>s.widths));
    const html=await ejs.renderFile(path.resolve('views/partials/cabin-map.ejs'),{cabin,seats});
    assert.equal((html.match(/data-seat-id=/g)||[]).length,template.capacity);
    assert.match(html,/Published seat arrangement/);assert.match(html,/data-seat-id="6"[^>]+data-occupied="true"/);
    assert.equal(cabinLayout(seats.slice(1),template),null);
  }
});
test('template validation rejects mismatched capacity and duplicate seat labels',()=>{
  const invalid=structuredClone(templates[0]);invalid.capacity++;
  assert.throws(()=>validateTemplate(invalid),/capacity/);
  invalid.capacity--;invalid.sections[0].rows[1].number=1;
  assert.throws(()=>validateTemplate(invalid),/Duplicate/);
});
test('cabin pricing uses integer cents for economy, premium economy, business and first',()=>{
  const ana=getTemplate('ana-787-9-246');const priced=priceSeats(28901,inventory(ana),ana);
  const find=label=>priced.find(seat=>seat.seat_number===label);
  assert.equal(find('20A').fare_cents,28901);assert.equal(find('15A').fare_cents,43352);assert.equal(find('1A').fare_cents,86703);
  assert.equal(find('15A').fare_type,'premium_economy');assert.equal(find('15A').cabin_name,'Premium economy');
  const jal=getTemplate('jal-a350-900-x11');assert.equal(priceSeats(28900,inventory(jal),jal)[0].fare_cents,144500);
  assert.throws(()=>priceSeats(2147483647,[{id:1,seat_number:'1A',seat_class:'first'}]),/exceeds/);
});
test('fare quotes bind prices to a session, ignore occupancy and reject token substitution',()=>{
  const seats=priceSeats(10000,[{id:1,seat_number:'1A',seat_class:'economy'}]);
  const fingerprint=fareFingerprint(1,seats);const quote=issueFareQuote(fingerprint,'one');
  assert.equal(readFareQuote(quote,'one'),fingerprint);assert.equal(readFareQuote(quote,'other'),null);
  assert.equal(readFareQuote(issueBookingToken('one'),'one'),null);assert.equal(bookingRequestKey(quote,'one'),null);
  assert.equal(fareFingerprint(1,seats.map(seat=>({...seat,occupied:1}))),fingerprint);
  assert.notEqual(fareFingerprint(1,priceSeats(20000,seats)),fingerprint);
  assert.notEqual(fareFingerprint(2,seats),fingerprint);
});
