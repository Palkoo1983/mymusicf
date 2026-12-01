(() => {
  const box = document.getElementById('song-finder');
  const summary = box.querySelector('summary');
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
  function selectField(label, items, selected, change) {
    const field = element('label', label);
    const select = element('select');
    select.add(new Option(locale() ? 'Choose…' : 'Válassz…', '-1'));
    items.forEach((item, index) => select.add(new Option(item[locale()], String(index))));
    select.value = String(selected);
    select.onchange = () => change(Number(select.value));
    field.append(select);
    body.append(field);
    return select;
  }
  function render() {
    const en = locale();
    summary.textContent = en ? 'Who would you give a song to? Listen to an example' : 'Kinek adnál egy dalt? Hallgass bele!';
    body.replaceChildren();
    selectField(en ? 'Who is it for?' : 'Kinek szánod?', routes, group, index => {
      group = index;
      choice = group >= 0 && routes[group][2].length === 1 ? 0 : -1;
      render();
      (body.querySelectorAll('select')[1] || body.querySelector('h3') || body.querySelector('select')).focus();
    });
    if (group < 0) return;
    const songs = routes[group][2];
    if (songs.length > 1) selectField(en ? 'What would you like to say?' : 'Mit szeretnél elmondani vele?', songs, choice, index => {
      choice = index;
      render();
      (body.querySelector('h3') || body.querySelectorAll('select')[1]).focus();
    });
    if (choice < 0) return;
    const song = songs[choice];
    const title = element('h3', song[2]);
    title.tabIndex = -1;
    const play = element('button', en ? 'Play this song' : 'Belehallgatok');
    play.type = 'button';
    play.onclick = () => {
      const frame = element('iframe');
      frame.title = song[2];
      frame.src = 'https://www.youtube-nocookie.com/embed/' + song[3] + '?autoplay=1&playsinline=1&rel=0';
      frame.allow = 'autoplay; encrypted-media; fullscreen';
      play.replaceWith(frame);
    };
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
    body.append(title, play, external, label, order);
  }
  box.addEventListener('toggle', () => { if (!box.open && body.querySelector('iframe')) render(); });
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  render();
})();