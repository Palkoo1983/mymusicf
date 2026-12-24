import {readFileSync} from 'node:fs';
import {englishTemplate} from './studioEnglish.js';
import {studioPrice,checkoutAmount,reserve,sectors,priceVersion,storedCheckoutAmount} from './wheel.js';
import {lyricBudget} from './lyricBudget.js';
import {lyricsPDF} from './songDocuments.js';
import {randomBytes} from 'node:crypto';
import {streamAudio} from './studioApi.js';
import {records,dataRoot} from './orders.js';
import {provider,writeLyrics} from './instantApi.js';

export const price=studioPrice;
function validPrice(row){
  const percent=row.percent??0;
  try{return (percent===0||sectors.includes(percent))&&row.amount===storedCheckoutAmount({package:'instant'},percent,row.priceVersion);}
  catch{return false;}
}
const day=86400000;
function deadline(row){return (row.downloadStart||row.paidAt)+14*day;}
function eligible(row){
  return row?.state==='retryable'&&row.transactionId&&row.paidAt&&row.song?.title&&
    validPrice(row)&&row.retryKey&&(row.files?.length||0)<2;
}
export function checkout(song,live){
  if(!live) throw Error('disabled');
  return reserve(song);
}

export function engine(db,api,verify,notify,now=Date.now){
  const active=new Set();
  function create(id,song,budgetRef,percent=0){
    if(db.read(id)) throw Error('duplicate');
    return db.put({id,song,budgetRef,token:randomBytes(32).toString('hex'),state:'waiting',amount:checkoutAmount({package:'instant'},percent),priceVersion,percent,created:now()});
  }
  async function paid(id,transactionId){
    const row=db.read(id);
    if(!row||!validPrice(row)||!/^([\da-f]{8}-)([\da-f]{4}-){3}[\da-f]{12}$/i.test(transactionId))return false;
    if(row.state!=='waiting')return row.transactionId===transactionId;
    const verified=await verify({orderCode:id,transactionId,expectedAmount:row.amount});
    if(!verified.ok)return false;
    const current=db.read(id);
    if(!current)return false;
    if(current.state!=='waiting')return current.transactionId===transactionId;
    db.put({...current,transactionId,state:'paid',paidAt:now()});
    return true;
  }
  // The key changes after each failed attempt. Old tabs cannot consume the next one.
  function retry(id,token,key){
    const row=db.read(id);
    if(!eligible(row)||row.token!==token||row.retryKey!==key||active.has(id))return false;
    const keep=(row.files||[]).length&&deadline(row)>now();
    db.put({...row,files:keep?row.files:[],downloadStart:keep?row.downloadStart:null,
      state:'paid',task:null,attempt:(row.attempt||1)+1,retryKey:null,sent:false,
      failures:0,next:0,missing:0,started:null,retryAt:now()});
    return true;
  }
  // A browser playback error is not proof of missing audio. Recheck on the server.
  async function recheck(id,index){
    const row=db.read(id);
    if(active.has(id)||row?.state!=='ready'||!row.transactionId||!row.files?.[index]||now()>=deadline(row))return false;
    active.add(id);
    try{
      const missing=await api.available(row.files[index])===false;
      if(!missing){
        if(row.missingAt?.[index]){delete row.missingAt[index];db.put(row);}
        return false;
      }
      row.missingAt||={};
      if(!row.missingAt[index]){row.missingAt[index]=now();db.put(row);return false;}
      if(now()-row.missingAt[index]<15000||now()>=deadline(row))return false;
      db.put({...row,files:row.files.filter((_,i)=>i!==index),state:'retryable',
        retryKey:randomBytes(18).toString('hex'),sent:false,delivered:false,missingAt:{}});
      return true;
    }finally{active.delete(id);}
  }
  async function tick(id){
    if(active.has(id))return;
    active.add(id);
    try{
      const row=db.read(id);
      if(!row)return;
      if(row.state==='waiting'){
        if(now()-row.created>7*day){db.remove(id);return;}
        if(now()-row.created>=1800000&&!row.alerted&&!(row.nextAlert>now())){
          // The bank return may arrive while the merchant is being notified.
          let alerted=false;
          try{await notify(row,'pending');alerted=true;}catch{}
          const latest=db.read(id);
          if(latest?.state==='waiting')db.put({...latest,alerted,nextAlert:now()+900000});
        }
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
        const failed=()=>save({state:'retryable',retryKey:randomBytes(18).toString('hex')});
        // A timeout without a task ID is ambiguous and needs reconciliation.
        if(row.state==='submitting')save({state:'review'});
        if(row.state==='paid'&&!row.confirmed){await deliver('attention','attentionSent');return;}
        if(row.state==='paid'){
          save({state:'submitting',started:now()});
          try{
            const task=await api.start(row.song);
            save({state:'generating',task});
          }catch(e){
            if(/^(?:provider-|http-)(?:400|401|402|403|422|429)$/.test(e.message))failed();
            else save({state:'review'});
          }
        }
        if(row.state==='generating'){
          const tracks=await api.status(row.task);
          if(tracks==='review')save({state:'review'});
          else if(tracks===false)failed();
          else if(Array.isArray(tracks)){
            const files=[...(row.files||[])];
            const candidates=[...new Set(tracks.filter(Boolean))].filter(url=>!files.includes(url));
            let missing=!candidates.length;
            for(const url of candidates){
              if(files.length===2)break;
              if(api.available&&!await api.available(url)){missing=true;continue;}
              files.push(url);
            }
            if(files.length===2)save({state:'ready',files,missing:0,
              downloadStart:row.downloadStart||row.started||row.paidAt});
            else if(missing&&(row.missing||0)<2)save({files,downloadStart:files.length?(row.downloadStart||row.started||row.paidAt):null,missing:(row.missing||0)+1,next:now()+15000,failures:0});
            else{
              save({files,downloadStart:files.length?(row.downloadStart||row.started||row.paidAt):null});
              failed();
            }
          }
          if(row.state==='generating'&&now()-(row.started||row.paidAt)>3600000){
            await deliver('attention','attentionSent');
            save({next:now()+120000});
          }
        }
        if(row.state==='ready')await deliver('ready','delivered');
        if(['review','retryable'].includes(row.state)){
          await deliver('attention','attentionSent');
          await deliver(row.state,row.state+'Sent');
        }
        const notified=row.state==='ready'?row.delivered:
          ['review','retryable'].includes(row.state)&&row.attentionSent&&row[row.state+'Sent'];
        if(row.confirmed&&row.ownerSent&&notified)save({sent:true});
        if(row.failures)save({failures:0});
      }catch{
        const failures=(row.failures||0)+1;
        save({failures,next:now()+Math.min(600000,10000*2**Math.min(6,failures))});
        if(failures>=6&&row.state==='generating'&&!row.attentionSent){
          try{await notify(row,'attention');save({attentionSent:true});}catch{}
        }
        console.warn('[instant] status check pending',id,row.state);
      }
    }finally{active.delete(id);}
  }
  return {create,paid,tick,retry,recheck};
}

export function registerInstant(app,{verify,notify,limit,ip,env=process.env,apiOverride}){
  const live=env.INSTANT_MODE==='live'||env.INSTANT_MODE==='live-recovery';
  const preview=env.INSTANT_MODE==='preview';
  app.get('/api/instant/config',(_,res)=>res.set('Cache-Control','no-store').json({live,preview,price}));
  if(!live&&!preview)return {};
  const hu=readFileSync(new URL('./instant.html',import.meta.url),'utf8'),en=englishTemplate(hu);
  app.get('/azonnali',(req,res)=>res.set({'Cache-Control':'private, no-store','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",'X-Robots-Tag':'noindex','Referrer-Policy':'no-referrer'}).type('html').send(req.query.lang==='en'?en:hu));
  if(!live)return {};
  if((!env.INSTANT_VIVA_KEY&&!(env.INSTANT_MODE==='live-recovery'&&['VIVA_API_URL','VIVA_TOKEN_URL','VIVA_CLIENT_ID','VIVA_CLIENT_SECRET','VIVA_SOURCE_CODE'].every(k=>env[k])))||!env.OPENAI_API_KEY||!env.SUNO_API_KEY)
    throw Error('Missing instant service configuration');
  const db=records(dataRoot(env)), api=apiOverride||provider(env), jobs=engine(db,api,verify,notify);
  const budget=lyricBudget(dataRoot(env),'Customer',body=>writeLyrics(body,env,fetch,2));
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
      if(row?.state==='waiting'||!row?.sent)queue.add(id);
      else if(row?.sent&&row.state==='ready'&&row.song.title&&Date.now()>=deadline(row))
        db.put({...row,files:[],task:null,budgetRef:null,song:{title:'',lyrics:'',terms:row.song.terms}});
      else if(row?.state==='ready'&&row.sent&&Date.now()>deadline(row)+30*day)db.remove(id);
    }}
    catch{console.error('[instant] cleanup failed');}
  },day).unref();
  const checking=new Set();
  async function check(id){
    if(checking.has(id))return;
    checking.add(id);
    try{
      await run(id);
      const row=db.read(id);
      if(!row||row.sent||(row.state==='waiting'&&row.alerted))queue.delete(id);
    }catch{console.error('[instant] queue read failed');}finally{checking.delete(id);}
  }
  function drain(){for(const id of queue)void check(id);}
  setInterval(drain,15000).unref();
  void drain();
  async function accept(id,tx){
    if(!await jobs.paid(id,tx))return false;
    try{budget.complete(db.read(id).budgetRef);}catch{console.warn('[instant] draft reset pending',id);}
    queue.add(id);
    void run(id);
    return true;
  }
  app.post('/api/instant/:id/check',async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const {id}=req.params;
    try{
      const row=db.read(id);
      if(!row||req.get('Authorization')!=='Bearer '+row.token)return res.sendStatus(404);
      if(!req.is('application/json')||![0,1].includes(req.body?.index))return res.sendStatus(400);
      if(!limit('check:'+id,60000,8))return res.sendStatus(429);
      const changed=await jobs.recheck(id,req.body.index);
      if(changed)queue.add(id);
      res.json({changed:changed||db.read(id)?.state==='retryable'});
    }catch{res.sendStatus(503);}
  });
  app.post('/api/instant/:id/retry',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const {id}=req.params;
    const row=db.read(id);
    if(!row||req.get('Authorization')!=='Bearer '+row.token)return res.sendStatus(404);
    if(!req.is('application/json')||!limit('retry:'+id,60000,4))return res.sendStatus(429);
    if(!jobs.retry(id,row.token,req.body?.retryKey))return res.sendStatus(409);
    queue.add(id);
    res.status(202).json({accepted:true});
    void run(id);
  });
  app.post('/api/instant/budget/restart',(req,res)=>{
    if(!req.is('application/json'))return res.sendStatus(415);
    if(!limit('draft-reset:'+ip(req),60000,20))return res.sendStatus(429);
    try{res.set('Cache-Control','no-store');return budget.restart(req,res);}catch{return res.sendStatus(503);}
  });
  app.post('/api/instant/lyrics',async(req,res)=>{
    if(!req.is('application/json')||!limit('lyrics:'+ip(req),3600000,6)||!limit('lyrics-all',3600000,120))return res.sendStatus(429);
    try{res.set('Cache-Control','no-store');await budget.generate(req,res);}catch{res.sendStatus(502);}
  });
  // Untrusted Suno notices never supply song URLs or authorize a payment.
  app.post('/api/instant/notice',(_,res)=>res.sendStatus(200));
  if(env.INSTANT_VIVA_KEY)app.get('/api/instant/viva',(_,res)=>res.json({Key:env.INSTANT_VIVA_KEY}));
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
      const expired=paid&&row.state==='ready'&&Date.now()>=deadline(row);
      const canPlay=paid&&Date.now()<deadline(row);
      if(req.params.file==='summary')return res.json({expired,...(paid&&!expired?{title:row.song.title,paidAt:row.paidAt}:{})});
      if(!req.params.file)return res.json(!paid?{state:'waiting',count:0}:{
        ...(['paid','submitting','generating'].includes(row.state)?{
          elapsedMs:Math.max(0,Date.now()-(row.retryAt||((row.attempt||1)>1&&row.started)||row.paidAt))
        }:{}),
        state:expired?'expired':row.state,count:canPlay?(row.files?.length||0):0,
        retryKey:eligible(row)?row.retryKey:undefined,delayed:['paid','generating'].includes(row.state)&&!!row.attentionSent,
        title:row.song.title,lyrics:expired?'':row.song.lyrics,until:deadline(row),paidAt:row.paidAt});
      if(req.params.file==='lyrics'&&paid&&!expired&&row.song.lyrics)
        return res.attachment('EnZenem-dalszoveg.pdf').type('application/pdf').send(await lyricsPDF(row.song,row.paidAt));
      if(!canPlay||!/^[01]$/.test(req.params.file)||!row.files[req.params.file])return res.sendStatus(404);
      await streamAudio(row.files[req.params.file],res);
    }catch{if(!res.headersSent)res.sendStatus(503);else res.destroy();}
  });
  return {live,accept,language:id=>db.read(id)?.song?.ui_language==='en'?'en':'hu',has:id=>!!db.read(id),create(id,song,req,percent){const row=jobs.create(id,song,budget.reference(req),percent);queue.add(id);return id+'.'+row.token;}};
}

