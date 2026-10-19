const { templateSeats } = require('./aircraft-templates');
const fareTypes = {
  economy: { label:'Economy', basisPoints:10000 },
  premium_economy: { label:'Premium economy', basisPoints:15000 },
  business: { label:'Business', basisPoints:30000 },
  first: { label:'First class', basisPoints:50000 }
};
function priceSeats(baseCents, seats, profile=null) {
  if (!Number.isInteger(baseCents) || baseCents<0) throw new Error('Invalid base fare.');
  const configured = new Map(profile ? templateSeats(profile).map(seat=>[seat.seat_number,seat]) : []);
  return seats.map(seat=>{
    const known=configured.get(seat.seat_number);
    const type=known && known.seat_class===seat.seat_class ? known.fare_type : seat.seat_class;
    const fare=fareTypes[type];
    if(!fare) throw new Error('Invalid seat fare category.');
    const fare_cents=Math.round(baseCents*fare.basisPoints/10000);
    if(!Number.isSafeInteger(fare_cents) || fare_cents>2147483647) throw new Error('Fare exceeds the supported amount.');
    return {...seat,fare_type:type,cabin_name:known?.cabin_name || fare.label,fare_cents};
  });
}
module.exports={fareTypes,priceSeats};
function fareFingerprint(flightId, seats) {
  const crypto=require('node:crypto');
  const amounts=seats.map(seat=>[seat.id,seat.fare_type,seat.fare_cents]).sort((a,b)=>a[0]-b[0]);
  return crypto.createHash('sha256').update(JSON.stringify([Number(flightId),amounts])).digest('hex');
}
module.exports.fareFingerprint=fareFingerprint;
