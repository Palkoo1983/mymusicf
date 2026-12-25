import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {records,dataRoot} from '../orders.js';
import {engine,registerInstant,price} from '../instant.js';
import {normalizeInstant,musicBody,provider,writeLyrics} from '../instantApi.js';
import {normalizeOrderForPayment,validateVivaTransaction} from '../paymentSecurity.js';

const id='9876543210987654',tx='aaaaaaaa-1234-5678-abcd-012345678901';
const song=normalizeInstant({buyer:'Teszt Elek',address:'1111 Budapest, Próba út 1.',email:'p@example.org',title:'Fény',styles:'pop',vocal:'female',lyrics:'[Chorus]\nŐrizz meg!',approved:true,consent:true,price:1,voiceId:'x'});
const ok=async args=>validateVivaTransaction({orderCode:id,statusId:'F',amount:4200,currencyCode:348},args);
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'enz-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const db=records(root),notes=[];
 let starts=0,time=1;
 const api={start:async()=>{starts++;return 'abc';},status:async()=>['a','b'],folder:async()=>'folder',copy:async(_,url)=>url};
 const restart=()=>engine(records(root),api,ok,async(_,kind)=>notes.push(kind),()=>time);
 const jobs=restart();
 jobs.create(id,song);
 return {db,api,jobs,notes,restart,starts:()=>starts,advance:()=>time+=700000};
}
test('Render disk, no voice, no client price or manual bypass',()=>{
 assert.equal(dataRoot({RENDER:'true'}),path.resolve('/var/data'));
 assert.equal(price,4200);
 assert.throws(()=>normalizeOrderForPayment(song));
 assert.throws(()=>normalizeInstant({...song,vocal:'clone'}));
 assert.throws(()=>normalizeInstant({...song,lyrics:'é'.repeat(5001)}));
 assert.throws(()=>normalizeInstant({...song,approved:false}));
 const body=musicBody(song,'https://example.org');
 assert.equal(body.lyrics,song.lyrics);
 assert.equal(body.vocalGender,'f');
 assert.equal(body.duration,210);
 assert.equal(body.model,'V6_1');
 assert.ok(!('voiceId' in body)&&!('price' in song));
 assert.ok(!('lyrics' in musicBody({...song,vocal:'instrumental'},'')));
});
test('disabled and preview expose no generation or payment routes',()=>{
 for(const mode of ['off','preview']){
   const routes=[];
   const app={get:p=>routes.push(p),post:()=>assert.fail()};
   const r=registerInstant(app,{env:{INSTANT_MODE:mode}});
   assert.ok(!r.live);
   assert.equal(routes.includes('/azonnali'),mode==='preview');
 }
});
test('wrong amount, invalid tx, unpaid order never run',async t=>{
 const x=setup(t);
 assert.equal(await x.jobs.paid(id,'junk'),false);
 const wrong=engine(x.db,x.api,async args=>ok({...args,expectedAmount:1}));
 assert.equal(await wrong.paid(id,tx),false);
 await x.jobs.tick(id);
 assert.equal(x.starts(),0);
 assert.equal(x.db.read(id).state,'waiting');
});
test('concurrent webhook + return, restart and two private tracks',async t=>{
 const x=setup(t);
 await Promise.all([x.jobs.paid(id,tx),x.jobs.paid(id,tx)]);
 x.api.status=async()=>null;
 await Promise.all([x.jobs.tick(id),x.jobs.tick(id)]);
 assert.equal(x.db.read(id).state,'generating');
 x.api.status=async()=>['a','b'];
 await x.restart().tick(id);
 await x.restart().tick(id);
 assert.equal(x.starts(),1);
 assert.deepEqual(x.db.read(id).files,['a','b']);
 assert.deepEqual(x.notes,['confirmed','owner','ready']);
});
test('uncertain submission goes to review, never billed twice',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.start=async()=>{throw Error('timeout');};
 await x.jobs.tick(id);
 assert.equal(x.db.read(id).state,'review');
 x.advance();await x.restart().tick(id);
 assert.deepEqual(x.notes,['confirmed','owner','attention','review']);
});
test('poll retries reuse task',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.status=async()=>{throw Error('offline');};
 await x.jobs.tick(id);
 x.advance();x.api.status=async()=> ['a','b'];
 await x.restart().tick(id);
 assert.equal(x.starts(),1);
 assert.equal(x.db.read(id).state,'ready');
});
test('API data contracts and private lyrics',async()=>{
 const api=provider({SUNO_BASE_URL:'https://example.org/api/v1',SUNO_API_KEY:'test',INSTANT_AUDIO_HOSTS:'audio.example.org'},async(url,opts)=>{
   const start=opts.method==='POST';
   if(start)assert.equal(JSON.parse(opts.body).lyrics,song.lyrics);
   else assert.ok(url.includes('record-info?taskId=t1'));
   return Response.json({code:200,data:{taskId:'t1',status:'SUCCESS',response:{sunoData:[{audio_url:'https://example.org/a'},{audioUrl:'https://example.org/b'}]}}});
 },{});
 assert.equal(await api.start(song),'t1');
 assert.deepEqual(await api.status('t1'),['https://example.org/a','https://example.org/b']);
 const lyrics=await writeLyrics({...song,brief:'Anyukámnak'}, {},async(_,opts)=>{
   assert.ok(!opts.body.includes('p@example.org'));
   return Response.json({choices:[{finish_reason:'stop',message:{content:'Új dal '.repeat(350)}}]});
 });
 assert.equal(lyrics.length,2449);
});

test('restart during billable submission prevents replay',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.db.put({...x.db.read(id),state:'submitting'});
 await x.restart().tick(id);
 assert.equal(x.db.read(id).state,'review');
 assert.equal(x.starts(),0);
});
test('private link and download require correct token',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'enz-private-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const routes={};
 const app={get:(path,f)=>routes[path]=f,post:()=>{}};
 const env={ORDER_DATA_DIR:root,INSTANT_MODE:'live',INSTANT_VIVA_KEY:'test',OPENAI_API_KEY:'test',
  SUNO_API_KEY:'test',SUNO_BASE_URL:'https://example.org',INSTANT_AUDIO_HOSTS:'example.org'};
 const svc=registerInstant(app,{env,verify:ok,notify:async()=>{},limit:()=>true});
 const ticket=svc.create(id,song);
 const get=routes['/api/instant/:id/:file?'];
 let result;
 const res={set(){},sendStatus(n){result=n;},json(data){result=data;}};
 const req={params:{id},get:()=> 'Bearer wrong'};
 await get(req,res); assert.equal(result,404);
 req.get=()=> 'Bearer '+ticket.split('.')[1];
 await get(req,res);assert.deepEqual(result,{state:'waiting',count:0});
 req.params.file='0';await get(req,res);assert.equal(result,404);
});

test('AI length target revises short drafts, preserves complete variations and never truncates an overlong lyric',async()=>{
 let count=0;
 const reply=n=>Response.json({choices:[{finish_reason:'stop',message:{content:'ő'.repeat(n)}}]});
 const input={...song,brief:'Anyukámnak'};
 const result=await writeLyrics(input,{},async()=>reply(++count===1?196:2400));
 assert.equal(result.length,2400);
 assert.equal(count,2);
 assert.equal((await writeLyrics(input,{},async()=>reply(3001))).length,3001);
 await assert.rejects(writeLyrics(input,{},async()=>reply(5001)),/lyrics_length/);
 for(const length of [2000,3000])assert.equal((await writeLyrics(input,{},async()=>reply(length))).length,length);
 assert.equal(normalizeInstant({...song,lyrics:'A saját dalom'}).lyrics,'A saját dalom');
});

import {delivery} from '../instantDelivery.js';
test('one verified payment, manual invoice only, separate notices, independent retry',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'invoice-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const db=records(root),sent=[];
 let created=0,attempt=0,starts=0,time=Date.now();
 const make=()=>delivery({root,escape:x=>x,issue:()=>{created++;},send:async m=>{
   if(m.to==='info@enzenem.hu'&&!attempt++)throw Error('offline');
   sent.push(m);return {id:'mock'};
 }});
 const restart=()=>engine(db,{start:async()=>{starts++;return 'task'},status:async()=>['a','b']},ok,make(),()=>time);
 const jobs=restart(),row=jobs.create(id,song);
 await assert.rejects(make()(row,'owner'),/unpaid/);
 await jobs.tick(id);assert.equal(created,0);
 await Promise.all([jobs.paid(id,tx),jobs.paid(id,tx)]);
 await Promise.all([jobs.tick(id),jobs.tick(id)]);
 assert.equal(db.read(id).sent,undefined);
 time+=310000;
 await restart().tick(id);await restart().tick(id);
 assert.equal(created,0);assert.equal(starts,1);assert.equal(db.read(id).sent,true);
 assert.ok(sent.every(m=>!m.attachments));
 const owner=sent.find(m=>m.to==='info@enzenem.hu');
 for(const field of [song.buyer,song.address,song.email,id,'4200','NAV'])assert.ok(owner.html.includes(field));
 assert.ok(!owner.html.includes(row.token));
 const buyer=sent.filter(m=>m.to===song.email);
 assert.ok(buyer.every(m=>m.html.includes(row.token)&&!m.html.includes(song.address)));
 assert.match(buyer[0].html,/külön e-mailben/);
 assert.doesNotMatch(buyer[1].html,/száml/i);
 assert.equal(sent.length,3);
 const routes={};
 registerInstant({get:(p,f)=>routes[p]=f,post(){}},{env:{ORDER_DATA_DIR:root,INSTANT_MODE:'live',INSTANT_VIVA_KEY:'test',SUNO_API_KEY:'test',OPENAI_API_KEY:'test'}});
 const get=routes['/api/instant/:id/:file?'];
 let result;
 const res={set(){},attachment(){return this},type(){return this},send(v){result=v},sendStatus(n){result=n},json(v){result=v}};
 const req={params:{id,file:'invoice'},get:()=> 'Bearer wrong'};
 await get(req,res);assert.equal(result,404);
 req.get=()=> 'Bearer '+row.token;
 await get(req,res);assert.equal(result,404);
 delete req.params.file;await get(req,res);
 assert.equal(result.invoice,undefined);assert.equal(result.lyrics,song.lyrics);assert.equal(result.count,2);
 assert.ok(!result.token&&!result.files);
 db.put({...db.read(id),downloadStart:Date.now()-15*86400000});
 await get(req,res);assert.equal(result.state,'expired');assert.equal(result.lyrics,'');
 req.params.file='invoice';await get(req,res);assert.equal(result,404);
});

import {trialMail} from '../songDocuments.js';
test('trial notification is separate, retryable and sent once per job across reloads',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'trial-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const job={id:'a'.repeat(32),song:{title:'<Dal>'}};

 const mail=[];
 const restart=()=>trialMail(root,async m=>{mail.push(m);return mail.length===1?{simulated:true}:{id:'accepted'}});
 const sender=restart();
 await assert.rejects(sender.notify(job));
 assert.equal(sender.sent(job),false);
 await Promise.all([sender.notify(job),sender.notify(job)]);
 await restart().notify(job);
 assert.equal(mail.length,2);
 assert.equal(mail[1].to,'info@enzenem.hu');
 assert.ok(!mail[1].attachments);assert.doesNotMatch(mail[1].html,/mintaszámla/i);
 assert.match(mail[1].html,/&lt;Dal&gt;/);
 assert.equal(restart().sent(job),true);
});

test('paid retry until success, stale tabs, duplicates, restart and single receipt',async t=>{
 const x=setup(t), token=x.db.read(id).token;
 assert.equal(x.jobs.retry(id,token,null),false);
 await x.jobs.paid(id,tx);
 x.api.status=async()=>false;
 await x.jobs.tick(id);
 const first=x.db.read(id);
 assert.equal(first.state,'retryable');
 assert.equal(x.jobs.retry(id,'wrong',first.retryKey),false);
 assert.equal(x.jobs.retry(id,token,first.retryKey),true);
 assert.equal(x.jobs.retry(id,token,first.retryKey),false);
 await x.restart().tick(id);
 const second=x.db.read(id);
 assert.notEqual(first.retryKey,second.retryKey);
 assert.equal(x.jobs.retry(id,token,first.retryKey),false);
 assert.equal(x.jobs.retry(id,token,second.retryKey),true);
 x.api.status=async()=>['newA','newB'];
 const jobs=x.restart();
 await Promise.all([jobs.tick(id),jobs.tick(id)]);
 assert.equal(x.starts(),3);
 const final=x.db.read(id);
 assert.equal(final.state,'ready');assert.deepEqual(final.song,first.song);
 assert.equal(final.transactionId,tx);assert.equal(final.amount,4200);
 assert.equal(jobs.retry(id,token,second.retryKey),false);
 assert.deepEqual(x.notes,['confirmed','owner','attention','retryable','ready']);
});
test('preserve first playable track, offer only missing track',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.status=async()=>['a'];
 await x.jobs.tick(id);
 const r=x.db.read(id);
 assert.equal(r.state,'retryable');assert.deepEqual(r.files,['a']);
 assert.equal(x.jobs.retry(id,r.token,r.retryKey),true);
 x.api.status=async()=>['b','c'];
 await x.jobs.tick(id);
 assert.deepEqual(x.db.read(id).files,['a','b']);
});
test('delays and network errors do not authorize a new billable task',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.status=async()=>null;
 for(let i=0;i<8;i++){await x.jobs.tick(id);x.advance();}
 const r=x.db.read(id);
 assert.equal(r.state,'generating');
 assert.equal(x.jobs.retry(id,r.token,null),false);
 assert.equal(x.starts(),1);assert.ok(x.notes.includes('attention'));
 x.api.status=async()=>['a','b'];
 await x.jobs.tick(id);assert.equal(x.db.read(id).state,'ready');
});
test('only persistent server-observed missing files permit replacement',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.available=async()=>true;
 await x.jobs.tick(id);
 assert.equal(await x.jobs.recheck(id,1),false);
 x.api.available=async()=>false;
 assert.equal(await x.jobs.recheck(id,1),false);
 assert.equal(await x.jobs.recheck(id,1),false);
 x.advance();
 assert.equal(await x.jobs.recheck(id,1),true);
 assert.deepEqual(x.db.read(id).files,['a']);
});
test('repeated empty final response is retryable, explicit refusal is not pending',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.status=async()=>[];
 for(let i=0;i<3;i++){await x.jobs.tick(id);x.advance();}
 const r=x.db.read(id);
 assert.equal(r.state,'retryable');
 assert.equal(x.jobs.retry(id,r.token,r.retryKey),true);
 x.api.start=async()=>{throw Error('http-429')};
 await x.jobs.tick(id);
 assert.equal(x.db.read(id).state,'retryable');
});
test('private retry endpoint rejects a bad link, tampered song, unpaid or stale requests',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'retry-route-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const routes={},db=records(root);
 let done;
 const sent=new Promise(resolve=>done=resolve);
 const service=registerInstant({get:(p,f)=>routes[p]=f,post:(p,f)=>routes[p]=f},{
  env:{ORDER_DATA_DIR:root,INSTANT_MODE:'live',INSTANT_VIVA_KEY:'test',SUNO_API_KEY:'test',OPENAI_API_KEY:'test'},
  verify:ok,limit:()=>true,notify:async()=>{},apiOverride:{start:async s=>{assert.deepEqual(s,song);return 'task'},status:async()=>{done();return ['a','b']}}
 });
 const ticket=service.create(id,song);
 const retry=routes['/api/instant/:id/retry'];
 const req={params:{id},is:()=>true,body:{retryKey:'one',lyrics:'changed'},get:()=> 'Bearer wrong'};
 let code;
 const res={set(){},sendStatus(n){code=n},status(n){code=n;return this},json(){}};
 retry(req,res);assert.equal(code,404);
 req.get=()=> 'Bearer '+ticket.split('.')[1];retry(req,res);assert.equal(code,409);
 db.put({...db.read(id),state:'retryable',retryKey:'one',paidAt:Date.now(),transactionId:tx,confirmed:true,ownerSent:true});
 retry(req,res);assert.equal(code,202);
 retry(req,res);assert.equal(code,409);
 await sent;await new Promise(r=>setImmediate(r));
 assert.equal(db.read(id).state,'ready');assert.deepEqual(db.read(id).song,song);
});

test('failure notices contain a private link only for the customer, without an extra invoice',async t=>{
 const x=setup(t);await x.jobs.paid(id,tx);
 const row=x.db.read(id),mail=[];
 const notify=delivery({root:'unused',escape:v=>v,send:async m=>{mail.push(m);return {id:'ok'}},issue:()=>assert.fail()});
 await notify(row,'attention');await notify(row,'retryable');
 assert.equal(mail[0].to,'info@enzenem.hu');assert.ok(!mail[0].html.includes(row.token));
 assert.equal(mail[1].to,song.email);assert.ok(mail[1].html.includes(row.token));
 assert.ok(mail.every(m=>!m.attachments));
});
test('customer button appears only on a retryable failure and posts no payment or song fields',async()=>{
 const vm=await import('node:vm');
 const src=fs.readFileSync(new URL('../instant.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0].split('\ninit()')[0];
 const element=()=>({children:[],isConnected:true,append(x){this.children.push(x)},replaceChildren(){this.children=[]},classList:{remove(){}}});
 const nodes={},posts=[];
 let state='retryable';
 const ctx={document:{getElementById:id=>nodes[id]??=element(),createElement:element},window:{addEventListener(){}},clearTimeout(){},setTimeout(){},fetch:async(url,opts)=>{
   if(opts.method==='POST'){posts.push([url,JSON.parse(opts.body)]);state='generating';return Response.json({accepted:true});}
   return Response.json({state,count:0,title:'Fény',retryKey:state==='retryable'?'key':undefined});
 }};
 vm.runInNewContext(src,ctx);
 const ticket=id+'.'+'a'.repeat(64);
 const button=()=>nodes.result.children.flatMap(el=>el.children).find(el=>el.textContent?.includes('0 Ft'));
 await ctx.status(ticket);
 assert.ok(button());await button().onclick();
 assert.deepEqual(posts,[['/api/instant/'+id+'/retry',{retryKey:'key'}]]);
 assert.ok(!button());
 for(state of ['ready','expired','waiting','review']){await ctx.status(ticket);assert.ok(!button());}
});

test('silver studio pages keep lyrics and remove invoice controls',()=>{
 for(const name of ['instant','studio']){
  const page=fs.readFileSync(new URL('../'+name+'.html',import.meta.url),'utf8');
  assert.match(page,/--silver/);assert.doesNotMatch(page,/--gold|sampleFile|refreshInvoice|mintaszámla|invoice/i);
  assert.match(page,/Dalszöveg/);
  new Function(page.split('<script>')[1].split('</script>')[0]);
 }
});

test('live recovery: two simultaneous customers, duplicate payment and no cross-access',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'enz-live-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const routes={},app={get:(p,f)=>routes[p]=f,post:(p,f)=>routes['POST '+p]=f};
 const env={ORDER_DATA_DIR:root,INSTANT_MODE:'live-recovery',OPENAI_API_KEY:'fake',SUNO_API_KEY:'fake',
   VIVA_API_URL:'mock',VIVA_TOKEN_URL:'mock',VIVA_SOURCE_CODE:'mock',VIVA_CLIENT_ID:'mock',VIVA_CLIENT_SECRET:'mock'};
 const other='9876543210987655',tx2='b'+tx.slice(1),starts=[],emails=[];
 let release;const hold=new Promise(r=>release=r);
 const apiOverride={async start(s){starts.push(s.title);if(s.title===song.title)await hold;return s.title;},async status(key){return [key+'1',key+'2'];}};
 const svc=registerInstant(app,{env,apiOverride,limit:()=>true,verify:async a=>validateVivaTransaction({orderCode:a.transactionId===tx?id:other,statusId:'F',amount:4200,currencyCode:348},a),
   notify:async(row,kind)=>emails.push([row.id,row.song.email,kind])});
 assert.equal(routes['/api/instant/viva'],undefined);
 const a=svc.create(id,song).split('.')[1],b=svc.create(other,{...song,email:'b@example.org',title:'Kék',lyrics:'Másik'}).split('.')[1];
 assert.notEqual(a,b);assert.equal(await svc.accept(other,tx),false);
 await Promise.all([svc.accept(id,tx),svc.accept(id,tx),svc.accept(other,tx2)]);
 await new Promise(r=>setImmediate(r));
 const db=records(root);
 assert.equal(db.read(other).state,'ready');assert.equal(db.read(id).state,'submitting');
 release();await new Promise(r=>setImmediate(r));
 assert.deepEqual(db.read(id).files,['Fény1','Fény2']);assert.deepEqual(db.read(other).files,['Kék1','Kék2']);
 assert.equal(starts.length,2);
 for(const [code,email] of emails)assert.equal(email,code===id?song.email:'b@example.org');
 let result;
 const res={set(){return this;},sendStatus(n){result=n;},json(data){result=data;}};
 for(const [code,right,wrong] of [[id,a,b],[other,b,a]]){
   const req={params:{id:code},get:()=> 'Bearer '+wrong};
   for(const file of [undefined,'summary','0','1','lyrics']){
     req.params.file=file;result=null;await routes['/api/instant/:id/:file?'](req,res);assert.equal(result,404);
   }
   for(const action of ['retry','check']){
     result=null;await routes['POST /api/instant/:id/'+action](req,res);assert.equal(result,404);
   }
   req.params.file=undefined;req.get=()=> 'Bearer '+right;
   await routes['/api/instant/:id/:file?'](req,res);assert.equal(result.lyrics,code===id?song.lyrics:'Másik');
 }
});
test('a late bank return during a pending payment alert cannot be overwritten',async t=>{
 const x=setup(t);let now=1900000;let jobs;const kinds=[];
 jobs=engine(x.db,x.api,ok,async(row,k)=>{kinds.push(k);if(k==='pending')await jobs.paid(id,tx);},()=>now);
 await jobs.tick(id);assert.equal(x.db.read(id).state,'paid');
 await jobs.tick(id);assert.equal(x.db.read(id).state,'ready');assert.equal(x.starts(),1);
 assert.deepEqual(kinds,['pending','confirmed','owner','ready']);
});
test('checkout confirmation outage defers generation and retries once recovered',async t=>{
 const x=setup(t);let now=1;const jobs=engine(x.db,x.api,ok,async(row,k)=>{if(k==='confirmed'&&now===1)throw Error();},()=>now);
 await jobs.paid(id,tx);await jobs.tick(id);assert.equal(x.starts(),0);
 now+=301000;await jobs.tick(id);assert.equal(x.starts(),1);assert.equal(x.db.read(id).state,'ready');
});

test('Studio timers use wall time, resume a paid attempt and stop for terminal states',async()=>{
 const vm=await import('node:vm');
 const {englishTemplate}=await import('../studioEnglish.js');
 const hu=fs.readFileSync(new URL('../instant.html',import.meta.url),'utf8');
 for(const page of [hu,englishTemplate(hu)]){
   if(page!==hu){assert.match(page,/Writing your lyrics/);assert.match(page,/Creating your song/);}
   const src=page.split('<script>')[1].split('</script>')[0].split('\ninit()')[0];
   const nodes={},clock=new Map();let now=1000000,number=0,state='generating';
   const element=()=>({children:[],isConnected:true,append(x){this.children.push(x)},replaceChildren(){this.children=[]},classList:{remove(){}}});
   const ctx={document:{getElementById:id=>nodes[id]??=element(),createElement:element},window:{addEventListener(){}},clearTimeout(){},setTimeout(){},
    Date:class extends Date{static now(){return now}},
    setInterval(fn,ms){assert.equal(ms,1000);clock.set(++number,fn);return number;},clearInterval(i){clock.delete(i);},
    fetch:async()=>Response.json({state,count:0,elapsedMs:65000,title:'Dal'})};
   vm.runInNewContext(src,ctx);
   vm.runInContext('lyricClock.start()',ctx);
   assert.equal(nodes.lyricElapsed.textContent,'00:00');
   now+=62000;for(const tick of clock.values())tick();
   assert.equal(nodes.lyricElapsed.textContent,'01:02');
   vm.runInContext('lyricClock.stop()',ctx);assert.ok(nodes.lyricWait.hidden);
   assert.equal(clock.size,0);
   const ticket=id+'.'+'a'.repeat(64);
   for(state of ['paid','submitting','generating']){
     await ctx.status(ticket);
     assert.equal(nodes.songWait.hidden,false);assert.equal(clock.size,1);
     assert.equal(nodes.songElapsed.textContent,'01:05');
     now+=1000;for(const tick of clock.values())tick();
     assert.equal(nodes.songElapsed.textContent,'01:06');
   }
   for(state of ['ready','expired','review','retryable','waiting']){
     await ctx.status(ticket);assert.equal(clock.size,0);assert.ok(nodes.songWait.hidden);
   }
 }
});

test('retain the playable track across restart while its partner is temporarily missing',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.available=async url=>url==='a';
 await x.jobs.tick(id);
 assert.deepEqual(x.db.read(id).files,['a']);
 x.advance();
 x.api.status=async()=>['b'];
 x.api.available=async()=>true;
 await x.restart().tick(id);
 assert.deepEqual(x.db.read(id).files,['a','b']);
 assert.equal(x.db.read(id).state,'ready');
});

test('both lyric languages prioritize the brief and retain card choices on revision',async()=>{
 for(const [ui_language,brief,priority,style] of [
  ['hu','Kaba csak a bal papucsot hozza.','A leírás az elsődleges','sorhosszt'],
  ['en','Kaba only brings the left slipper.','Prioritize the brief','line length']
 ]){
  const input={...song,ui_language,brief,styles:'Barátság, melodic hip hop, bright, cheerful',vocal:'choir'};
  const calls=[];
  await writeLyrics(input,{},async(_,opts)=>{
   calls.push(JSON.parse(opts.body).messages);
   return Response.json({choices:[{finish_reason:'stop',message:{content:'la '.repeat(calls.length===1?10:800)}}]});
  });
  assert.equal(calls.length,2);
  for(const [system,user] of calls){
   assert.ok(system.content.includes(priority)&&system.content.includes(style));
   assert.deepEqual(JSON.parse(user.content),{brief,vocal:input.vocal,style:input.styles,title:input.title});
  }
 }
});
