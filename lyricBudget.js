import {randomBytes} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {save} from './studioDisk.js';

const key=()=>randomBytes(24).toString('hex');
const valid=s=>typeof s==='string'&&/^[a-f0-9]{48}$/.test(s);
const lifetime=14*86400000;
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
      console.warn('[lyrics] failed',scope,/^(openai-\d{3}|lyrics_length|lyrics|field)$/.test(reason)?reason:'unavailable');
      return res.status(502).json({error:'unavailable'});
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
