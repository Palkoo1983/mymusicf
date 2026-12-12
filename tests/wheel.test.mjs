import test from 'node:test';
import assert from 'node:assert/strict';
import {spin,reserve,revoke,checkoutAmount,sectors} from '../wheel.js';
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
  assert.equal(reserve({...base}).total,7500);
  const a=spin(), b=spin();
  const data={...base,wheelToken:a.token,quotedTotal:7500*(100-a.percent)/100};
  assert.equal(reserve({...data,quotedTotal:1}),null);
  const first=reserve({...data});
  assert.equal(first.total,data.quotedTotal);
  assert.equal(reserve({...data}),null);
  first.release();
  reserve({...data}).commit();
  assert.equal(reserve({...data}),null);
  revoke(b.token);
  assert.equal(reserve({...base,wheelToken:b.token,quotedTotal:7500*(100-b.percent)/100}),null);
});
test('expired draw cannot start checkout',()=>{
  const d=spin(),now=Date.now;
  try {
    Date.now=()=>now()+d.ttl+1;
    assert.equal(reserve({package:'basic',wheelToken:d.token,quotedTotal:7500*(100-d.percent)/100}),null);
  } finally { Date.now=now; revoke(d.token); }
});
