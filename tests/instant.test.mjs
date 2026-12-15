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
const ok=async args=>validateVivaTransaction({orderCode:id,statusId:'F',amount:3500,currencyCode:348},args);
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
 assert.equal(price,3500);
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
 assert.deepEqual(x.notes,['confirmed','owner','review']);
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
 const env={ORDER_DATA_DIR:root,INVOICE_MODE:'live',INSTANT_MODE:'live',INSTANT_VIVA_KEY:'test',OPENAI_API_KEY:'test',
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

test('AI length guard revises short drafts and never truncates an overlong lyric',async()=>{
 let count=0;
 const reply=n=>Response.json({choices:[{finish_reason:'stop',message:{content:'ő'.repeat(n)}}]});
 const input={...song,brief:'Anyukámnak'};
 const result=await writeLyrics(input,{},async()=>reply(++count===1?196:2400));
 assert.equal(result.length,2400);
 assert.equal(count,2);
 await assert.rejects(writeLyrics(input,{},async()=>reply(3001)),/lyrics_length/);
 for(const length of [2000,3000])assert.equal((await writeLyrics(input,{},async()=>reply(length))).length,length);
 assert.equal(normalizeInstant({...song,lyrics:'A saját dalom'}).lyrics,'A saját dalom');
});

import {delivery,readInvoice} from '../instantDelivery.js';
test('one verified payment, one PDF for customer, owner and protected page, independent retry',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'invoice-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const db=records(root),sent=[],pdf=Buffer.from('%PDF-1.4 test fixture');
 let created=0,attempt=0,starts=0,time=Date.now();
 const make=()=>delivery({root,escape:x=>x,issue:async args=>{
   created++;assert.equal(args.order.instantId,id);assert.equal(args.total,3500);
   return {buffer:pdf,invoiceNo:'ENZ-test'};
 },send:async m=>{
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
 assert.equal(created,1);assert.equal(starts,1);assert.equal(db.read(id).sent,true);
 const copies=sent.filter(m=>m.attachments.length);
 assert.deepEqual(copies.map(m=>m.to),[song.email,'info@enzenem.hu']);
 assert.ok(!copies[1].html.includes(row.token));assert.ok(copies[0].html.includes(row.token));
 for(const m of copies)assert.deepEqual(m.attachments[0],readInvoice(root,db.read(id)));
 assert.equal(sent.length,3);
 const routes={};
 registerInstant({get:(p,f)=>routes[p]=f,post(){}},{env:{ORDER_DATA_DIR:root,INSTANT_MODE:'live',INSTANT_VIVA_KEY:'test',INVOICE_MODE:'live',SUNO_API_KEY:'test',OPENAI_API_KEY:'test'}});
 const get=routes['/api/instant/:id/:file?'];
 let result;
 const res={set(){},attachment(){return this},type(){return this},send(v){result=v},sendStatus(n){result=n},json(v){result=v}};
 const req={params:{id,file:'invoice'},get:()=> 'Bearer wrong'};
 await get(req,res);assert.equal(result,404);
 req.get=()=> 'Bearer '+row.token;
 await get(req,res);assert.deepEqual(result,pdf);
 delete req.params.file;await get(req,res);
 assert.equal(result.invoice,true);assert.equal(result.lyrics,song.lyrics);assert.equal(result.count,2);
 assert.ok(!result.token&&!result.files);
 db.put({...db.read(id),paidAt:Date.now()-15*86400000});
 await get(req,res);assert.equal(result.state,'expired');assert.equal(result.lyrics,'');
 req.params.file='invoice';await get(req,res);assert.deepEqual(result,pdf);
});

import {trialMail} from '../songDocuments.js';
test('trial notification is separate, retryable and sent once per job across reloads',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'trial-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const job={id:'a'.repeat(32),song:{title:'<Dal>'}};
 const pdf=Buffer.from('%PDF-sample');
 const mail=[];
 const restart=()=>trialMail(root,async m=>{mail.push(m);return mail.length===1?{simulated:true}:{id:'accepted'}},async()=>pdf);
 const sender=restart();
 await assert.rejects(sender.notify(job));
 assert.equal(sender.sent(job),false);
 await Promise.all([sender.notify(job),sender.notify(job)]);
 await restart().notify(job);
 assert.equal(mail.length,2);
 assert.equal(mail[1].to,'info@enzenem.hu');
 assert.equal(mail[1].attachments[0].content,pdf);
 assert.match(mail[1].html,/&lt;Dal&gt;/);
 assert.equal(restart().sent(job),true);
});
