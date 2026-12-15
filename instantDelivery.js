import fs from 'node:fs';
import path from 'node:path';
import {save} from './orders.js';

function file(root,row){
  if(!/^\d{16}$/.test(row.id)||!row.transactionId||row.state==='waiting'||!row.paidAt)throw Error('unpaid');
  return path.join(root,'instant','invoice-'+row.id+'.json');
}
export function readInvoice(root,row){
  const name=file(root,row);
  if(!fs.existsSync(name))return null;
  const data=JSON.parse(fs.readFileSync(name,'utf8'));
  if(data.tx!==row.transactionId||data.amount!==row.amount||!data.pdf)throw Error('invoice mismatch');
  return {filename:data.invoiceNo+'.pdf',content:Buffer.from(data.pdf,'base64')};
}
export function delivery({root,issue,send,escape}){
  const pending=new Map();
  async function prepare(row){
    const cached=readInvoice(root,row);
    if(cached)return cached;
    const {buffer,invoiceNo}=await issue({mode:'live',total:row.amount,order:{...row.song,instantId:row.id}});
    if(!invoiceNo||buffer.toString('ascii',0,5)!=='%PDF-')throw Error('invoice');
    save(file(root,row),{invoiceNo,tx:row.transactionId,amount:row.amount,pdf:buffer.toString('base64')});
    return readInvoice(root,row);
  }
  return async function notify(row,kind){
    file(root,row);
    const owner=kind==='owner'||kind==='attention';
    const subject={attention:'Fizetett rendelés · Ellenőrzés szükséges',retryable:'A dalod díjmentesen újraindítható',owner:'Számlamásolat · Azonnali dalkészítés',confirmed:'Sikeres fizetés · Számla',ready:'Elkészült a dalod!',review:'A dalod elkészítése több időt igényel'}[kind];
    const attachments=[];
    if(kind==='owner'||kind==='confirmed'){
      if(!pending.has(row.id))pending.set(row.id,prepare(row).finally(()=>pending.delete(row.id)));
      attachments.push(await pending.get(row.id));
    }
    const url='https://www.enzenem.hu/azonnali#'+row.id+'.'+row.token;
    const until=new Date((row.downloadStart||row.paidAt)+14*86400000).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'});
    const html='<h2>'+subject+'</h2><p>'+escape(row.song.title)+' · '+row.amount+' Ft</p><p>Rendelésszám: '+row.id+'</p>'+
      (kind==='attention'?'<p>Az automatikus teljesítés elakadt. Ellenőrizd a rendelést, mielőtt új dalt indítasz. A vásárló már fizetett.</p>':
       owner?'<p>Vásárló: '+escape(row.song.email)+'</p><p>Automatikus rendelés. A számlamásolatot csatoltuk.</p>':
      (kind==='confirmed'?'<p>A számládat csatoltuk. Amint elkészült a dalod, értesítünk.</p>':
       kind==='ready'?'<p>A daloldalon megtalálod a letöltéseket és a számládat. A zene letöltési határideje magyar idő szerint: '+until+'</p>':
       kind==='retryable'?'<p>A rendelésed még nem teljes. A saját daloldaladon újabb fizetés nélkül próbálkozhatsz. Ha a hiba ismétlődik, írj az info@enzenem.hu címre.</p>':
       '<p>Utánanézünk a rendelésednek. Nem kell újra fizetned.</p>')+
       '<p><a href="'+url+'">Saját daloldalam megnyitása</a></p><p>Ezt a személyes linket ne oszd meg másokkal.</p>');
    const sent=await send({to:owner?'info@enzenem.hu':row.song.email,subject:'EnZenem – '+subject+' · '+row.id,html,attachments});
    if(!sent||sent.simulated||sent.skipped)throw Error('mail');
  };
}
