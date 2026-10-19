const { getTemplate, templateSeats } = require('./aircraft-templates');
const { recordAudit } = require('./audit');
const { AdminError } = require('./admin-service');
function createAircraftImporter(db) {
  return async ({templateId, registration, actorId}) => db.transaction(async()=>{
    const template=getTemplate(templateId);
    if(!template) throw new AdminError('Aircraft configuration not found.',404);
    if(typeof registration!=='string' || !/^[A-Z0-9-]{3,40}$/.test(registration.trim().toUpperCase())) throw new AdminError('Enter a unique demo registration using 3–40 letters, digits or hyphens.');
    if((await db.prepare('SELECT role FROM users WHERE id=? FOR UPDATE').get(actorId))?.role!=='admin') throw new AdminError('Administrator access is required.',403);
    let aircraftId;
    try {
      aircraftId=Number((await db.prepare('INSERT INTO aircraft(model,registration_number,seat_capacity) VALUES (?,?,?)').run(template.model,registration.trim().toUpperCase(),template.capacity)).lastInsertRowid);
    } catch(error) {
      if(error.code==='ER_DUP_ENTRY') throw new AdminError('That registration already exists. Use another registration.',409);
      throw error;
    }
    for(const seat of templateSeats(template)) await db.prepare('INSERT INTO seats(aircraft_id,seat_number,seat_class) VALUES (?,?,?)').run(aircraftId,seat.seat_number,seat.seat_class);
    await db.prepare('INSERT INTO aircraft_cabins(aircraft_id,template_id,layout_json) VALUES (?,?,?)').run(aircraftId,template.id,JSON.stringify(template));
    await recordAudit(db,actorId,'import','aircraft',aircraftId);
    return aircraftId;
  }).immediate();
}
module.exports={createAircraftImporter};
