import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerStudio,queue,suno,writeLyrics,songInput} from '../studioApi.js';
const song={title:'Próba',styles:'pop',vocal:'female',lyrics:'[Verse]\nŐrizlek',approved:true};
test('only approved songs and no caller controlled voice or URL',()=>{
 assert.throws(()=>songInput({...song,approved:false}));
 assert.throws(()=>songInput({...song,vocal:'clone'}));
 assert.equal(songInput({...song,voiceId:'x'}).voiceId,undefined);
 assert.equal(songInput({...song,vocal:'instrumental'}).lyrics,'');
});
test('the lyrics writer migrates the configured retiring model without changing its API contract',async()=>{
 const prompts=[];
 const request=async(url,options)=>{
   assert.equal(url,'https://api.openai.com/v1/chat/completions');
   prompts.push(JSON.parse(options.body));
   return Response.json({choices:[{finish_reason:'stop',message:{content:'ő'.repeat(2300)}}]});
 };
 const input={...song,brief:'Anyának'};
 assert.equal((await writeLyrics(input,{OPENAI_MODEL:' gpt-4.1-mini-2025-04-14 '},request)).length,2300);
 await writeLyrics(input,{OPENAI_MODEL:'gpt-6.1-terra'},request);
 assert.equal(prompts[0].model,'gpt-6-luna');
 assert.equal(prompts[0].reasoning_effort,'none');
 assert.equal(prompts[0].max_completion_tokens,3200);
 assert.equal(prompts[1].model,'gpt-6.1-terra');
 assert.ok(!('reasoning_effort' in prompts[1]));
 assert.deepEqual(prompts[0].messages,prompts[1].messages);
});
test('lyrics length and language',async()=>{
 let calls=0;
 const text=await writeLyrics({...song,brief:'Anyának'},{},async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'ő'.repeat(++calls===1?150:2300)}}]}));
 assert.equal(text.length,2300);
});
test('two results and single submission survive restart',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let calls=0;
 const api=suno({SUNO_API_KEY:'fake'},async(url,opts)=>{
  if(opts.method==='POST'){
    calls++;
    const b=JSON.parse(opts.body);
    assert.equal(b.duration,210);assert.equal(b.lyrics,song.lyrics);assert.equal(b.vocalGender,'f');assert.equal(b.model,'V6_1');
    return Response.json({code:200,data:{taskId:'task'}});
  }
  return Response.json({code:200,data:{taskId:'task',status:'SUCCESS',response:{sunoData:[{audioUrl:'https://example.org/a'},{audio_url:'https://example.org/b'}]}}});
 });
 const id='a'.repeat(32),q=queue(dir,api);
 assert.equal(q.submit(id,song),id);
 assert.equal(q.submit('b'.repeat(32),song),id);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls,1);
 const result=await queue(dir,api).check(id);
 assert.equal(result.state,'ready');assert.equal(result.tracks.length,2);
});
test('closed to unauthenticated callers',async()=>{
 const middleware=[],routes={};
 registerStudio({use:(_,fn)=>middleware.push(fn),get:()=>{},post:(p,f)=>routes[p]=f},{SUNO_API_KEY:'test'});
 let code;
 const res={status(c){code=c;return this;},type(){return this;},send(){},sendStatus(c){code=c;}};
 middleware[1]({headers:{}},res,()=>assert.fail());
 assert.equal(code,401);
 await routes['/dalproba/belepes']({body:{entry:'x'.repeat(64)}},res);
 assert.equal(code,403);
});