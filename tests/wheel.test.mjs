import test from 'node:test';
import assert from 'node:assert/strict';
import {spin,reserve,revoke,checkoutAmount,sectors,storedCheckoutAmount,priceVersion,quoteError,studioPrice} from '../wheel.js';
import {PACKAGE_PRICES,DELIVERY_OPTIONS,validateVivaTransaction} from '../paymentSecurity.js';

test('12 equal sectors',()=>{
  assert.deepEqual([5,10,20].map(n=>sectors.filter(x=>x===n).length),[9,2,1]);
});
test('all packages, delivery fees and Viva amounts',()=>{
  for (const [pkg,base] of Object.entries(PACKAGE_PRICES))
    for (const extra of Object.keys(DELIVERY_OPTIONS))
      for (const percent of [0,5,10,20]) {
        const amount=checkoutAmount({package:pkg,delivery_extra:extra},percent);
        assert.equal(amount,(base+Number(extra))*(100-percent)/100);
        const info={orderCode:'1234567890123456', transactionId:'00000000-0000-0000-0000-000000000001',expectedAmount:amount};
        const tx={orderCode:info.orderCode,statusId:'F',amount,currencyCode:348};
        assert.ok(validateVivaTransaction(tx,info).ok);
        assert.equal(validateVivaTransaction({...tx,amount:amount-1},info).ok,false);
      }
});
test('server controls amount, locks pending draw, rejects replay and cancellation',()=>{
  const base={package:'basic',__wheel:20,percent:20,amount:1};
  assert.equal(reserve({...base}).total,9000);
  const a=spin(), b=spin();
  const data={...base,wheelToken:a.token,quotedTotal:9000*(100-a.percent)/100};
  assert.equal(reserve({...data,quotedTotal:1}),null);
  const first=reserve({...data});
  assert.equal(first.total,data.quotedTotal);
  assert.equal(reserve({...data}),null);
  first.release();
  reserve({...data}).commit();
  assert.equal(reserve({...data}),null);
  revoke(b.token);
  assert.equal(reserve({...base,wheelToken:b.token,quotedTotal:9000*(100-b.percent)/100}),null);
});
test('expired draw cannot start checkout',()=>{
  const d=spin(),now=Date.now;
  try {
    Date.now=()=>now()+d.ttl+1;
    assert.equal(reserve({package:'basic',wheelToken:d.token,quotedTotal:9000*(100-d.percent)/100}),null);
  } finally { Date.now=now; revoke(d.token); }
});

import {normalizeInstant,musicBody} from '../instantApi.js';
import {engine,checkout} from '../instant.js';
import {englishTemplate} from '../studioEnglish.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('Studio: wheel survives reload, bank verification uses discounted price and retry keeps amount',async()=>{
 const store=new Map();
 let time=Date.now();
 function page(){
   const window={addEventListener(){},dispatchEvent(){}};
   vm.runInNewContext(readFileSync(new URL('../public/wheel-state.js',import.meta.url),'utf8'),{window,Event,Date:{now:()=>time},setTimeout(){},clearTimeout(){},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}});
   return window.EnzWheel;
 }
 const a=spin();page().save({...a,until:time+a.ttl});
 time+=1799000;
 const w=page(),req={package:'instant',ui_language:'en',title:'Song',styles:'pop',lyrics:'On 18 May',email:'a@example.org',buyer:'Mock Test',address:'Test street 1',approved:true,consent:true,vocal:'female'};
 assert.ok(w.attach(req,4200));assert.equal(w.percent,a.percent);
 const song=normalizeInstant(req);
 assert.equal(musicBody(song,'').lyrics,'On 18 May');
 const deal=checkout(song,true);
 assert.equal(deal.total,4200*(100-a.percent)/100);
 assert.equal(reserve({package:'basic',wheelToken:a.token,quotedTotal:w.quote(9000)}),null);
 const id='1234567890123456',tx='aaaaaaaa-1234-5678-abcd-012345678901';
 let row;const db={read:()=>row,put:x=>row=x};
 const jobs=engine(db,{start:async()=>'task',status:async()=>false},async opt=>validateVivaTransaction({orderCode:id,statusId:'F',amount:deal.total,currencyCode:348},opt),async()=>{});
 jobs.create(id,song,null,deal.percent);deal.commit();
 assert.ok(await jobs.paid(id,tx));await jobs.tick(id);
 assert.ok(jobs.retry(id,row.token,row.retryKey));assert.equal(row.amount,deal.total);
 assert.equal(checkout(normalizeInstant(req),true),null);
 time+=1001;assert.equal(page().percent,0);
});
test('both language templates compile with translated checkout and return links',()=>{
 const hu=readFileSync(new URL('../instant.html',import.meta.url),'utf8');
 const en=englishTemplate(hu);
 for(const page of [hu,en])new Function(page.split('<script>')[1].split('</script>')[0]);
 assert.match(en,/Back to home/);assert.match(en,/What kind of song/);assert.match(en,/Billing name/);
 assert.match(en,/Order and pay/);assert.match(en,/aszf.html#studio-en/);assert.match(hu,/Vissza a főoldalra/);
});
test('discount table for both categories',()=>{
 for(const [pct,studio,premium] of [[5,3990,8550],[10,3780,8100],[20,3360,7200]]){
   assert.equal(checkoutAmount({package:'instant'},pct),studio);
   assert.equal(checkoutAmount({package:'basic'},pct),premium);
 }
});

test('old held order uses persisted old price or new server-only version; new price quotes cannot select a legacy price',()=>{
  const premium={package:'basic',delivery_extra:'3000'};
  assert.equal(storedCheckoutAmount(premium,5,undefined),9975);
  assert.equal(storedCheckoutAmount(premium,5,priceVersion),11400);
  assert.equal(storedCheckoutAmount({package:'instant'},5,undefined),3325);
  assert.equal(storedCheckoutAmount({package:'instant'},5,priceVersion),3990);
  assert.throws(()=>storedCheckoutAmount(premium,5,'forged'));
  assert.equal(quoteError({...premium,quotedTotal:10500,__price_version:'legacy'}),'PRICE_CHANGED');
  assert.equal(quoteError({...premium}),'PRICE_CHANGED');
  assert.equal(quoteError({...premium,quotedTotal:12000}),null);
  const a=spin();
  try{
    assert.equal(quoteError({...premium,wheelToken:a.token,quotedTotal:Math.round(10500*(100-a.percent)/100)}),'PRICE_CHANGED');
    assert.equal(quoteError({...premium,wheelToken:a.token,quotedTotal:Math.round(12000*(100-a.percent)/100)}),null);
    assert.ok(reserve({...premium,wheelToken:a.token,quotedTotal:Math.round(12000*(100-a.percent)/100)}));
  } finally {revoke(a.token);}
});
test('Studio legacy pending order, then paid retry, retain pre-rollout discounted amount',async()=>{
 const id='1234567890123456',tx='aaaaaaaa-1234-5678-abcd-012345678901';
 let row={id,song:{title:'Old ticket',vocal:'female',lyrics:'Test'},token:'x',state:'waiting',amount:3325,percent:5,created:1};
 const db={read:()=>row,put:x=>row=x};
 const jobs=engine(db,{start:async()=>'task',status:async()=>false},async opt=>validateVivaTransaction({orderCode:id,statusId:'F',amount:3325,currencyCode:348},opt),async()=>{});
 assert.ok(await jobs.paid(id,tx));
 await jobs.tick(id);
 assert.equal(row.state,'retryable');
 assert.ok(jobs.retry(id,row.token,row.retryKey));
 assert.equal(row.amount,3325);
 assert.equal(row.priceVersion,undefined);
 assert.ok(await jobs.paid(id,tx));
});
