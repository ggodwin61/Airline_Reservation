const { AdminError, createAdminService } = require('./admin-service');
const { recordAudit } = require('./audit');
function demoTimes(now = new Date()) {
  const departure = new Date(now);
  departure.setUTCDate(departure.getUTCDate()+1);
  departure.setUTCHours(10,0,0,0);
  return {departure:departure.toISOString().slice(0,16),arrival:new Date(departure.getTime()+6*60*60*1000).toISOString().slice(0,16)};
}
function createDemoDepartureService(db) {
  const admin=createAdminService(db);
  return async ({aircraftId,actorId})=>db.transaction(async()=>{
    if((await db.prepare('SELECT role FROM users WHERE id=? FOR UPDATE').get(actorId))?.role!=='admin') throw new AdminError('Administrator access is required.',403);
    const aircraft=await db.prepare('SELECT id FROM aircraft WHERE id=? FOR UPDATE').get(aircraftId);
    const configured=await db.prepare('SELECT aircraft_id FROM aircraft_cabins WHERE aircraft_id=?').get(aircraftId);
    if(!aircraft || !configured) throw new AdminError('Import an aircraft configuration first.',400);
    const flightNo=`NS DEMO ${aircraftId}`;
    let flight=await db.prepare('SELECT * FROM flights WHERE flight_no=?').get(flightNo);
    if(flight && flight.aircraft_id!==aircraftId) throw new AdminError('This demo flight number is already assigned to another aircraft.',409);
    if(flight) {
      const existing=await db.prepare('SELECT id FROM flight_instances WHERE flight_id=? AND departure>? ORDER BY departure LIMIT 1').get(flight.id,new Date().toISOString().slice(0,16));
      if(existing) return existing.id;
    }
    if(!flight) {
      const airports=await db.prepare("SELECT id,code FROM airports ORDER BY CASE code WHEN 'JFK' THEN 0 WHEN 'LAX' THEN 1 ELSE 2 END, code LIMIT 2").all();
      if(airports.length<2) throw new AdminError('Add at least two airports before creating a demo flight.');
      const flightId=await admin.save('flights',{flight_no:flightNo,origin_airport_id:String(airports[0].id),destination_airport_id:String(airports[1].id),aircraft_id:String(aircraftId)});
      flight={id:flightId};
      await recordAudit(db,actorId,'create','flights',flightId);
    }
    const instanceId=await admin.save('departures',{flight_id:String(flight.id),...demoTimes(),price_cents:'28900'});
    await recordAudit(db,actorId,'create','departures',instanceId);
    return instanceId;
  }).immediate();
}
module.exports={createDemoDepartureService,demoTimes};
