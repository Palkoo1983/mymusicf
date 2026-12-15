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
const song=normalizeInstant({email:'p@example.org',title:'Fény',styles:'pop',vocal:'female',lyrics:'[Chorus]\nŐrizz meg!',approved:true,consent:true,price:1,voiceId:'x'});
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
 assert.deepEqual(x.notes,['confirmed','ready']);
});
test('uncertain submission goes to review, never billed twice',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.start=async()=>{throw Error('timeout');};
 await x.jobs.tick(id);
 assert.equal(x.db.read(id).state,'review');
 x.advance();await x.restart().tick(id);
 assert.deepEqual(x.notes,['confirmed','review']);
});
test('storage retries reuse task',async t=>{
 const x=setup(t);
 await x.jobs.paid(id,tx);
 x.api.copy=async()=>{throw Error('offline');};
 await x.jobs.tick(id);
 x.advance();x.api.copy=async()=> 'file';
 await x.restart().tick(id);
 assert.equal(x.starts(),1);
 assert.equal(x.db.read(id).state,'ready');
});
test('API data contracts, no arbitrary audio hosts',async()=>{
 const api=provider({SUNO_BASE_URL:'https://example.org/api/v1',SUNO_API_KEY:'test',INSTANT_AUDIO_HOSTS:'audio.example.org'},async(url,opts)=>{
   const start=opts.method==='POST';
   if(start)assert.equal(JSON.parse(opts.body).lyrics,song.lyrics);
   else assert.ok(url.includes('record-info?taskId=t1'));
   return Response.json({code:200,data:{taskId:'t1',status:'SUCCESS',response:{sunoData:[{audio_url:'a'},{audioUrl:'b'}]}}});
 },{});
 assert.equal(await api.start(song),'t1');
 assert.deepEqual(await api.status('t1'),['a','b']);
 await assert.rejects(api.copy('folder','https://other.example.org/song',0));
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
  ONEDRIVE_FOLDER_ID:'test',ONEDRIVE_REFRESH_TOKEN:'test',ONEDRIVE_CLIENT_ID:'test',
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
