import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {manualOrderEmails} from '../manualOrderEmails.js';
const order={email:'buyer@example.com',package:'basic',invoice_name:'Béla <X>',invoice_address:'1111 Budapest Minta 2.',__wheel:20};
const run=o=>manualOrderEmails({o,orderCode:'1234567890123456',expectedAmount:6000,adminEmail:'admin@example.com',escapeHtml:s=>s.replaceAll('<','&lt;')});
for(const ui_language of ['hu','en'])test('manual paid confirmation '+ui_language,()=>{
 const jobs=run({...order,ui_language});
 assert.equal(jobs.length,2);
 const [client,owner]=jobs;
 assert.equal(client.to,order.email);
 assert.match(client.html,ui_language==='hu'?/legkésőbb a daloddal/:/invoice no later/);
 assert.doesNotMatch(client.html,/NAV|Budapest|Béla/);
 assert.equal(owner.to,'admin@example.com');
 assert.match(owner.html,/Béla &lt;X>/);
 assert.match(owner.html,/1111 Budapest/);
 assert.match(owner.html,/NAV Online Számlázó/);
 for(const job of jobs){
   assert.match(job.html,/6000/);assert.match(job.html,/1234567890123456/);assert.ok(!job.attachments);
 }
});
test('old checkout without billing fields still sends confirmation and alerts owner',()=>{
 const jobs=run({email:order.email});
 assert.equal(jobs.length,2);assert.match(jobs[1].html,/Hiányos/);
});
test('standard payment success queues mail without invoicing',()=>{
 const source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8').split('app.get("/api/payment/success"')[1].split('app.get("/api/payment/fail"')[0];
 assert.match(source,/if \(!verification.ok\)[\s\S]*manualOrderEmails[\s\S]*premium\.confirm\(orderCode,transactionId,jobs\)/);
 assert.doesNotMatch(source,/generateInvoicePDF|getNextInvoiceNumber|attachments:/);
});
test('customer invoice deadline follows standard delivery option',()=>{
 for(const [delivery_extra,h] of [['0',48],['3000',24],['6500',6]]){
   assert.ok(run({...order,delivery_extra})[0].html.includes(h+' órán belül'));
   assert.ok(run({...order,delivery_extra,ui_language:'en'})[0].html.includes(h+' hours'));
 }
});
