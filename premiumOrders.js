import {records} from './orders.js';

const day=86400000;
export function premiumOrders(root, send, now=Date.now){
  const db=records(root,'premium');
  const busy=new Set();
  function stage(id,order){
    if(db.read(id))throw Error('Existing checkout');
    db.put({id,order,expires:now()+day});
  }
  function confirm(id,tx,jobs){
    const row=db.read(id);
    if(row?.tx===tx && tx)return false;
    if(!row?.order || !tx || !jobs.length)throw Error('Missing checkout or confirmation');
    db.put({id,tx,expires:now()+day,next:now(),attempt:0,
      jobs:jobs.map((job,i)=>({...job,idempotencyKey:'premium/'+id+'/'+i}))});
    return true;
  }
  async function processOne(id){
    if(busy.has(id))return;
    busy.add(id);
    try{
      const row=db.read(id);
      if(!row)return;
      if(row.expires<=now()){
        if(row.jobs?.length)console.error('[PREMIUM] Unsent mail, manual follow-up required',id);
        db.remove(id);
        return;
      }
      if(!row.jobs?.length || row.next>now())return;
      for(const job of [...row.jobs]){
        let sent;
        try{sent=await send(job);}catch{}
        if(sent?.id || sent?.messageId){
          row.jobs=row.jobs.filter(j=>j!==job);
          db.put(row);
        }
      }
      if(row.jobs.length){
        row.next=now()+Math.min(3600000,60000*2**row.attempt++);
        db.put(row);
        console.warn('[PREMIUM] Mail retry scheduled',id,row.attempt);
      }
    }catch(error){console.error('[PREMIUM] Queue error',id,error.code);}
    finally{busy.delete(id);}
  }
  async function drain(){
    try{for(const id of db.list())await processOne(id);}
    catch(error){console.error('[PREMIUM] Cannot read queue',error.code);}
  }
  return {stage,read:db.read,confirm,processOne,drain};
}
