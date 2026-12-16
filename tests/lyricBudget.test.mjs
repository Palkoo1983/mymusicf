import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import {lyricBudget} from '../lyricBudget.js';
import {records} from '../orders.js';
import {registerInstant} from '../instant.js';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'enz-budget-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const req={headers:{},body:{},get(){return 'Bearer '+this.token}};
 const res={cookie(k,v){req.headers.cookie=k+'='+v},set(){return this},status(n){this.code=n;return this},json(x){this.value=x},sendStatus(n){this.code=n}};
 return {root,req,res};
}
test('two versions survive reload, parallel tabs, changed input, restart and delayed completion callbacks',async t=>{
 const {root,req,res}=setup(t);
 let calls=0;
 const start=()=>lyricBudget(root,'Customer',async()=>String(++calls));
 const b=start();
 req.body.draft=b.info(req,res).draft;
 const first=b.generate(req,res);
 const other=Object.create(res);
 await b.generate(req,other);
 assert.equal(other.code,429);
 await first;
 assert.equal(res.value.remaining,1);
 req.body.title='másik cím';
 const ref=b.reference(req);
 await start().generate(req,res);
 assert.equal(res.value.remaining,0);
 await start().generate(req,res);
 assert.equal(res.code,429);assert.equal(calls,2);
 b.complete(ref);
 assert.equal(b.info(req,res).remaining,2);
 req.body.draft=b.info(req,res).draft;
 await b.generate(req,res);
 b.complete(ref);
 assert.equal(b.info(req,res).remaining,1);
});
test('failed generation consumes no version and stale client ID cannot bypass limit',async t=>{
 const {root,req,res}=setup(t);
 const b=lyricBudget(root,'Owner',async()=>{throw Error()});
 req.body.draft='made-up';
 await b.generate(req,res);assert.equal(res.code,409);
 req.body.draft=b.info(req,res).draft;
 await b.generate(req,res);assert.equal(res.code,502);assert.equal(b.info(req,res).remaining,2);
});
test('checkout creation and failed payment keep used slots, only verified payment releases them, history is private and expires',async t=>{
 const {root,req,res}=setup(t),routes={};
 const env={ORDER_DATA_DIR:root,INSTANT_MODE:'live',INSTANT_VIVA_KEY:'test',INVOICE_MODE:'live',SUNO_API_KEY:'test',OPENAI_API_KEY:'test'};
 const id='1234567890123456',tx='aaaaaaaa-1234-5678-abcd-012345678901';
 let ok=false;
 const service=registerInstant({get:(p,f)=>routes[p]=f,post(){}},{env,verify:async()=>({ok}),notify:async()=>{throw Error('offline')}});
 const b=lyricBudget(root,'Customer',async()=>'song');
 req.body.draft=b.info(req,res).draft;
 await b.generate(req,res);await b.generate(req,res);
 const ticket=service.create(id,{title:'Dal'},req);
 const db=records(root);
 assert.equal(await service.accept(id,tx),false);
 assert.equal(b.info(req,res).remaining,0);
 // Prevent any music request in this test.
 db.put({...db.read(id),next:Date.now()+86400000});
 assert.equal(b.info(req,res).remaining,0);
 ok=true;
 assert.equal(await service.accept(id,tx),true);
 assert.equal(b.info(req,res).remaining,2);
 const get=routes['/api/instant/:id/:file?'];
 req.params={id,file:'summary'};
 await get(req,res);assert.equal(res.code,404);
 req.token=ticket.split('.')[1];await get(req,res);
 assert.equal(res.value.title,'Dal');assert.equal(res.value.expired,false);
 db.put({...db.read(id),paidAt:Date.now()-14*86400000});
 await get(req,res);assert.equal(res.value.expired,false); // unfinished order still owed
 db.put({...db.read(id),state:'ready'});
 await get(req,res);assert.deepEqual(res.value,{expired:true});
 req.params.file='0';await get(req,res);assert.equal(res.code,404);
});
for(const name of ['instant','studio'])test(name+' restarts blank and keeps previous orders, two drafts do not block checkout',async()=>{
 const script=fs.readFileSync(new URL('../'+name+'.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0].split('\ninit()')[0];
 const nodes={},drafts=new Map(),storage={'instant-1234567890123456':'ticket'};
 const element=()=>({value:'',children:[],classList:{add(){},remove(){}},reset(){},focus(){},setAttribute(){},replaceChildren(){this.children=[]},append(...a){this.children.push(...a)}});
 const ctx={document:{getElementById:id=>nodes[id]??=element(),createElement:element},window:{addEventListener(){},history:{replaceState(){}},scrollTo(){}},location:{replace(v){this.next=v},pathname:'/st',search:'?uj=1',hash:''},URLSearchParams,confirm:()=>true,localStorage:storage,sessionStorage:{getItem:k=>drafts.get(k),setItem:(k,v)=>drafts.set(k,v),removeItem:k=>drafts.delete(k)},fetch:async path=>({ok:true,json:async()=>path.endsWith('config')?{live:true}:path.endsWith('history')?[]:{remaining:2,draft:'test'}})};
 vm.runInNewContext(script,ctx);
 let resets=0;
 ctx.fetch=async(path,opts)=>({ok:true,json:async()=>{
   if(path.endsWith('/restart')){
     assert.equal(opts.method,'POST');assert.equal(JSON.parse(opts.body).draft,'old');
     resets++;return {draft:'new',remaining:2};
   }
   if(path.endsWith('config'))return {live:true};
   if(path.endsWith('history'))return [];
   return resets?{draft:'new',remaining:2}:{draft:'old',remaining:1};
 }});
 if(name==='instant')vm.runInContext("live=true",ctx);
 await vm.runInContext("step=5;choices=[1,1,1,1,1];$('lyrics').value='old';$('title').value='old';$('brief').value='old';update();$('studio').hidden=true;freshStart()",ctx);
 assert.equal(resets,1);
 assert.equal(vm.runInContext('budget.remaining',ctx),2);
 assert.equal(ctx.location.next,'/st?uj=1');
 assert.equal(drafts.size,0);
 assert.equal(storage['instant-1234567890123456'],'ticket');
 vm.runInContext('restarting=false;step=0;choices=[]',ctx);
 await ctx.init();
 for(const key of ['lyrics','title','brief'])assert.equal(nodes[key].value,'');
 assert.equal(nodes.step.textContent,'1 / 6');
 vm.runInContext("budget.remaining=0;versions=['első','második'];paintBudget()",ctx);
 assert.equal(nodes.write.hidden,true);assert.equal(nodes.versions.children.length,2);
 nodes.versions.children[0].onclick();assert.equal(nodes.lyrics.value,'első');
 assert.ok(!nodes.next?.disabled);
 vm.runInContext("budget={draft:'old',remaining:0};$('studio').hidden=false",ctx);
 ctx.fetch=async()=>({ok:false,status:503});
 ctx.location.next=null;
 await nodes.restart.onclick();
 assert.equal(ctx.location.next,null);
 assert.equal(nodes.lyrics.value,'első');
 assert.equal(nodes.restart.disabled,false);
 ctx.fetch=async()=>({ok:true,json:async()=>({draft:'fresh',remaining:2})});
 await nodes.restart.onclick();
 assert.equal(ctx.location.next,'/st?uj=1');
 assert.equal(nodes.lyrics.value,'');
 assert.equal(vm.runInContext('versions.length',ctx),0);
 assert.equal(vm.runInContext('budget.remaining',ctx),2);
});

for(const scope of ['Owner','Customer'])test(scope+' explicit restart renews both slots without stale writes',async t=>{
 const {root,req,res}=setup(t);
 let release;
 const b=lyricBudget(root,scope,async body=>body.slow?new Promise(r=>release=r):'ok');
 const old=b.info(req,res).draft;
 req.body={draft:old};
 await b.generate(req,res);
 assert.equal(res.value.remaining,1);
 const ref=b.reference(req);
 const stale=Object.create(res);
 const task=b.generate({...req,body:{draft:old,slow:true}},stale);
 b.restart(req,res);
 const fresh=res.value.draft;
 assert.notEqual(fresh,old);assert.equal(res.value.remaining,2);assert.equal(res.value.busy,false);
 const replay=Object.create(res);
 b.restart(req,replay);assert.equal(replay.code,409);
 req.body={draft:fresh};
 await b.generate(req,res);
 release('late');await task;
 assert.equal(stale.code,409);b.complete(ref);assert.equal(b.info(req,res).remaining,1);
 await b.generate(req,res);assert.equal(res.value.remaining,0);
 await b.generate(req,res);assert.equal(res.code,429);
 b.restart(req,res);assert.equal(res.value.remaining,2);
 assert.equal(lyricBudget(root,scope,async()=>{}).info(req,res).remaining,2);
});
import {writeLyrics} from '../studioApi.js';
test('one automatic correction uses one slot and persistent failure uses none',async t=>{
 const {root,req,res}=setup(t);
 let count=0;
 const b=lyricBudget(root,'Owner',body=>writeLyrics(body,{},async()=>{
   count++;
   if(count===1)return Response.json({choices:[{finish_reason:'stop',message:{content:'túl rövid'}}]});
   if(count===2)return Response.json({choices:[{finish_reason:'stop',message:{content:'a'.repeat(2300)}}]});
   return new Response('',{status:503});
 },2));
 req.body={draft:b.info(req,res).draft,brief:'Dal',styles:'pop',title:'Fény',vocal:'female'};
 await b.generate(req,res);
 assert.equal(count,2);assert.equal(res.value.remaining,1);
 await b.generate(req,res);
 assert.equal(res.code,502);assert.equal(count,4);assert.equal(b.info(req,res).remaining,1);
});

import {webcrypto} from 'node:crypto';
import {englishTemplate} from '../studioEnglish.js';
for(const name of ['instant','english','studio'])test(name+' two tabs keep both originals and restore either without spending another attempt',async()=>{
 const raw=fs.readFileSync(new URL('../'+(name==='english'?'instant':name)+'.html',import.meta.url),'utf8');
 const page=name==='english'?englishTemplate(raw):raw;
 assert.ok(page.indexOf('id="versions"')>page.indexOf('id="words"'));
 const script=page.split('<script>')[1].split('</script>')[0].split('\ninit()')[0];
 const sharedScript=fs.readFileSync(new URL('../public/draft-versions.js',import.meta.url),'utf8');
 const slots=new Map(),session={cookie:''};
 let calls=0,draft='current';
 function tab(sessionData=session){
   const nodes={};
   const element=()=>({value:'',children:[],setAttribute(){},replaceChildren(){this.children=[]},append(...a){this.children.push(...a)}});
   const ctx={document:{get cookie(){return sessionData.cookie},set cookie(x){sessionData.cookie=x.split(';')[0]},documentElement:{lang:name==='english'?'en':'hu'},getElementById:id=>nodes[id]??=element(),createElement:element},
     crypto:webcrypto,btoa,atob,TextEncoder,TextDecoder,window:{addEventListener(){}},confirm:()=>true,
     localStorage:{getItem:k=>slots.get(k),setItem:(k,v)=>slots.set(k,v),removeItem:k=>slots.delete(k)},
     fetch:async p=>({ok:true,json:async()=>p.endsWith('/lyrics')?{draft,lyrics:['Első dal','Második dal'][calls++],remaining:2-calls}:{draft,remaining:2-calls}})};
   vm.runInNewContext(sharedScript,ctx);vm.runInContext(script,ctx);
   vm.runInContext((name==='studio'?'':'live=true;')+'step=5;choices=[0,0,0,0,1]',ctx);
   return {ctx,nodes};
 }
 const a=tab();await a.ctx.generateText({});
 const b=tab();await b.ctx.syncBudget();
 assert.equal(b.nodes.versions.children.length,1);
 await b.ctx.generateText({});await a.ctx.syncBudget();
 const c=tab();await c.ctx.syncBudget();
 for(const x of [a,c]){
   assert.equal(x.nodes.versions.children.length,2);
   assert.equal(x.nodes.write.hidden,true);
   for(const i of [1,0,1]){
     x.nodes.versions.children[i].onclick();
     assert.equal(x.nodes.lyrics.value,['Első dal','Második dal'][i]);
   }
 }
 assert.equal(calls,2);
 assert.ok(!JSON.stringify([...slots.values()]).includes('Második dal'));
 const stranger=tab({cookie:''});await stranger.ctx.syncBudget();assert.equal(stranger.nodes.versions.children.length,0);
 draft='different';const other=tab();await other.ctx.syncBudget();assert.equal(other.nodes.versions.children.length,0);
});
