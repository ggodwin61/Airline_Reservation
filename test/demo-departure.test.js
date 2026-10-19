const test=require('node:test');const assert=require('node:assert/strict');
const {demoTimes}=require('../demo-departure');
test('demo departures use tomorrow in UTC with correct month and year rollover',()=>{
  assert.deepEqual(demoTimes(new Date('2026-12-31T23:59:59Z')),{departure:'2027-01-01T10:00',arrival:'2027-01-01T16:00'});
  assert.deepEqual(demoTimes(new Date('2026-02-28T01:00:00Z')),{departure:'2026-03-01T10:00',arrival:'2026-03-01T16:00'});
});
