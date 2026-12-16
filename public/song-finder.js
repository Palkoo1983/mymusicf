(() => {
  const box = document.getElementById('song-finder');
  const heading = box.querySelector('h2');
  const opener = document.getElementById('open-song-finder');
  const close = box.querySelector('.finder-close');
  const body = box.querySelector('.finder-body');
  const brief = document.querySelector('#orderForm [name="brief"]');
  const routes = [
    ['A páromnak', 'My partner', [
      ['A közös életünkről – Sírkő', 'Our life together – Sírkő', 'Sírkő', '/samples/sirko.mp4'],
      ['Egy szerelem kezdete – Bájoló', 'Falling in love – Bájoló', 'Bájoló – A város felett', '/samples/bajolo.mp4'],
      ['Szeretlek – romantikus soul', 'I love you – romantic soul', 'Nem hétköznapi', 'qArc18RQkeg'],
      ['Veled tervezem a jövőt – modern pop', 'A future together – modern pop', 'Fogadom', 'KuaDqZKtxXs']]],
    ['A családomnak', 'My family', [
      ['Anyának – Most én várlak haza', 'For Mum – Now I wait for you', 'Most én várlak haza', '/samples/anya.mp4'],
      ['Édesapám emlékére', 'In memory of my father', 'Édesapám emlékére', 'f_geI2Pgvuk'],
      ['Hiányzol, apa – Papa, hol vagy?', 'I miss you, Dad – Papa, hol vagy?', 'Papa, hol vagy?', 'VeQZxIyM2SU'],
      ['Anyukámnak, szívből', 'For my mum, from the heart', 'ANYA', 'csifqXs_Sz8'],
      ['A szüleimnek, akik hazavárnak', 'For my parents who welcome me home', 'Amíg hazavártok (Anya, Apa)', '8Tezfy3_roU'],
      ['A gyermekemnek', 'For my child', 'Gyermekem', 'IoTr3aPNJAI'],
      ['Karácsonyi meglepetésnek', 'A Christmas surprise', 'Amikor kialszik a csillagszóró', 'QBe5Gptx9uw']]],
    ['Az ünnepeltnek', 'The birthday celebrant', [
      ['Személyes születésnapi köszöntőnek', 'A personal birthday greeting', 'Dorka Zoli 59!', 'Ggoj6agE2Xk']]],
    ['A kutyámnak', 'My dog', [
      ['A négylábú családtagunkról szóljon', 'To celebrate our four-legged family member', 'Kaba, a kiskutyám', 'OUdl_AfU5K4']]]
  ];
  let group = -1;
  let choice = -1;
  let memory = '';
  let lastBrief = '';
  const locale = () => document.documentElement.lang === 'en' ? 1 : 0;
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function action(text, handler) {
    const button = element('button', text);
    button.type = 'button';
    button.onclick = handler;
    body.append(button);
    return button;
  }
  let draw=window.EnzWheel.current, wheelOpen = false, spinning = false, spent = false, failed = false, epoch = 0;
  const sectors = [20,5,5,5,10,5,5,5,10,5,5,5];
  const record = document.getElementById('record-wheel');
  const shortcut = document.getElementById('record-finder');
  function syncRecord() {
    if (!record || !shortcut) return;
    const en = locale();
    shortcut.textContent = en ? 'Find a song' : 'Dalajánló';
    record.disabled = spent && !draw;
    const label = draw ? (en ? 'Your discount: ' : 'Kedvezményed: ') + draw.percent + '%' :
      spent ? (en ? 'Spin ended' : 'Pörgetés lezárult') :
      spinning ? (en ? 'Spinning…' : 'Forog a kerék…') :
      (en ? 'Spin for 5–20% off' : 'Pörgess 5–20%-ért!');
    record.querySelector('#record-offer').textContent = label;
    record.title = draw ? validText(en) : (en ? 'Discount wheel' : 'Kedvezménykerék');
  }
  const change = () => {
    syncRecord();
    window.dispatchEvent(new Event('wheel-change'));
  };
  function validText(en) {
    const until = new Date(draw.until).toLocaleTimeString(en ? 'en-GB' : 'hu-HU',{hour:'2-digit',minute:'2-digit'});
    return en ? 'Studio and Premium · valid until '+until : 'Stúdió és Prémium · érvényes '+until+'-ig';
  }
  function forget(){window.EnzWheel.forget();}
  window.addEventListener('wheel-change',()=>{
    draw=window.EnzWheel.current;
    spent=!!draw;
    syncRecord();
    if(box.open&&!spinning)render();
  });
  async function startSpin(){
    wheelOpen = true;
    if (draw || spinning || spent) return showStep();
    const id = ++epoch, start = Date.now();
    window.EnzWheel.spinning=spinning = true; failed = false;
    syncRecord();
    showStep();
    try {
      const r = await fetch('/api/wheel/spin',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:window.AbortSignal?.timeout?.(12000)});
      if (!r.ok) throw Error();
      const result = await r.json();
      if (sectors[result.index] !== result.percent || !result.token) throw Error();
      if (id !== epoch) return;
      window.EnzWheel.save({...result,until:start+result.ttl});
      const disk = body.querySelector('.spin-disk');
      if (disk?.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const angle = 1800 - 30*result.index;
        const motion = disk.animate([{transform:'rotate(0deg)'},{transform:'rotate('+angle+'deg)'}],
          {duration:3350,easing:'cubic-bezier(.12,.65,.1,1)',fill:'forwards'});
        // A hidden or detached dialog must not block checkout.
        await Promise.race([motion.finished.catch(()=>{}),new Promise(resolve=>setTimeout(resolve,4000))]);
      }
      if (id !== epoch) return;
      draw=window.EnzWheel.current;
    } catch { if (id === epoch) failed = true; }
    finally {
      if (id === epoch) {
        window.EnzWheel.spinning=spinning = false;
        change();
        if (box.open && (wheelOpen || group<0)) showStep();
      }
    }
  }
  function wheelView(en) {
    heading.textContent = draw ? (en ? 'You won ' : 'Kedvezményed: ') + draw.percent + '%' :
      failed ? (en ? 'Spin unavailable' : 'A pörgetés most nem elérhető') : (en ? 'Spinning…' : 'Forog a szerencsekerék…');
    const wrap = element('div'), disk = element('div');
    wrap.className = 'prize-wheel'; disk.className = 'spin-disk';
    wrap.setAttribute('aria-hidden','true');
    sectors.forEach((v,i)=>{
      const label = element('span', v+'%');
      label.style.transform = 'rotate('+30*i+'deg)';
      disk.append(label);
    });
    if (draw) disk.style.transform = 'rotate('+(-30*draw.index)+'deg)';
    wrap.append(disk);body.append(wrap);
    if (draw){
      body.append(element('small', validText(en)));
      const buy = element('a', en ? 'Premium with discount' : 'Prémium kedvezménnyel');
      buy.className='bundle-cta';buy.href='#order';buy.onclick=()=>box.close();body.append(buy);
      const studio=element('a',en?'Studio with discount':'Stúdió kedvezménnyel');
      studio.className='bundle-cta';studio.href='/azonnali?lang='+(en?'en':'hu');body.append(studio);
    }
    if (!spinning) action(en ? 'Choose a song' : 'Dalt választok',()=>{wheelOpen=false;showStep();});
  }
  function showStep() {
    render();
    box.scrollTop = 0;
    heading.focus();
  }
  function render() {
    const en = locale();
    opener.textContent = en ? 'Find a gift song' : 'Dalajánló megnyitása';
    close.textContent = en ? 'Close ×' : 'Bezárás ×';
    body.replaceChildren();
    if (wheelOpen) return wheelView(en);
    if (group < 0) {
      const offer = action(draw ? (en ? 'Your discount: ' : 'Kedvezményed: ') + draw.percent + '%' :
        spent ? (en ? 'Spin ended' : 'A pörgetés lezárult') :
        (en ? 'Spin for 5–20% off' : 'Pörgess 5–20% kedvezményért!'), startSpin);
      offer.className = 'spin-offer';
      offer.disabled = spent && !draw;
      const terms = element('small', draw ? validText(en) : spent ? (en ? 'This spin has expired.' : 'Ez a kedvezmény már nem érvényes.') : en ?
        'One spin per visit. 9 × 5%, 2 × 10%, 1 × 20%. Valid for one Studio or Premium checkout within 30 minutes, even after reloading.' :
        'Látogatásonként egy pörgetés. 9 × 5%, 2 × 10%, 1 × 20%. Stúdió vagy Prémium rendelésre, egyszer, 30 percen belül. Frissítés után is megmarad.');
      terms.className = 'spin-terms';
      body.append(terms);
      heading.textContent = en ? 'Who would you give a song to?' : 'Kinek adnál egy dalt?';
      routes.forEach((route, index) => action(route[en], () => {
        group = index;
        choice = route[2].length === 1 ? 0 : -1;
        showStep();
      }));
      return;
    }
    const songs = routes[group][2];
    if (choice < 0) {
      heading.textContent = en ? 'What would you like to say?' : 'Mit szeretnél elmondani vele?';
      songs.forEach((song, index) => action(song[en], () => {
        choice = index;
        showStep();
      }));
      action(en ? 'Back' : 'Vissza', () => { group = -1; showStep(); });
      return;
    }
    const song = songs[choice];
    heading.textContent = song[2];
    const local = song[3].startsWith('/');
    const frame = element(local ? 'video' : 'iframe');
    const external = element('a', 'YouTube ↗');
    if (local) {
      frame.controls = true;
      frame.playsInline = true;
      frame.preload = 'none';
      frame.poster = song[3].replace('.mp4','.jpg');
      frame.setAttribute('aria-label', song[2]);
      frame.src = song[3];
    } else {
    frame.title = song[2];
    frame.src = 'https://www.youtube-nocookie.com/embed/' + song[3] + '?playsinline=1&rel=0';
    frame.allow = 'autoplay; encrypted-media; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    external.href = 'https://www.youtube.com/watch?v=' + song[3];
    external.target = '_blank';
    external.rel = 'noopener';
    }
    const label = element('label', en ? 'What should your own song be about? (optional)' : 'Miről szóljon a saját dalod? (opcionális)');
    const note = element('textarea');
    note.rows = 2;
    note.maxLength = brief.maxLength;
    note.value = memory;
    note.oninput = () => { memory = note.value; };
    label.append(note);
    const order = element('a', en ? 'Order my own song' : 'Saját dalt szeretnék');
    order.className = 'bundle-cta';
    order.href = '#order';
    order.dataset.jump = 'order';
    order.onclick = () => {
      box.close();
      const context = [routes[group][en], song[en], (en ? 'Reference song: ' : 'Mintadal: ') + song[2], memory.trim()].filter(Boolean).join('\n');
      const current = brief.value;
      const original = lastBrief && current.endsWith(lastBrief) ? current.slice(0, -lastBrief.length) : current;
      const append = (original ? '\n\n' : '') + context;
      if ((original + append).length <= brief.maxLength) {
        brief.value = original + append;
        lastBrief = append;
        brief.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };
    body.append(frame);
    if (!local) body.append(external);
    body.append(label, order);
    action(en ? 'Choose another song' : 'Másik dalt keresek', () => {
      group = choice = -1;
      showStep();
    });
  }
  function openFinder() {
    render();
    box.showModal();
    heading.focus();
  }
  close.onclick = () => box.close();
  box.addEventListener('close', () => {
    body.replaceChildren();
    group = choice = -1;
    wheelOpen = false;
  });
  opener.onclick = openFinder;
  if (shortcut) shortcut.onclick = openFinder;
  if (record) record.onclick = () => {
    if (draw && draw.until <= Date.now()) return forget();
    if (spent && !draw) return;
    if (!box.open) box.showModal();
    startSpin();
  };
  syncRecord();
  let lastLocale = locale();
  new MutationObserver(() => {
    const currentLocale = locale();
    if (currentLocale === lastLocale) return;
    lastLocale = currentLocale;
    syncRecord();
    if (box.open) render();
    else opener.textContent = locale() ? 'Find a gift song' : 'Dalajánló megnyitása';
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  if (window.history.state?.fromStudio) return;
  if (!location.hash && !location.search&&!draw) openFinder();
  else if (!draw&&!location.hash && !new URLSearchParams(location.search).has('s') &&
    Array.from(new URLSearchParams(location.search).keys()).every(key => /^(utm_|fbclid$|gclid$|ttclid$)/.test(key))) openFinder();
})();