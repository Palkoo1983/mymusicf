(() => {
  const box = document.getElementById('song-finder');
  const heading = box.querySelector('h2');
  const opener = document.getElementById('open-song-finder');
  const close = box.querySelector('.finder-close');
  const body = box.querySelector('.finder-body');
  const brief = document.querySelector('#orderForm [name="brief"]');
  const routes = [
    ['A páromnak', 'My partner', [
      ['Szeretlek – romantikus soul', 'I love you – romantic soul', 'Nem hétköznapi', 'qArc18RQkeg'],
      ['Veled tervezem a jövőt – modern pop', 'A future together – modern pop', 'Fogadom', 'KuaDqZKtxXs']]],
    ['A családomnak', 'My family', [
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
    if (group < 0) {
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
    const frame = element('iframe');
    frame.title = song[2];
    frame.src = 'https://www.youtube-nocookie.com/embed/' + song[3] + '?playsinline=1&rel=0';
    frame.allow = 'autoplay; encrypted-media; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    const external = element('a', 'YouTube ↗');
    external.href = 'https://www.youtube.com/watch?v=' + song[3];
    external.target = '_blank';
    external.rel = 'noopener';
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
    body.append(frame, external, label, order);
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
  });
  opener.onclick = openFinder;
  let lastLocale = locale();
  new MutationObserver(() => {
    const currentLocale = locale();
    if (currentLocale === lastLocale) return;
    lastLocale = currentLocale;
    if (box.open) render();
    else opener.textContent = locale() ? 'Find a gift song' : 'Dalajánló megnyitása';
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  if (!location.hash && !location.search) openFinder();
  else if (!location.hash && !new URLSearchParams(location.search).has('s') &&
    Array.from(new URLSearchParams(location.search).keys()).every(key => /^(utm_|fbclid$|gclid$|ttclid$)/.test(key))) openFinder();
})();