import {randomBytes} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {save} from './studioDisk.js';

const key=()=>randomBytes(24).toString('hex');
const valid=s=>typeof s==='string'&&/^[a-f0-9]{48}$/.test(s);
const lifetime=14*86400000;
const finishReasons=new Set(['stop','length','content_filter','tool_calls','function_call','missing']);
const validationMessages={
  lyrics_length:['length','A dalszöveg hosszát most nem sikerült megfelelően beállítani.','The lyrics length could not be adjusted successfully.'],
  lyrics_incomplete:['incomplete','A dalszöveg most nem készült el teljes egészében.','The lyrics could not be completed this time.'],
  lyrics_duet:['duet','A duett szólamait most nem sikerült megfelelően elkülöníteni.','The duet vocal parts could not be separated correctly this time.'],
  lyrics:['unavailable','A dalszöveg most nem készült el.','The lyrics could not be created this time.']
};
export function lyricBudget(root,scope,write){
  const name='__Host-EnzDraft'+scope;
  const dir=path.join(root,'lyric-budget',scope);
  const file=id=>path.join(dir,id+'.json');
  const pending=new Map();
  function read(id){
    if(!valid(id))return null;
    try{
      const data=JSON.parse(fs.readFileSync(file(id),'utf8'));
      return Date.now()-data.start<lifetime?data:null;
    }catch(e){if(e.code==='ENOENT')return null;throw e;}
  }
  function browser(req){
    const id=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
    return valid(id)?id:null;
  }
  function info(req,res){
    let id=browser(req);
    if(!id){
      id=key();
      res.cookie(name,id,{httpOnly:true,secure:true,path:'/',sameSite:'lax',maxAge:30*86400000});
    }
    const row=read(id);
    const draft=row?.draft||id.slice(0,24);
    return {remaining:2-(row?.used||0),draft,busy:pending.get(id)===draft};
  }
  function reference(req){
    const id=req&&browser(req);
    if(id)return {id,draft:read(id)?.draft||id.slice(0,24)};
  }
  function complete(ref){
    if(!valid(ref?.id))return;
    const row=read(ref.id);
    if((row?.draft||ref.id.slice(0,24))!==ref.draft)return;
    save(file(ref.id),{draft:key(),used:0,start:Date.now()});
  }
  function restart(req,res){
    const ref=reference(req);
    if(!ref||req.body?.draft!==ref.draft)return res.status(409).json(info(req,res));
    complete(ref);
    return res.json(info(req,res));
  }
  async function generate(req,res){
    const id=browser(req),status=info(req,res);
    if(!id||status.draft!==req.body?.draft)return res.status(409).json(status);
    if(!status.remaining||status.busy)return res.status(429).json(status);
    pending.set(id,status.draft);
    try{
      const row=read(id)||{draft:status.draft,used:0,start:Date.now()};
      const lyrics=await write(req.body);
      if(reference(req).draft!==row.draft)return res.status(409).json(info(req,res));
      row.used++;
      save(file(id),row);
      return res.json({lyrics,remaining:2-row.used,draft:row.draft});
    }catch(error){
      const reason=String(error?.message||'');
      const diagnostic={},details=error?.lyricsDiagnostic;
      if(details&&typeof details==='object'){
        if(Number.isSafeInteger(details.attempts)&&details.attempts>=0&&details.attempts<=3)diagnostic.attempts=details.attempts;
        if(Number.isSafeInteger(details.characters)&&details.characters>=0&&details.characters<=100000)diagnostic.characters=details.characters;
        diagnostic.finishReason=finishReasons.has(details.finishReason)?details.finishReason:'other';
      }
      const safeReason=/^(openai-\d{3}|lyrics_length|lyrics_incomplete|lyrics_duet|lyrics|field)$/.test(reason)?reason:'unavailable';
      console.warn('[lyrics] failed',scope,safeReason,...(Object.keys(diagnostic).length?[JSON.stringify(diagnostic)]:[]));
      const english=req.body?.ui_language==='en';
      const validation=Object.hasOwn(validationMessages,reason)?validationMessages[reason]:null;
      const message=validation?validation[english?2:1]+(english?
        ' Please try again. This failed request did not use a lyrics version.':
        ' Próbáld újra. A sikertelen kérés nem fogyasztott el szövegváltozatot.'):
        (english?'The lyrics could not be created right now. Please try again later.':'Átmenetileg nem sikerült elkészíteni a dalszöveget. Próbáld újra később.');
      return res.status(502).json({error:validation?.[0]||'unavailable',message});
    }
    finally{if(pending.get(id)===status.draft)pending.delete(id);}
  }
  const clean=setInterval(()=>{
    try{
      if(fs.existsSync(dir))for(const f of fs.readdirSync(dir)){
        const id=f.slice(0,-5);
        if(f.endsWith('.json')&&valid(id)&&!read(id))fs.unlinkSync(file(id));
      }
    }catch{console.warn('[lyrics] cleanup pending');}
  },86400000);
  clean.unref();
  return {generate,restart,info,reference,complete};
}
