const express = require('express');
const { recordAudit } = require('./audit');
const { templates, getTemplate, templateSeats } = require('./aircraft-templates');
const { createAircraftImporter } = require('./aircraft-import');
const { createDemoDepartureService } = require('./demo-departure');
const { cabinLayout } = require('./cabin-layout');
const { createAdminService, entities, AdminError } = require('./admin-service');
const { CancellationError, canCancel } = require('./booking-input');

function createAdminRouter({ db, reservations, helpers }) {
  const router=express.Router();const service=createAdminService(db);
  router.use((req,res,next)=>{Object.assign(res.locals,helpers);next();});
  const idFrom=value=>{
    if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))) throw new AdminError('Record not found.',404);
    return Number(value);
  };
  async function renderForm(res,key,values,id=null,error=null) {
    const entity=entities[key];
    res.render('admin/form',{key,entity,values,id,error,options:(await service.options()),action:id===null?`/admin/${key}`:`/admin/${key}/${id}/edit`});
  }
  const importAircraft=createAircraftImporter(db);
  const createDemoDeparture=createDemoDepartureService(db);
  router.post('/aircraft/:id/demo-departure',async(req,res)=>{
    const instance=await createDemoDeparture({aircraftId:idFrom(req.params.id),actorId:req.user.id});
    res.redirect(303,`/flights/${instance}`);
  });
  router.get('/aircraft-templates', (req,res)=>res.render('admin/aircraft-templates',{templates}));
  async function showTemplate(req,res,error=null) {
    const template=getTemplate(req.params.templateId);
    if(!template) throw new AdminError('Aircraft configuration not found.',404);
    const seats=templateSeats(template).map((seat,n)=>({...seat,id:n+1,occupied:0}));
    res.render('admin/aircraft-template',{template,seats,cabin:cabinLayout(seats,template),error,
      registration:typeof req.body.registration==='string'?req.body.registration:''});
  }
  router.get('/aircraft-templates/:templateId', (req,res)=>showTemplate(req,res));
  router.post('/aircraft-templates/:templateId', async (req,res)=>{
    try {
      const id=await importAircraft({templateId:req.params.templateId,registration:req.body.registration,actorId:req.user.id});
      res.redirect(303,`/admin/aircraft/${id}`);
    } catch(error) {
      if(!(error instanceof AdminError)) throw error;
      res.status(error.status);await showTemplate(req,res,error.message);
    }
  });
  router.get('/audit', async (req,res) => {
    const before = /^[1-9]\d*$/.test(String(req.query.before || '')) ? String(req.query.before) : '9223372036854775807';
    const rows = await db.prepare(`SELECT a.*, u.email AS actor_email FROM admin_audit a JOIN users u ON u.id=a.actor_id WHERE a.id < ? ORDER BY a.id DESC LIMIT 50`).all(before);
    res.render('admin/audit', { rows });
  });
  router.get('/',async (req,res)=>res.render('admin',{...(await service.dashboard())}));
  router.get('/bookings',async (req,res)=>{
    const filters=Object.fromEntries(['reference','customer','flight','status'].map(key=>[key,typeof req.query[key]==='string'?req.query[key]:'']));
    try{res.render('admin/bookings',{bookings:(await service.bookings(filters)),filters,error:null});}
    catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status).render('admin/bookings',{bookings:[],filters,error:error.message});}
  });
  async function detail(res,reference,{error=null,notice=null}={}) {
    const booking=(await service.booking(reference));
    res.render('admin/booking-detail',{booking,passengers:(await reservations.getPassengerDetails(booking.id)),payments:(await reservations.getPaymentDetails(booking.id)),eligible:canCancel(booking),error,notice});
  }
  router.get('/bookings/:reference',async (req,res)=>{
    const reference=String(req.params.reference).toUpperCase();
    const notice=req.session.adminCancellation?.reference===reference?req.session.adminCancellation.message:null;
    if(notice) delete req.session.adminCancellation;
    (await detail(res,reference,{notice}));
  });
  router.get('/bookings/:reference/cancel',async (req,res)=>{
    const booking=(await service.booking(String(req.params.reference).toUpperCase()));
    if(!canCancel(booking)) return res.status(409).render('admin/message',{title:'Cancellation unavailable',message:booking.status==='cancelled'?'This booking has already been cancelled.':'Bookings cannot be cancelled after departure.',back:`/admin/bookings/${booking.reference}`});
    res.render('admin/confirm',{title:'Cancel booking',message:`Cancel all ${booking.passengers} passengers on ${booking.reference}? Seats will be released and booking history will be retained. Payments are simulated.`,action:`/admin/bookings/${booking.reference}/cancel`,back:`/admin/bookings/${booking.reference}`,button:'Cancel Booking',error:null});
  });
  router.post('/bookings/:reference/cancel',async (req,res,next)=>{
    const reference=String(req.params.reference).toUpperCase();(await service.booking(reference));
    if(req.body.confirm!=='yes') return res.status(400).render('admin/message',{title:'Confirmation required',message:'Confirm the booking cancellation before submitting.',back:`/admin/bookings/${reference}/cancel`});
    try{
      (await reservations.cancelAdminBooking({reference,userId:req.user.id}));
      req.session.adminCancellation={reference,message:`Booking cancelled through the administrator interface by ${req.user.email}.`};
      res.redirect(303,`/admin/bookings/${reference}`);
    }catch(error){
      if(!(error instanceof CancellationError)) return next(error);
      res.status(409);(await detail(res,reference,{error:error.message}));
    }
  });
  for(const [key,entity] of Object.entries(entities)) {
    router.get(`/${key}`,async (req,res)=>{
      const aircraftId=key==='seats'&&req.query.aircraft_id?idFrom(req.query.aircraft_id):null;
      res.render('admin/list',{key,entity,rows:(await service.list(key,aircraftId)),aircraftId,options:(await service.options())});
    });
    router.get(`/${key}/new`,async (req,res)=>(await renderForm(res,key,key==='seats'?{aircraft_id:req.query.aircraft_id||'',seat_class:'economy'}:{})));
    router.post(`/${key}`,async (req,res)=>{
      try{const id=await db.transaction(async () => {
        const saved=await service.save(key,req.body);
        await recordAudit(db,req.user.id,'create',key,saved);return saved;
      }).immediate();res.redirect(303,`/admin/${key}/${id}`);}
      catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status);(await renderForm(res,key,req.body,null,error.message));}
    });
    router.get(`/${key}/:id`,async (req,res)=>{
      const id=idFrom(req.params.id);const row=(await service.get(key,id));
      const configured=key==='aircraft'?await db.prepare('SELECT layout_json FROM aircraft_cabins WHERE aircraft_id=?').get(id):null;
      res.render('admin/record',{key,entity,row,profile:configured?JSON.parse(configured.layout_json):null,options:(await service.options()),seats:key==='aircraft'?(await service.list('seats',id)):[]});
    });
    router.get(`/${key}/:id/edit`,async (req,res)=>{const id=idFrom(req.params.id);(await renderForm(res,key,(await service.get(key,id)),id));});
    router.post(`/${key}/:id/edit`,async (req,res)=>{
      const id=idFrom(req.params.id);(await service.get(key,id));
      try{await db.transaction(async () => {
        await service.save(key,req.body,id);
        await recordAudit(db,req.user.id,'edit',key,id);
      }).immediate();res.redirect(303,`/admin/${key}/${id}`);}
      catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status);(await renderForm(res,key,req.body,id,error.message));}
    });
    router.get(`/${key}/:id/delete`,async (req,res)=>{
      const id=idFrom(req.params.id);(await service.get(key,id));
      res.render('admin/confirm',{title:`Delete ${entity.singular}`,message:'This permanently deletes the record. Records used by flights, departures, seats or booking history cannot be deleted.',action:`/admin/${key}/${id}/delete`,back:`/admin/${key}/${id}`,button:'Delete record',error:null});
    });
    router.post(`/${key}/:id/delete`,async (req,res)=>{
      const id=idFrom(req.params.id);(await service.get(key,id));
      const values={title:`Delete ${entity.singular}`,message:'This permanently deletes the record. Dependent records and booking history are protected.',action:`/admin/${key}/${id}/delete`,back:`/admin/${key}/${id}`,button:'Delete record'};
      if(req.body.confirm!=='yes') return res.status(400).render('admin/confirm',{...values,error:'Confirm deletion before submitting.'});
      try{await db.transaction(async () => {
        await service.remove(key,id);
        await recordAudit(db,req.user.id,'delete',key,id);
      }).immediate();res.redirect(303,`/admin/${key}`);}
      catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status).render('admin/confirm',{...values,error:error.message});}
    });
  }
  router.use((error,req,res,next)=>{
    if(!(error instanceof AdminError)) return next(error);
    res.status(error.status).render('admin/message',{title:'Unable to complete action',message:error.message,back:'/admin'});
  });
  return router;
}
module.exports={createAdminRouter};
