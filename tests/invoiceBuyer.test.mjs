import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceBuyer,normalizeOrderForPayment} from '../paymentSecurity.js';
import fs from 'node:fs';
const name='Minta Éva',address='1111 Budapest, Minta utca 1.';
test('same buyer details for studio and standard orders',()=>{
 const standard=normalizeOrderForPayment({invoice_name:name,invoice_address:address,email:'test@example.com',package:'basic',styles:'pop',brief:'a'.repeat(122),vocal:'female',consent:true,language:'hu'});
 const expected={buyerName:name,buyerAddress:address,buyerVat:''};
 assert.deepEqual(invoiceBuyer(standard),expected);
 assert.deepEqual(invoiceBuyer({package:'instant',buyer:name,address}),expected);
});
test('reject missing data and email substitutes before checkout',()=>{
 for(const bad of [{},{invoice_name:name},{invoice_name:'test@example.com',invoice_address:address},{invoice_name:name,invoice_address:'test@example.com'}])assert.throws(()=>invoiceBuyer(bad));
 const s=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
 assert.doesNotMatch(s,/generateInvoicePDF|getAndIncrementInvoiceSeq|getNextInvoiceNumber/);
 assert.match(s,/invoiceBuyer\(data\)/);
 assert.doesNotMatch(s,/ÁFA tartalma 0%/i);
});
test('business billing uses its own data',()=>{
 const company={invoice_company:true,invoice_company_name:'Minta Kft.',invoice_address:address};
 assert.throws(()=>invoiceBuyer(company));
 assert.equal(invoiceBuyer({...company,invoice_vat_number:'12345678-1-42'}).buyerName,'Minta Kft.');
});