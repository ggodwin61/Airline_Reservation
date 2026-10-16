const express = require('express');
const { createAdminService, entities, AdminError } = require('./admin-service');
const { CancellationError, canCancel } = require('./booking-input');

function createAdminRouter({ db, reservations, helpers }) {
  const router=express.Router();const service=createAdminService(db);
  router.use((req,res,next)=>{Object.assign(res.locals,helpers);next();});
  const idFrom=value=>{
    if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))) throw new AdminError('Record not found.',404);
    return Number(value);
  };
  function renderForm(res,key,values,id=null,error=null) {
    const entity=entities[key];
    res.render('admin/form',{key,entity,values,id,error,options:service.options(),action:id===null?`/admin/${key}`:`/admin/${key}/${id}/edit`});
  }
  router.get('/',(req,res)=>res.render('admin',{...service.dashboard()}));
  router.get('/bookings',(req,res)=>{
    const filters=Object.fromEntries(['reference','customer','flight','status'].map(key=>[key,typeof req.query[key]==='string'?req.query[key]:'']));
    try{res.render('admin/bookings',{bookings:service.bookings(filters),filters,error:null});}
    catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status).render('admin/bookings',{bookings:[],filters,error:error.message});}
  });
  function detail(res,reference,{error=null,notice=null}={}) {
    const booking=service.booking(reference);
    res.render('admin/booking-detail',{booking,passengers:reservations.getPassengerDetails(booking.id),payments:reservations.getPaymentDetails(booking.id),eligible:canCancel(booking),error,notice});
  }
  router.get('/bookings/:reference',(req,res)=>{
    const reference=String(req.params.reference).toUpperCase();
    const notice=req.session.adminCancellation?.reference===reference?req.session.adminCancellation.message:null;
    if(notice) delete req.session.adminCancellation;
    detail(res,reference,{notice});
  });
  router.get('/bookings/:reference/cancel',(req,res)=>{
    const booking=service.booking(String(req.params.reference).toUpperCase());
    if(!canCancel(booking)) return res.status(409).render('admin/message',{title:'Cancellation unavailable',message:booking.status==='cancelled'?'This booking has already been cancelled.':'Bookings cannot be cancelled after departure.',back:`/admin/bookings/${booking.reference}`});
    res.render('admin/confirm',{title:'Cancel booking',message:`Cancel all ${booking.passengers} passengers on ${booking.reference}? Seats will be released and booking history will be retained. Payments are simulated.`,action:`/admin/bookings/${booking.reference}/cancel`,back:`/admin/bookings/${booking.reference}`,button:'Cancel Booking',error:null});
  });
  router.post('/bookings/:reference/cancel',(req,res,next)=>{
    const reference=String(req.params.reference).toUpperCase();service.booking(reference);
    if(req.body.confirm!=='yes') return res.status(400).render('admin/message',{title:'Confirmation required',message:'Confirm the booking cancellation before submitting.',back:`/admin/bookings/${reference}/cancel`});
    try{
      reservations.cancelAdminBooking({reference,userId:req.user.id});
      req.session.adminCancellation={reference,message:`Booking cancelled through the administrator interface by ${req.user.email}.`};
      res.redirect(303,`/admin/bookings/${reference}`);
    }catch(error){
      if(!(error instanceof CancellationError)) return next(error);
      res.status(409);detail(res,reference,{error:error.message});
    }
  });
  for(const [key,entity] of Object.entries(entities)) {
    router.get(`/${key}`,(req,res)=>{
      const aircraftId=key==='seats'&&req.query.aircraft_id?idFrom(req.query.aircraft_id):null;
      res.render('admin/list',{key,entity,rows:service.list(key,aircraftId),aircraftId,options:service.options()});
    });
    router.get(`/${key}/new`,(req,res)=>renderForm(res,key,key==='seats'?{aircraft_id:req.query.aircraft_id||'',seat_class:'economy'}:{}));
    router.post(`/${key}`,(req,res)=>{
      try{const id=service.save(key,req.body);res.redirect(303,`/admin/${key}/${id}`);}
      catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status);renderForm(res,key,req.body,null,error.message);}
    });
    router.get(`/${key}/:id`,(req,res)=>{
      const id=idFrom(req.params.id);const row=service.get(key,id);
      res.render('admin/record',{key,entity,row,options:service.options(),seats:key==='aircraft'?service.list('seats',id):[]});
    });
    router.get(`/${key}/:id/edit`,(req,res)=>{const id=idFrom(req.params.id);renderForm(res,key,service.get(key,id),id);});
    router.post(`/${key}/:id/edit`,(req,res)=>{
      const id=idFrom(req.params.id);service.get(key,id);
      try{service.save(key,req.body,id);res.redirect(303,`/admin/${key}/${id}`);}
      catch(error){if(!(error instanceof AdminError)) throw error;res.status(error.status);renderForm(res,key,req.body,id,error.message);}
    });
    router.get(`/${key}/:id/delete`,(req,res)=>{
      const id=idFrom(req.params.id);service.get(key,id);
      res.render('admin/confirm',{title:`Delete ${entity.singular}`,message:'This permanently deletes the record. Records used by flights, departures, seats or booking history cannot be deleted.',action:`/admin/${key}/${id}/delete`,back:`/admin/${key}/${id}`,button:'Delete record',error:null});
    });
    router.post(`/${key}/:id/delete`,(req,res)=>{
      const id=idFrom(req.params.id);service.get(key,id);
      const values={title:`Delete ${entity.singular}`,message:'This permanently deletes the record. Dependent records and booking history are protected.',action:`/admin/${key}/${id}/delete`,back:`/admin/${key}/${id}`,button:'Delete record'};
      if(req.body.confirm!=='yes') return res.status(400).render('admin/confirm',{...values,error:'Confirm deletion before submitting.'});
      try{service.remove(key,id);res.redirect(303,`/admin/${key}`);}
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
