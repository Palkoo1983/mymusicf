import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkoutBillingInput,formatBillingAddress} from '../public/billingAddress.js';
import {normalizeInstant} from '../instantApi.js';
import {invoiceBuyer,normalizeOrderForPayment} from '../paymentSecurity.js';
import {englishTemplate} from '../studioEnglish.js';

const fields={billing_postcode:'1111',billing_city:'Mintahely',billing_street:'Példa utca 12/A. II/4.',billing_country:''};
const premium={package:'basic',invoice_name:'Minta Elek',email:'test@example.com',styles:'pop',brief:'a'.repeat(122),vocal:'female',consent:true,language:'hu'};
const studio={package:'instant',title:'Minta',buyer:'Minta Elek',email:'test@example.com',styles:'pop',vocal:'female',lyrics:'Szöveg',approved:true,consent:true};

test('both checkout paths format the same validated legacy address and override tampered address',()=>{
  const address='1111 Mintahely, Példa utca 12/A. II/4.';
  const p=normalizeOrderForPayment(checkoutBillingInput({...premium,...fields,invoice_address:'incorrect'}));
  const s=normalizeInstant(checkoutBillingInput({...studio,...fields,address:'incorrect'}));
  assert.equal(p.invoice_address,address);
  assert.equal(s.address,address);
  assert.equal(invoiceBuyer(p).buyerAddress,address);
  assert.equal(invoiceBuyer(s).buyerAddress,address);
  for(const order of [p,s])assert(!Object.keys(order).some(k=>k.startsWith('billing_')));
});
test('new payments reject postal-code-only input and incomplete or invalid structured addresses',()=>{
  for(const order of [premium,studio]){
    assert.throws(()=>checkoutBillingInput({...order,invoice_address:'4555',address:'4555'}),/teljes számlázási címet/);
    for(const bad of [{billing_city:''},{billing_street:'  '},{billing_city:'4555'},{billing_postcode:''},{billing_postcode:'AB123'},{billing_country:'123'},{billing_street:'user@example.com'},{billing_city:'A\nB'}]){
      assert.throws(()=>checkoutBillingInput({...order,...fields,...bad}),/teljes számlázási címet/);
    }
    assert.throws(()=>checkoutBillingInput({...order,...fields,ui_language:'en',billing_city:''}),/Enter your full billing address/);
  }
});
test('accept valid unusual domestic and international address conventions',()=>{
  for(const [data,expected] of [
    [{billing_postcode:' 1234 ',billing_city:' Mintahely ',billing_street:'Tanya 3',billing_country:'Hungary'},'1234 Mintahely, Tanya 3'],
    [{billing_city:'Mintahely',billing_street:'7',billing_postcode:'2222',billing_country:'HU'},'2222 Mintahely, 7'],
    [{billing_city:'Sampletown',billing_street:'Flat 5, 2 Sample Avenue',billing_postcode:'SW1A 0AA',billing_country:'United Kingdom'},'SW1A 0AA Sampletown, Flat 5, 2 Sample Avenue, United Kingdom'],
    [{billing_city:'Sample City',billing_street:'Sample Building 5',billing_postcode:'',billing_country:'Hong Kong'},'Sample City, Sample Building 5, Hong Kong'],
    [{billing_city:'Échantillon',billing_street:'Rue fictive 1',billing_postcode:'H1A 0A0',billing_country:'Canada'},'H1A 0A0 Échantillon, Rue fictive 1, Canada']
  ])assert.equal(formatBillingAddress(data),expected);
});
test('existing pending orders retain their invoice rendering; company invoice path preserved',()=>{
  const company=normalizeOrderForPayment(checkoutBillingInput({...premium,...fields,invoice_company:true,invoice_company_name:'Minta Kft.',invoice_vat_number:'12345678-1-42'}));
  assert.deepEqual(invoiceBuyer(company),{buyerName:'Minta Kft.',buyerAddress:'1111 Mintahely, Példa utca 12/A. II/4.',buyerVat:'12345678-1-42'});
  assert.equal(invoiceBuyer({...premium,invoice_address:'4555'}).buyerAddress,'4555');
  assert.equal(invoiceBuyer({...studio,address:'4555'}).buyerAddress,'4555');
});
test('both templates have split fields + localized billing labels and validate only on new checkout',()=>{
  const studioTemplate=readFileSync(new URL('../instant.html',import.meta.url),'utf8');
  const homepage=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  for(const html of [studioTemplate,homepage]){
    for(const k of ['postcode','city','street','country'])assert.match(html,new RegExp('name="billing_'+k+'"'));
    for(const token of ['postal-code','address-level2','address-line1','country-name'])assert.match(html,new RegExp('autocomplete="billing '+token+'"'));
  }
  assert.match(englishTemplate(studioTemplate),/City \/ locality/);
  assert.match(englishTemplate(studioTemplate),/Country \(only for addresses outside Hungary\)/);
  assert.match(studioTemplate,/billing_postcode'\)\.required=.*false/);
  const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
  const route=source.indexOf('app.post("/api/payment/create"');
  const billing=source.indexOf('checkoutBillingInput(req.body',route);
  const reserve=source.indexOf('reservation = ',route);
  const success=source.indexOf('app.get("/api/payment/success"');
  assert(route<billing&&billing<reserve&&reserve<success);
  assert.equal(source.indexOf('checkoutBillingInput(',success),-1);
});
test('no-wheel quote remains available for price mismatch validation',()=>{
  assert.equal(normalizeInstant({...studio,address:'1111 Mintahely, Minta utca 1',quotedTotal:1234}).quotedTotal,1234);
});
