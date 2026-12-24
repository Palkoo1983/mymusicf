// EnZenem: Megrendelés -> /api/payment/create (VPOS test-ready version)
(function(){
  window.NB_NOTIFY_SOURCE = 'generate';
  let IN_FLIGHT = false;
  const form = document.getElementById('orderForm');
  if(!form) return;
  const countryField=form.elements.namedItem('billing_country'), postcodeField=form.elements.namedItem('billing_postcode');
  function syncPostcode(){ if(countryField&&postcodeField)postcodeField.required=!countryField.value.trim(); }
  countryField?.addEventListener('input',syncPostcode);
  countryField?.addEventListener('change',syncPostcode);
  form.addEventListener('reset',()=>setTimeout(syncPostcode,0));
  window.addEventListener('pageshow',syncPostcode);
  syncPostcode();

  // Inline feedback banner
  let feedback = document.getElementById('order-feedback');
  if(!feedback){
    feedback = document.createElement('div');
    feedback.id = 'order-feedback';
    feedback.setAttribute('aria-live','polite');
    feedback.style.margin = '12px 0';
    feedback.style.padding = '10px 12px';
    feedback.style.borderRadius = '10px';
    feedback.style.fontWeight = '600';
    feedback.style.display = 'none';
    const payNote = document.querySelector('p.note');
    if(payNote && payNote.parentNode){
      payNote.parentNode.insertBefore(feedback, payNote.nextSibling);
    } else {
      form.parentNode.insertBefore(feedback, form.nextSibling);
    }
  }

  function showFeedback(text, ok=true){
    feedback.textContent = text;
    feedback.style.display = 'block';
    feedback.style.background = ok ? '#e6ffed' : '#ffecec';
    feedback.style.border = '1px solid ' + (ok ? '#21a353' : '#d33');
    feedback.style.color = ok ? '#0b6b2b' : '#8a1f1f';
  }

  async function postJSON(url, data){
    const r = await fetch(url, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify(data)
    });
    const ct = r.headers.get('content-type') || '';
    const payload = ct.includes('application/json')
      ? await r.json().catch(()=>({}))
      : await r.text().catch(()=>'');
    if (payload?.code === 'DRAW_INVALID') { window.EnzWheel?.forget(); return { expired:true }; }
    if (payload?.code === 'PRICE_CHANGED') return { priceChanged:true };
    if(!r.ok) throw new Error(typeof payload === 'string' ? payload : (payload.message || payload.error || 'Request failed'));
    return payload || {};
  }

 // 🔹 Új fizetési folyamat – admin e-mail + VPOS indítás
form.addEventListener('submit', async (e) => {
  const alreadyPrevented = e.defaultPrevented;
  e.preventDefault();
  if (alreadyPrevented || IN_FLIGHT || !form.reportValidity()) return;
  const briefLength = (form.querySelector('[name=brief]')?.value || '').trim().length;
  if (briefLength < 120 || briefLength > 4000) {
    showFeedback('A leírás hossza 120 és 4000 karakter között lehet.', false);
    return;
  }
  IN_FLIGHT = true;
  const uiLanguage = window.EnzI18n?.getLanguage() || 'hu';
  let billing, invoiceAddress;
  try {
    const {readBillingFields,formatBillingAddress} = await import('/billingAddress.js?v=1');
    billing = readBillingFields(form);
    invoiceAddress = formatBillingAddress(billing,300,uiLanguage);
  } catch (error) {
    IN_FLIGHT = false;
    showFeedback(error.message, false);
    return;
  }

  const fd = new FormData(form);
  const data = {
    ui_language: uiLanguage,
    title: (fd.get('title') || '').toString(),
    _hp: (fd.get('_hp') || '').toString(),
    email: (form.querySelector('[name=email]') || {}).value || '',
    styles: (fd.get('styles') || '').toString(),
    style: (fd.get('styles') || '').toString(),
    vocal: (form.querySelector('[name=vocal]') || {}).value || '',
    language: (form.querySelector('[name=language]') || {}).value || '',
    brief: (form.querySelector('[name=brief]') || {}).value || '',
    consent: !!(form.querySelector('[name=consent]') || {}).checked,
    package: (fd.get('package') || 'basic').toString(),
    delivery_label: (form.querySelector('[name=delivery_label]') || {}).value || '',
    delivery_extra: (form.querySelector('[name=delivery_extra]') || {}).value || '0',
    invoice_name: fd.get('invoice_name') || '',
  invoice_company: !!(form.querySelector('[name=invoice_company]') || {}).checked,
  invoice_company_name: (form.querySelector('[name=invoice_company_name]') || {}).value || '',
  invoice_vat_number: (form.querySelector('[name=invoice_vat_number]') || {}).value || '',
  invoice_address: invoiceAddress,
  ...billing
  };

  const wheel = window.EnzWheel;
  if (!wheel || !window.enzFullPrice || !wheel.attach(data,window.enzFullPrice())) {
    IN_FLIGHT = false;
    showFeedback(wheel?.spinning ? 'Várd meg a pörgetés végét.' : 'Ellenőrizd újra az árat. Fizetés nem indult.',false);
    return;
  }
  const submitBtn = form.querySelector('button[type=submit], [type=submit]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.dataset.prevText = submitBtn.textContent;
    submitBtn.textContent = 'Fizetés indítása...';
  }

  showFeedback('Kapcsolódás a fizetési rendszerhez...', true);

  try {
    
    // 🟢 2️⃣ Fizetési folyamat indítása
  const res = await postJSON('/api/payment/create', data);

if (res.priceChanged) {
  showFeedback(document.documentElement.lang==='en'?'The price has changed. Reload the page; no payment was started.':'Az ár megváltozott. Frissítsd az oldalt! Fizetés nem indult.',false);
} else if (res.expired || data.quotedTotal !== res.total) {
  showFeedback('A kedvezmény már nem érvényes. Fizetés nem indult. Ellenőrizd az árat!',false);
} else if (res.payUrl) {
  showFeedback('Átirányítás a fizetési oldalra...', true);
  if(data.wheelToken)window.EnzWheel.forget(data.wheelToken);
  window.location.href = res.payUrl;
} else {
  showFeedback('Nem sikerült elindítani a fizetést.', false);
}


  } catch (err) {
    console.error('VPOS create failed:', err);
    showFeedback(/^(Add meg a (teljes számlázási|cég adószámát)|Enter your full billing address)/.test(err.message) ? err.message : 'Hiba történt a fizetés indításakor.', false);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      window.dispatchEvent(new Event('wheel-change'));
    }
    IN_FLIGHT = false;
  }
});
})();

