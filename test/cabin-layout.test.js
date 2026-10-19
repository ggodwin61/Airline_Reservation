const test=require('node:test');
const assert=require('node:assert/strict');
const ejs=require('ejs');
const path=require('node:path');
const {cabinLayout}=require('../cabin-layout');
function seat(label,id=label){return {id,seat_number:label,seat_class:'economy',occupied:0};}
test('cabin sorts row numbers naturally, keeps aisle positions and preserves absent seats',()=>{
  const seats=['10D','2B','2A','10A','2C','2D'].map(label=>seat(label));
  const cabin=cabinLayout(seats);
  assert.equal(cabin.description,'2–2');assert.deepEqual(cabin.letters,['A','B','C','D']);
  assert.deepEqual(cabin.rows.map(row=>row.number),[2,10]);
  assert.deepEqual(cabin.rows[1].seats.map(seat=>seat?.seat_number||null),['10A',null,null,'10D']);
  assert.equal(cabin.rows[0].seats[0],seats[2]);
});
test('six-across cabins use a center aisle and unsupported labels use the inventory fallback',()=>{
  assert.equal(cabinLayout('ABCDEF'.split('').map(letter=>seat('1'+letter))).description,'3–3');
  assert.equal(cabinLayout([seat('1A'),seat('1B')]).description,'1–1');
  assert.equal(cabinLayout([seat('EXIT1'),seat('1A')]),null);
  assert.equal(cabinLayout([seat('1A'),seat('1A')]),null);
  assert.equal(cabinLayout([]),null);
});
test('cabin template renders each inventory seat once with accessible occupied state',async()=>{
  const seats=['1A','1B','1C','1D','2A'].map((label,n)=>seat(label,n+1));seats[1].occupied=1;
  const html=await ejs.renderFile(path.resolve('views/partials/cabin-map.ejs'),{cabin:cabinLayout(seats),seats});
  assert.equal((html.match(/data-seat-id=/g)||[]).length,seats.length);
  assert.match(html,/role="group" aria-label="Cabin, Row 2"/);
  assert.match(html,/data-seat-id="2"[^>]+data-occupied="true"[^>]+disabled/);
  assert.match(html,/Simulated cabin/);assert.match(html,/cabin-empty/);
});
