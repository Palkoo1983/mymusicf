import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {writeLyrics} from '../studioApi.js';
import {validDuet} from '../studioVoices.js';
import {lyricBudget} from '../lyricBudget.js';
import {englishTemplate} from '../studioEnglish.js';

const input={brief:'Minta',title:'Minta',styles:'pop',vocal:'female'};
const text=n=>'a'.repeat(n);
function responses(...values){
  const sent=[];
  const request=async(_url,options)=>{
    sent.push(JSON.parse(options.body));
    const value=values[Math.min(sent.length-1,values.length-1)];
    const choice=typeof value==='string'?{finish_reason:'stop',message:{content:value}}:value;
    return Response.json({choices:[choice]});
  };
  return {request,sent};
}
function duet(size){
  const headings='[Verse 1A | Female Solo | Alto]\na\n[Verse 1B | Male Solo | Baritone]\nb\n[Chorus A+B | Both Vocals | Harmony]\nc\n';
  return headings+text(size-headings.length);
}
function budgetSetup(t,scope,write){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lyrics-validation-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const req={headers:{},body:{...input}};
  const res={cookie(k,v){req.headers.cookie=k+'='+v;},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
  const budget=lyricBudget(root,scope,write);
  req.body.draft=budget.info(req,res).draft;
  return {req,res,budget};
}

test('preferred length boundaries return immediately even for a one-word brief',async()=>{
  for(const size of [2000,2450,3000]){
    const api=responses(text(size));
    assert.equal(await writeLyrics(input,{},api.request,2),text(size));
    assert.equal(api.sent.length,1);
    assert.equal(JSON.parse(api.sent[0].messages[1].content).brief,input.brief);
  }
});
test('automatic correction is preferred over a usable draft outside the target',async()=>{
  const api=responses(text(3100),'b'.repeat(2400));
  assert.equal(await writeLyrics(input,{},api.request,2),'b'.repeat(2400));
  assert.equal(api.sent.length,2);
  assert.match(api.sent[1].messages.at(-1).content,/3100/);
});
test('bounded correction retains the complete candidate closest to the target without cutting it',async t=>{
  t.mock.method(console,'info',()=>{});
  const first=text(1900),second='b'.repeat(3400),api=responses(first,second);
  assert.equal(await writeLyrics(input,{},api.request,2),first);
  assert.equal(api.sent.length,2);
});
for(const size of [1500,3500])test('complete fallback boundary '+size+' is preserved exactly',async t=>{
  t.mock.method(console,'info',()=>{});
  const original=text(size),api=responses(original);
  assert.equal(await writeLyrics(input,{},api.request,2),original);
  assert.equal(api.sent.length,2);
});
test('a later incomplete response cannot replace a complete candidate',async t=>{
  t.mock.method(console,'info',()=>{});
  const first=text(1900),api=responses(first,{finish_reason:'length',message:{content:'b'.repeat(2400)}});
  assert.equal(await writeLyrics(input,{},api.request,2),first);
});
for(const size of [1499,3501,5001])test('unsafe generated length '+size+' is rejected rather than sliced',async()=>{
  const api=responses(text(size));
  await assert.rejects(writeLyrics(input,{},api.request,2),error=>{
    assert.equal(error.message,'lyrics_length');
    assert.deepEqual(error.lyricsDiagnostic,{attempts:2,characters:size,finishReason:'stop'});
    return true;
  });
  assert.equal(api.sent.length,2);
});
for(const finish_reason of ['length','content_filter','tool_calls'])test('unfinished response '+finish_reason+' is never accepted at a valid length',async()=>{
  const api=responses({finish_reason,message:{content:text(2300)}});
  await assert.rejects(writeLyrics(input,{},api.request,2),error=>{
    assert.equal(error.message,'lyrics_incomplete');
    assert.equal(error.lyricsDiagnostic.finishReason,finish_reason);
    return true;
  });
});
test('empty responses have their own failure reason',async()=>{
  const api=responses('');
  await assert.rejects(writeLyrics(input,{},api.request,2),error=>{
    assert.equal(error.message,'lyrics');
    assert.equal(error.lyricsDiagnostic.characters,0);
    return true;
  });
});
test('duet role validation is required for both preferred and fallback lengths',async t=>{
  t.mock.method(console,'info',()=>{});
  for(const size of [1900,2300]){
    const invalid=duet(size).replace('Male Solo','Female Solo');
    assert.equal(validDuet(invalid),false);
    const api=responses(invalid);
    await assert.rejects(writeLyrics({...input,vocal:'duet'},{},api.request,2),/lyrics_duet/);
    assert.match(api.sent[1].messages.at(-1).content,/A, B és A\+B/);
  }
  const valid=duet(1900),api=responses(valid);
  assert.ok(validDuet(valid));
  assert.equal(await writeLyrics({...input,vocal:'duet'},{},api.request,2),valid);
});
test('English corrections keep the language and original brief',async()=>{
  const api=responses(text(100),text(2300));
  await writeLyrics({...input,ui_language:'en'},{},api.request,2);
  assert.match(api.sent[1].messages.at(-1).content,/previous version contained 100 characters/);
  assert.match(api.sent[1].messages.at(-1).content,/Preserve the requested details/);
  assert.doesNotMatch(api.sent[1].messages.at(-1).content,/Az előző|Dolgozd át/);
  assert.equal(api.sent[1].messages[1].content,api.sent[0].messages[1].content);
});

for(const scope of ['Owner','Customer'])test(scope+' fallback uses one slot and preserves the two-version limit',async t=>{
  t.mock.method(console,'info',()=>{});
  const api=responses(text(1900));
  const {req,res,budget}=budgetSetup(t,scope,body=>writeLyrics(body,{},api.request,2));
  await budget.generate(req,res);
  assert.equal(res.body.remaining,1);assert.equal(api.sent.length,2);
  await budget.generate(req,res);
  assert.equal(res.body.remaining,0);assert.equal(api.sent.length,4);
  await budget.generate(req,res);
  assert.equal(res.code,429);assert.equal(api.sent.length,4);
});
for(const [reason,code,needle] of [
  ['lyrics_length','length','hosszát'],
  ['lyrics_incomplete','incomplete','teljes egészében'],
  ['lyrics_duet','duet','szólamait']
])for(const language of ['hu','en'])test(reason+' returns a safe '+language+' explanation without using a slot',async t=>{
  const logs=[];t.mock.method(console,'warn',(...args)=>logs.push(args));
  const error=Object.assign(Error(reason),{lyricsDiagnostic:{attempts:2,characters:2300,finishReason:'stop',lyrics:'PRIVATE_STORY',apiKey:'PRIVATE_KEY'}});
  const {req,res,budget}=budgetSetup(t,'Customer',async()=>{throw error;});
  req.body.ui_language=language;
  await budget.generate(req,res);
  assert.equal(res.code,502);assert.equal(res.body.error,code);
  assert.match(res.body.message,language==='en'?/failed request did not use a lyrics version/:/nem fogyasztott el szövegváltozatot/);
  if(language==='hu')assert.ok(res.body.message.includes(needle));
  assert.equal(budget.info(req,res).remaining,2);
  const logged=logs.flat().join(' ');
  assert.match(logged,/"characters":2300/);assert.match(logged,/"attempts":2/);
  assert.doesNotMatch(logged,/PRIVATE_STORY|PRIVATE_KEY/);
  assert.doesNotMatch(JSON.stringify(res.body),/PRIVATE_STORY|PRIVATE_KEY|lyricsDiagnostic/);
});
test('unexpected errors and diagnostic values never expose provider details',async t=>{
  const logs=[];t.mock.method(console,'warn',(...args)=>logs.push(args));
  const error=Object.assign(Error('PRIVATE_PROVIDER_KEY'),{lyricsDiagnostic:{attempts:'PRIVATE_KEY',characters:'PRIVATE_STORY',finishReason:'PRIVATE_DETAILS'}});
  const {req,res,budget}=budgetSetup(t,'Customer',async()=>{throw error;});
  await budget.generate(req,res);
  assert.equal(res.body.error,'unavailable');assert.equal(budget.info(req,res).remaining,2);
  assert.doesNotMatch(logs.flat().join(' ')+JSON.stringify(res.body),/PRIVATE_/);
});

for(const name of ['instant','english','studio'])test(name+' editor displays the server explanation and supports old responses',async()=>{
  let html=fs.readFileSync(new URL('../'+(name==='english'?'instant':name)+'.html',import.meta.url),'utf8');
  if(name==='english')html=englishTemplate(html);
  const start=html.indexOf('async function generateText('),end=html.indexOf('async function freshStart(',start);
  assert(start>=0&&end>start);
  let result={error:'incomplete',message:name==='english'?'The lyrics could not be completed. Please try again.':'A dalszöveg nem készült el teljes egészében. Próbáld újra.'};
  const ctx={english:name==='english',budget:{draft:'test',remaining:2},syncBudget:async()=>true,staleMessage:'stale',fetch:async()=>({ok:false,status:502,json:async()=>result})};
  vm.runInNewContext(html.slice(start,end),ctx);
  await assert.rejects(ctx.generateText(input),error=>error.studioMessage===result.message);
  assert.equal(ctx.budget.remaining,2);
  result={error:'unavailable'};
  await assert.rejects(ctx.generateText(input),error=>typeof error.studioMessage==='string'&&error.studioMessage.length>10);
});
