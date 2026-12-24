// Shared by both browser checkout forms and the pre-payment server validator.
// Only the existing single-line address is saved on the order.
const keys=['billing_postcode','billing_city','billing_street','billing_country'];
const hu=['','hu','hun','hungary','magyarorszag'];
const countryKey=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const validText=value=>!/[\x00-\x1f\x7f@<>]/u.test(value);

export function readBillingFields(form){
  return Object.fromEntries(keys.map(key=>[key,form.elements.namedItem(key)?.value??'']));
}

export function formatBillingAddress(input,max=300,lang='hu'){
  const errors={
    old:['Add meg a teljes számlázási címet. Töltsd újra az oldalt az új címmezőkhöz.','Enter your full billing address. Reload the page for the new address fields.'],
    postcode:['Add meg a teljes számlázási címet: magyar címnél négyjegyű irányítószám szükséges.','Enter your full billing address: Hungarian addresses need a four-digit postcode.'],
    city:['Add meg a teljes számlázási címet: írd be a települést.','Enter your full billing address: provide the city or locality.'],
    street:['Add meg a teljes számlázási címet: írd be az utcát, házszámot vagy az egyéb címadatot.','Enter your full billing address: provide the street, house number or other address details.'],
    invalid:['Add meg a teljes számlázási címet érvényes címadatokkal.','Enter your full billing address with valid address details.'],
    length:['Add meg a teljes számlázási címet rövidebben, a lényeges címadatok megtartásával.','Enter your full billing address more briefly, keeping all essential details.']
  };
  const error=key=>{throw Error(errors[key][lang==='en'?1:0]);};
  if(!keys.slice(0,3).every(key=>Object.hasOwn(input,key)))error('old');
  function value(key,maxLength){
    const v=input[key]??'';
    if(typeof v!=='string'||v.length>maxLength||!validText(v))error('invalid');
    return v.trim();
  }
  const postcode=value('billing_postcode',20);
  const city=value('billing_city',80);
  const street=value('billing_street',180);
  const country=value('billing_country',60);
  const domestic=hu.includes(countryKey(country));
  if(country&&!/\p{L}/u.test(country))error('invalid');
  if(domestic&&!/^\d{4}$/.test(postcode))error('postcode');
  if(postcode&&!/[\p{L}\p{N}]/u.test(postcode))error('invalid');
  if(!/\p{L}/u.test(city))error('city');
  if(!/[\p{L}\p{N}]/u.test(street))error('street');
  const address=[ [postcode,city].filter(Boolean).join(' '),street,!domestic?country:'' ].filter(Boolean).join(', ');
  if(address.length>max)error('length');
  return address;
}

// The untrusted browser's combined legacy address is never authoritative for new orders.
export function checkoutBillingInput(input){
  const instant=input.package==='instant';
  const address=formatBillingAddress(input,instant?180:300,input.ui_language);
  const {billing_postcode,billing_city,billing_street,billing_country,...order}=input;
  return {...order,[instant?'address':'invoice_address']:address};
}
