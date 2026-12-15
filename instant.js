import {lyricBudget} from './lyricBudget.js';
import {lyricsPDF} from './songDocuments.js';
import {randomBytes} from 'node:crypto';
import {streamAudio} from './studioApi.js';
import {readInvoice} from './instantDelivery.js';
import {records,dataRoot} from './orders.js';
import {provider,writeLyrics} from './instantApi.js';

export const price=3500;
const day=86400000;
export function checkout(song,live){
  if(!live) throw Error('disabled');
  return {total:price,percent:0,commit(){},release(){}};
}

export function engine(db,api,verify,notify,now=Date.now){
  const active=new Set();
  function create(id,song,budgetRef){
    if(db.read(id)) throw Error('duplicate');
    return db.put({id,song,budgetRef,token:randomBytes(32).toString('hex'),state:'waiting',amount:price,created:now()});
  }
  async function paid(id,transactionId){
    const row=db.read(id);
    if(!row||row.amount!==price||!/^([\da-f]{8}-)([\da-f]{4}-){3}[\da-f]{12}$/i.test(transactionId))return false;
    if(row.state!=='waiting')return row.transactionId===transactionId;
    const verified=await verify({orderCode:id,transactionId,expectedAmount:row.amount});
    if(!verified.ok)return false;
    const current=db.read(id);
    if(!current)return false;
    if(current.state!=='waiting')return current.transactionId===transactionId;
    db.put({...current,transactionId,state:'paid',paidAt:now()});
    return true;
  }
  async function tick(id){
    if(active.has(id))return;
    active.add(id);
    try{
      const row=db.read(id);
      if(!row)return;
      if(row.state==='waiting'){
        if(now()-row.created>7*day)db.remove(id);
        return;
      }
      if(row.next>now())return;
      const save=patch=>db.put(Object.assign(row,patch));
      try{
        async function deliver(kind,flag){
          if(row[flag]||row[flag+'Retry']>now())return;
          try{await notify(row,kind);save({[flag]:true});}
          catch{save({[flag+'Retry']:now()+300000});console.warn('[instant] delivery pending',id,kind);}
        }
        await deliver('confirmed','confirmed');
        await deliver('owner','ownerSent');
        // Never replay an unacknowledged, billable request after a crash.
        if(row.state==='submitting')save({state:'review'});
        if(row.state==='paid'){
          save({state:'submitting'});
          const task=await api.start(row.song);
          save({state:'generating',task});
        }
        if(row.state==='generating'){
          const tracks=await api.status(row.task);
          if(tracks===false||(!tracks&&now()-row.paidAt>3600000))save({state:'review'});
          else if(tracks){
            save({state:'ready',files:tracks});
          }
        }
        if(['ready','review'].includes(row.state))await deliver(row.state,'delivered');
        if(row.confirmed&&row.ownerSent&&row.delivered)save({sent:true});

        if(row.failures)save({failures:0,next:0});
      }catch{
        const failures=(row.failures||0)+1;
        const review=row.state==='submitting'||(row.state==='generating'&&failures>=6);
        save({state:review?'review':row.state,failures,next:now()+Math.min(600000,10000*2**Math.min(6,failures))});
        console.warn('[instant] retry or manual review',id,row.state);
      }
    }finally{active.delete(id);}
  }
  return {create,paid,tick};
}

export function registerInstant(app,{verify,notify,limit,ip,env=process.env}){
  const live=env.INSTANT_MODE==='live';
  const preview=env.INSTANT_MODE==='preview';
  app.get('/api/instant/config',(_,res)=>res.set('Cache-Control','no-store').json({live,preview,price}));
  if(!live&&!preview)return {};
  app.get('/azonnali',(_,res)=>res.set({'X-Robots-Tag':'noindex','Referrer-Policy':'no-referrer'}).sendFile('instant.html',{root:process.cwd()}));
  if(!live)return {};
  if(!env.INSTANT_VIVA_KEY||!env.OPENAI_API_KEY||!env.SUNO_API_KEY||env.INVOICE_MODE!=='live')
    throw Error('Missing instant service configuration');
  const db=records(dataRoot(env)), api=provider(env), jobs=engine(db,api,verify,notify);
  const budget=lyricBudget(dataRoot(env),'Customer',body=>writeLyrics(body,env,fetch,1));
  app.get('/api/instant/budget',(req,res)=>res.set('Cache-Control','private, no-store').json(budget.info(req,res)));
  const run=id=>jobs.tick(id).catch(()=>console.error('[instant] storage error',id));
  // One worker per service. Recover paid jobs and unfinished deliveries on startup.
  const queue=new Set();
  for(const id of db.list()){
    const row=db.read(id);
    if(!row.sent)queue.add(id);
  }
  setInterval(()=>{
    try{for(const id of db.list()){
      const row=db.read(id);
      if(row?.state==='waiting')queue.add(id);
      else if(row?.sent&&row.song.title&&Date.now()-row.paidAt>=14*day)
        db.put({...row,files:[],task:null,song:{title:'',lyrics:''}});
    }}
    catch{console.error('[instant] cleanup failed');}
  },day).unref();
  let busy=false;
  async function drain(){
    if(busy)return;
    busy=true;
    try{
      for(const id of queue){
        await run(id);
        const row=db.read(id);
        if(!row||row.sent||row.state==='waiting')queue.delete(id);
      }
    }catch{console.error('[instant] queue read failed');}finally{busy=false;}
  }
  setInterval(drain,15000).unref();
  void drain();
  async function accept(id,tx){
    if(!await jobs.paid(id,tx))return false;
    budget.complete(db.read(id).budgetRef);
    queue.add(id);
    void run(id);
    return true;
  }
  app.post('/api/instant/lyrics',async(req,res)=>{
    if(!req.is('application/json')||!limit('lyrics:'+ip(req),3600000,6)||!limit('lyrics-all',3600000,120))return res.sendStatus(429);
    try{res.set('Cache-Control','no-store');await budget.generate(req,res);}catch{res.sendStatus(502);}
  });
  // Untrusted Suno notices never supply song URLs or authorize a payment.
  app.post('/api/instant/notice',(_,res)=>res.sendStatus(200));
  app.get('/api/instant/viva',(_,res)=>res.json({Key:env.INSTANT_VIVA_KEY}));
  app.post('/api/instant/viva',async(req,res)=>{
    try{
      const {EventData:d,EventTypeId:type}=req.body||{};
      if(type!==1796||!d||!db.read((req.vivaCode||String(d.OrderCode))))return res.sendStatus(200);
      if(!limit('instant-viva:'+d.OrderCode,60000,12))return res.sendStatus(429);
      res.sendStatus(await accept((req.vivaCode||String(d.OrderCode)),String(d.TransactionId))?200:503);
    }catch{res.sendStatus(503);}
  });
  app.get('/api/instant/:id/:file?',async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try{
      const row=db.read(req.params.id);
      if(!row||req.get('Authorization')!=='Bearer '+row.token)return res.sendStatus(404);
      const paid=!!row.transactionId&&row.state!=='waiting';
      const expired=paid&&Date.now()-row.paidAt>=14*day;
      if(req.params.file==='summary')return res.json({expired,...(paid&&!expired?{title:row.song.title,paidAt:row.paidAt}:{})});
      const invoice=paid&&readInvoice(dataRoot(env),row);
      if(!req.params.file)return res.json(!paid?{state:'waiting',count:0}:{
        state:expired?'expired':row.state,count:expired?0:row.files?.length||0,invoice:!!invoice,
        title:row.song.title,lyrics:expired?'':row.song.lyrics,until:row.paidAt+14*day,paidAt:row.paidAt});
      if(req.params.file==='lyrics'&&paid&&!expired&&row.song.lyrics)
        return res.attachment('EnZenem-dalszoveg.pdf').type('application/pdf').send(await lyricsPDF(row.song,row.paidAt));
      if(req.params.file==='invoice'&&invoice)
        return res.attachment('EnZenem-'+row.id+'.pdf').type('application/pdf').send(invoice.content);
      if(!paid||expired||row.state!=='ready'||!/^[01]$/.test(req.params.file)||!row.files[req.params.file])return res.sendStatus(404);
      await streamAudio(row.files[req.params.file],res);
    }catch{if(!res.headersSent)res.sendStatus(503);else res.destroy();}
  });
  return {live,accept,has:id=>!!db.read(id),create(id,song,req){const row=jobs.create(id,song,budget.reference(req));queue.add(id);return id+'.'+row.token;}};
}

