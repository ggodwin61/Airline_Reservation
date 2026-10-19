class AdminError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const field = (name, label, type = 'text', extra = {}) => ({ name, label, type, ...extra });
const entities = {
  airports: { table:'airports', title:'Airports', singular:'airport', fields:[
    field('code','Airport code'), field('name','Airport name'), field('city','City'), field('state','State / region','text',{ optional:true }), field('country','Country')
  ], columns:[['code','Code'],['name','Name'],['city','City'],['state','State'],['country','Country']] },
  aircraft: { table:'aircraft', title:'Aircraft', singular:'aircraft', fields:[
    field('model','Model'), field('registration_number','Registration number'), field('seat_capacity','Seat capacity','number')
  ], columns:[['model','Model'],['registration_number','Registration'],['seat_capacity','Capacity']] },
  seats: { table:'seats', title:'Seats', singular:'seat', fields:[
    field('aircraft_id','Aircraft','select'), field('seat_number','Seat number'), field('seat_class','Seat class','select')
  ], columns:[['registration_number','Aircraft'],['seat_number','Seat'],['seat_class','Class']] },
  flights: { table:'flights', title:'Reusable flights', singular:'flight', fields:[
    field('flight_no','Flight number'), field('origin_airport_id','Origin airport','select'), field('destination_airport_id','Destination airport','select'), field('aircraft_id','Aircraft','select')
  ], columns:[['flight_no','Flight'],['origin','Origin'],['destination','Destination'],['registration_number','Aircraft']] },
  departures: { table:'flight_instances', title:'Dated departures & fares', singular:'departure', fields:[
    field('flight_id','Reusable flight','select'), field('departure','Departure (UTC)','datetime-local'), field('arrival','Arrival (UTC)','datetime-local'), field('price_cents','Fare per passenger (integer cents)','number',{min:0})
  ], columns:[['flight_no','Flight'],['origin','Origin'],['destination','Destination'],['departure','Departure (UTC)'],['arrival','Arrival (UTC)'],['price_cents','Fare']] }
};
const normalizeFlight = value => value.trim().toUpperCase().replace(/\s+/g,' ').replace(/^([A-Z]{2,3})\s*(\d+)$/, '$1 $2');
function text(input, name, label, { optional=false, max=120 } = {}) {
  const value=input[name];
  if (optional && (value === undefined || (typeof value === 'string' && !value.trim()))) return null;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new AdminError(`Enter a valid ${label.toLowerCase()} (up to ${max} characters).`);
  return value.trim();
}
function integer(value, label, minimum=1) {
  if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value)<minimum) throw new AdminError(`Enter a valid ${label.toLowerCase()} as an integer${minimum===0?' of zero or more':' greater than zero'}.`);
  return Number(value);
}
function dateTime(value, label) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new AdminError(`Enter a valid ${label.toLowerCase()} in UTC.`);
  const date=new Date(value+':00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,16)!==value) throw new AdminError(`Enter a valid ${label.toLowerCase()} in UTC.`);
  return value;
}
function createAdminService(db) {
  const bookingSelect=`SELECT b.*, f.flight_no, fi.departure, fi.arrival, origin.code AS origin, destination.code AS destination,
    u.first_name AS customer_first_name, u.last_name AS customer_last_name, u.email AS customer_email
    FROM bookings b JOIN flight_instances fi ON fi.id=b.flight_instance_id JOIN flights f ON f.id=fi.flight_id
    JOIN airports origin ON origin.id=f.origin_airport_id JOIN airports destination ON destination.id=f.destination_airport_id
    LEFT JOIN users u ON u.id=b.user_id`;
  function definition(key) {
    const value=entities[key];if(!value) throw new AdminError('Section not found.',404);return value;
  }
  async function get(key,id) {
    const config=definition(key);
    const row=(await db.prepare(`SELECT * FROM ${config.table} WHERE id=?`).get(id));
    if(!row) throw new AdminError('Record not found.',404);return row;
  }
  async function hasBookingForFlight(id) {
    return Boolean((await db.prepare('SELECT b.id FROM bookings b JOIN flight_instances fi ON fi.id=b.flight_instance_id WHERE fi.flight_id=? LIMIT 1').get(id)));
  }
  async function validate(key,input) {
    const config=definition(key);const values={};
    for(const f of config.fields) {
      if(f.type==='number'||(f.type==='select'&&f.name!=='seat_class')) values[f.name]=integer(input[f.name],f.label,f.min??1);
      else if(f.type==='datetime-local') values[f.name]=dateTime(input[f.name],f.label);
      else values[f.name]=text(input,f.name,f.label,{optional:f.optional,max:f.name==='code'?8:120});
    }
    if(key==='airports') {
      values.code=values.code.toUpperCase();
      if(!/^[A-Z0-9]{3,8}$/.test(values.code)) throw new AdminError('Airport code must contain 3–8 letters or digits.');
    }
    if(key==='aircraft') values.registration_number=values.registration_number.toUpperCase();
    if(key==='seats') {
      values.seat_number=values.seat_number.toUpperCase();
      if(!/^[A-Z0-9-]{1,12}$/.test(values.seat_number)) throw new AdminError('Seat number must contain 1–12 letters, digits or hyphens.');
      if(!['economy','business','first'].includes(values.seat_class)) throw new AdminError('Choose economy, business or first seat class.');
    }
    if(key==='flights') {
      values.flight_no=normalizeFlight(values.flight_no);
      if(!/^[A-Z0-9][A-Z0-9 -]{0,19}$/.test(values.flight_no)) throw new AdminError('Enter a flight number using up to 20 letters, digits, spaces or hyphens.');
      if(values.origin_airport_id===values.destination_airport_id) throw new AdminError('Origin and destination must be different.');
    }
    if(key==='departures'&&values.arrival<=values.departure) throw new AdminError('Arrival must be after departure.');
    const references={aircraft_id:'aircraft',origin_airport_id:'airports',destination_airport_id:'airports',flight_id:'flights'};
    for(const [column,table] of Object.entries(references)) if(values[column]!==undefined&&!(await db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(values[column]))) throw new AdminError('Choose an existing airport, aircraft or flight.');
    return values;
  }
  function translate(error,key) {
    if(error instanceof AdminError) return error;
    if(error.code==='ER_DUP_ENTRY') return new AdminError({airports:'Airport code already exists.',aircraft:'Aircraft registration already exists.',seats:'Seat number already exists for this aircraft.',flights:'Flight number already exists.',departures:'This flight already has a departure at that time.'}[key],409);
    if(['ER_ROW_IS_REFERENCED_2','ER_NO_REFERENCED_ROW_2'].includes(error.code)) return new AdminError('This record is referenced by other records and cannot be deleted or changed.',409);
    if(['ER_SIGNAL_EXCEPTION','ER_CHECK_CONSTRAINT_VIOLATED'].includes(error.code)) return new AdminError('This change would violate aircraft capacity or booking-history safeguards.',409);
    throw error;
  }
  async function safeWrite(key,operation) {
    try{return (await db.transaction(operation).immediate());}catch(error){throw translate(error,key);}
  }
  return {
    get,
    async options() {
      return {
        airports:(await db.prepare('SELECT id,code,name FROM airports ORDER BY code').all()),
        aircraft:(await db.prepare('SELECT id,model,registration_number FROM aircraft ORDER BY registration_number').all()),
        flights:(await db.prepare('SELECT id,flight_no FROM flights ORDER BY flight_no').all()),
        seat_class:['economy','business','first'].map(value=>({id:value,label:value}))
      };
    },
    async list(key,aircraftId=null) {
      definition(key);
      if(key==='seats') return (await db.prepare(`SELECT s.*,a.registration_number FROM seats s JOIN aircraft a ON a.id=s.aircraft_id
        WHERE (? IS NULL OR s.aircraft_id=?) ORDER BY a.registration_number,s.id`).all(aircraftId,aircraftId));
      if(key==='flights'||key==='departures') {
        const select=key==='flights'?'f.*':'fi.*';
        const from=key==='flights'?'flights f':'flight_instances fi JOIN flights f ON f.id=fi.flight_id';
        return (await db.prepare(`SELECT ${select},f.flight_no,o.code AS origin,d.code AS destination,a.registration_number
          FROM ${from} JOIN airports o ON o.id=f.origin_airport_id JOIN airports d ON d.id=f.destination_airport_id
          JOIN aircraft a ON a.id=f.aircraft_id ORDER BY ${key==='departures'?'fi.departure DESC':'f.flight_no'}`).all());
      }
      return (await db.prepare(`SELECT * FROM ${entities[key].table} ORDER BY id DESC`).all());
    },
    async save(key,input,id=null) {
      return (await safeWrite(key,async ()=>{
        const config=definition(key);const values=(await validate(key,input));const previous=id===null?null:(await get(key,id));
        if(key==='seats' && await db.prepare('SELECT aircraft_id FROM aircraft_cabins WHERE aircraft_id=?').get(values.aircraft_id)) throw new AdminError('Seats in an imported configuration are fixed. Import a new aircraft to use a different layout.',409);
        if(key==='aircraft' && previous) {
          const profile=await db.prepare('SELECT layout_json FROM aircraft_cabins WHERE aircraft_id=?').get(id);
          if(profile) {
            const layout=JSON.parse(profile.layout_json);
            if(values.model!==layout.model || values.seat_capacity!==layout.capacity) throw new AdminError('The model and capacity are fixed by the imported configuration. Import another aircraft for a different layout.',409);
          }
        }
        if(previous) {
          if(key==='airports'&&values.code!==previous.code&&(await db.prepare(`SELECT b.id FROM bookings b JOIN flight_instances fi ON fi.id=b.flight_instance_id
            JOIN flights f ON f.id=fi.flight_id WHERE f.origin_airport_id=? OR f.destination_airport_id=? LIMIT 1`).get(id,id))) throw new AdminError('Airport code cannot change when booking history uses it.',409);
          if(key==='flights'&&(await hasBookingForFlight(id))&&['flight_no','origin_airport_id','destination_airport_id','aircraft_id'].some(column=>values[column]!==previous[column])) throw new AdminError('A flight with booking history cannot change number, route or aircraft.',409);
          if(key==='departures'&&(await db.prepare('SELECT id FROM bookings WHERE flight_instance_id=? LIMIT 1').get(id))&&['flight_id','departure','arrival'].some(column=>values[column]!==previous[column])) throw new AdminError('A departure with booking history cannot change flight or schedule. You may update its fare.',409);
          if(key==='seats'&&values.aircraft_id!==previous.aircraft_id) throw new AdminError('Seats cannot move between aircraft.',409);
        }
        const columns=config.fields.map(f=>f.name);
        if(previous) {
          (await db.prepare(`UPDATE ${config.table} SET ${columns.map(column=>`${column}=?`).join(',')} WHERE id=?`).run(...columns.map(column=>values[column]),id));
          return id;
        }
        return Number((await db.prepare(`INSERT INTO ${config.table}(${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(column=>values[column]))).lastInsertRowid);
      }));
    },
    async remove(key,id) {
      return (await safeWrite(key,async ()=>{const row=await get(key,id);
        if(key==='seats' && await db.prepare('SELECT aircraft_id FROM aircraft_cabins WHERE aircraft_id=?').get(row.aircraft_id)) throw new AdminError('Seats in an imported configuration cannot be deleted individually.',409);
        (await db.prepare(`DELETE FROM ${definition(key).table} WHERE id=?`).run(id));}));
    },
    async bookings(filters={}) {
      const reference=typeof filters.reference==='string'?filters.reference.trim().toUpperCase():'';
      const customer=typeof filters.customer==='string'?filters.customer.trim():'';
      const flight=typeof filters.flight==='string'?normalizeFlight(filters.flight):'';
      const status=typeof filters.status==='string'?filters.status:'';
      if(status&&!['confirmed','cancelled'].includes(status)) throw new AdminError('Choose a valid booking status.');
      return (await db.prepare(`${bookingSelect} WHERE (?='' OR instr(upper(b.reference),?)>0)
        AND (?='' OR instr(lower(b.email),lower(?))>0 OR instr(lower(CONCAT(b.first_name,' ',b.last_name)),lower(?))>0
          OR instr(lower(COALESCE(u.email,'')),lower(?))>0 OR instr(lower(COALESCE(CONCAT(u.first_name,' ',u.last_name),'')),lower(?))>0)
        AND (?='' OR instr(upper(f.flight_no),?)>0) AND (?='' OR b.status=?) ORDER BY b.created_at DESC,b.id DESC`)
        .all(reference,reference,customer,customer,customer,customer,customer,flight,flight,status,status));
    },
    async booking(reference) {
      const row=(await db.prepare(`${bookingSelect} WHERE b.reference=?`).get(reference));
      if(!row) throw new AdminError('Booking not found.',404);return row;
    },
    async dashboard() {
      const counts={};
      for(const table of ['users','airports','aircraft','seats','flights','flight_instances']) counts[table]=(await db.prepare(`SELECT count(*) count FROM ${table}`).get()).count;
      for(const status of ['confirmed','cancelled']) counts[status]=(await db.prepare('SELECT count(*) count FROM bookings WHERE status=?').get(status)).count;
      return {counts,recent:(await db.prepare(`${bookingSelect} ORDER BY b.created_at DESC,b.id DESC LIMIT 10`).all()),
        upcoming:(await db.prepare(`SELECT fi.*,f.flight_no,o.code AS origin,d.code AS destination FROM flight_instances fi
          JOIN flights f ON f.id=fi.flight_id JOIN airports o ON o.id=f.origin_airport_id JOIN airports d ON d.id=f.destination_airport_id
          WHERE fi.departure>? ORDER BY fi.departure LIMIT 10`).all(new Date().toISOString().slice(0,16)))};
    }
  };
}
module.exports={createAdminService,entities,AdminError};
