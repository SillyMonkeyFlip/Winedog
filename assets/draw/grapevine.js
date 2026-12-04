// WineDog Draw: Grapevine. A word-of-mouth drawing game: everyone writes something, the next person
// draws it, the next person describes that drawing, and so on. At the end the whole vine is revealed.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const L = W.Live;
  const G = (W.Grapevine = {});
  const el = L.el;
  const BW = 800, BH = 560;
  let pane, gate, room = null, active = false;
  let ui = {}, g = null, key = '', board = null, submitted = null;

  const ART = `<svg viewBox="0 0 120 90" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M14 18c18-8 30 6 46 0s28-10 46 2" stroke="#4d7c0f" stroke-width="4"/>
    <path d="M38 14c-6-8-16-6-18 2 8 2 14 2 18-2zM84 12c4-9 14-9 18-2-6 4-12 5-18 2z" fill="#65a30d" stroke="none"/>
    <g fill="#7c3aed" stroke="#5b21b6" stroke-width="1.5">
      <circle cx="30" cy="34" r="7"/><circle cx="42" cy="34" r="7"/><circle cx="36" cy="45" r="7"/><circle cx="36" cy="56" r="6"/></g>
    <g fill="#a855f7" stroke="#7e22ce" stroke-width="1.5">
      <circle cx="78" cy="30" r="7"/><circle cx="90" cy="31" r="7"/><circle cx="84" cy="42" r="7"/><circle cx="84" cy="53" r="6"/></g>
    <rect x="12" y="62" width="34" height="22" rx="6" fill="#fff" stroke="currentColor" stroke-width="2.5"/>
    <path d="M18 70h22M18 76h14" stroke="currentColor" stroke-width="2"/>
    <rect x="70" y="62" width="38" height="22" rx="4" fill="#fff" stroke="currentColor" stroke-width="2.5"/>
    <path d="M76 79c4-8 8-10 12-5s6 2 12-6" stroke="#e5484d" stroke-width="2.5"/>
    <path d="M50 73h14m-4-4 4 4-4 4" stroke="currentColor" stroke-width="2.5"/></svg>`;

  const IDEAS = ['a dog drinking fancy wine', 'a cat stuck in a tree', 'a pizza on vacation', 'a robot learning to dance',
    'a shark at the dentist', 'a ghost eating spaghetti', 'a frog king on a throne', 'a snowman at the beach',
    'a dinosaur riding a bike', 'a penguin in space', 'an angry cupcake', 'a wizard who lost his hat', 'grandma doing a kickflip',
    'a burger with legs running away', 'two snails having a race', 'a cow on the moon', 'a giant banana attacking a city',
    'a sad cloud raining on one guy', 'a spider knitting a sweater', 'a squirrel stealing a phone', 'a car made of cheese',
    'a fish walking a dog', 'a superhero afraid of bees', 'a haunted toaster', 'a monkey DJ', 'a bear at a sleepover',
    'an octopus juggling', 'a pirate who gets seasick', 'a cactus giving hugs', 'a volcano sneezing'];

  function showGate() {
    board?.destroy();
    board = null; room = null; g = null; key = '';
    gate = L.gate('grapevine', {
      title: 'Grapevine',
      art: ART,
      blurb: 'Pass a message down the vine with drawings. It never comes out the way it started.',
      steps: ['Everyone writes something silly', 'The next person draws it', 'The next person guesses what the drawing is', 'Keep passing, then watch the whole vine unfold'],
    }, enter);
    pane.replaceChildren(el('div', { class: 'sc lv lv-gv' }, gate));
    gate.tryRejoin();
  }

  function enter(r) {
    room = r;
    ui = {};
    ui.main = el('div', { class: 'gv-main' });
    ui.round = el('div', { class: 'gv-round' });
    ui.clock = el('div', { class: 'lv-clock', hidden: true });
    ui.chat = L.chatBox(room);
    ui.people = el('div', { class: 'lv-plist' });
    const side = el('aside', { class: 'sc-side lv-side' },
      el('section', { class: 'sc-panel' }, el('h3', { text: 'Players' }), ui.people),
      el('section', { class: 'sc-panel lv-grow-panel' }, el('h3', { text: 'Chat' }), ui.chat));
    const head = L.header(room, 'Grapevine', showGate);
    head.insertBefore(ui.round, head.querySelector('.lv-grow'));
    head.insertBefore(ui.clock, head.querySelector('.lv-grow'));
    pane.replaceChildren(el('div', { class: 'sc lv lv-gv' }, head, el('div', { class: 'sc-body' }, el('div', { class: 'sc-main gv-wrap' }, ui.main), side)));
    room.on('players', () => { if (g?.phase === 'lobby') { key = ''; render(); } else drawPeople(); });
    room.on('game', (m) => { g = m.g; render(); });
    room.on('prog', (m) => { if (g) { g.done = m.done; g.ids = m.ids; } drawPeople(); updateWaiting(); });
    room.on('force', () => forceSubmit());
    room.on('rv', (m) => addReveal(m));
    room.on('error', (m) => { if (m.fatal) { L.toast(m.msg); showGate(); } });
  }

  function drawPeople() {
    if (!room) return;
    const order = g?.order;
    const list = room.players.filter((p) => p.online || order?.includes(p.id));
    ui.people.replaceChildren(...list.map((p) => {
      const done = g?.phase === 'play' && g.ids?.includes(p.id);
      return el('div', { class: 'lv-prow' + (p.online ? '' : ' off') }, L.avatar(p, 26), el('span', { class: 'lv-pname', text: p.name }),
        p.id === room.host && el('em', { text: 'host' }),
        g?.phase === 'play' && order?.includes(p.id) && el('i', { class: 'gv-tick' + (done ? ' on' : ''), text: done ? '✓' : '…', title: done ? 'Done' : 'Still working' }));
    }));
  }

  // ------------------------------------------------------------------ phases

  function render() {
    const k = g.phase === 'play' ? `play-${g.round}` : g.phase;
    drawPeople();
    ui.round.textContent = g.phase === 'play' ? `Round ${g.round + 1} of ${g.rounds}` : '';
    L.countdown(room, ui.clock, () => (g.phase === 'play' ? g.deadline : 0));
    if (k === key && g.phase !== 'lobby') { updateWaiting(); return; }
    key = k;
    board?.destroy();
    board = null;
    submitted = null;
    if (g.phase === 'lobby') return lobby();
    if (g.phase === 'play') return play();
    return reveal();
  }

  function seg(opts, get, set, disabled) {
    const s = el('div', { class: 'seg' });
    const btns = opts.map(([v, l]) => el('button', { type: 'button', text: l, disabled, onclick: () => { set(v); mark(); } }));
    const mark = () => btns.forEach((b, i) => b.classList.toggle('on', opts[i][0] === get()));
    mark();
    s.append(...btns);
    return s;
  }

  function lobby() {
    const host = room.isHost();
    const o = { ...g.opts };
    const send = () => room.send({ t: 'opts', opts: o });
    const n = room.players.filter((p) => p.online).length;
    ui.main.replaceChildren(el('div', { class: 'lv-card gv-lobby' },
      el('div', { class: 'lv-gate-art', html: ART }),
      el('h2', { text: 'Waiting for players' }),
      el('p', { class: 'muted', text: `Send your friends the code ${room.code}. Grapevine is best with 4 or more people. There ${n === 1 ? 'is 1 person' : `are ${n} people`} here.` }),
      el('label', { text: 'Time to draw' }),
      seg([[60, '1 min'], [90, '1.5 min'], [120, '2 min'], [180, '3 min']], () => o.drawSec, (v) => { o.drawSec = v; send(); }, !host),
      el('label', { text: 'Time to write' }),
      seg([[30, '30s'], [45, '45s'], [60, '1 min'], [90, '1.5 min']], () => o.writeSec, (v) => { o.writeSec = v; send(); }, !host),
      host ? el('button', { type: 'button', class: 'primary lv-big', text: n < 2 ? 'Need at least 2 players' : 'Start the vine', disabled: n < 2, onclick: () => room.send({ t: 'start', opts: o }) })
        : el('p', { class: 'lv-wait', text: 'Waiting for the host to start…' })));
  }

  function play() {
    const mine = g.mine;
    if (!mine) {
      ui.main.replaceChildren(el('div', { class: 'lv-card' }, el('h2', { text: 'A game is going on' }),
        el('p', { class: 'muted', text: "You joined in the middle, so you're watching this one. You'll be in the next game." })));
      return;
    }
    if (g.kind === 'write') return writeStep(mine);
    if (g.kind === 'draw') return drawStep(mine);
    return describeStep(mine);
  }

  function waitingNote() {
    ui.wait = el('div', { class: 'gv-waiting', hidden: true }, el('b', { text: 'Sent!' }), el('span'),
      el('button', { type: 'button', class: 'small', text: 'Change it', onclick: () => { submitted = null; ui.unlock?.(); updateWaiting(); } }));
    return ui.wait;
  }
  function updateWaiting() {
    if (!ui.wait || !g || g.phase !== 'play') return;
    ui.wait.hidden = submitted == null;
    ui.wait.querySelector('span').textContent = `Waiting for the others (${g.done || 0} of ${g.total} done)`;
  }

  function textStep(title, sub, top, placeholder, mine, ideas) {
    const input = el('input', { type: 'text', maxlength: 120, placeholder, autocomplete: 'off', class: 'gv-input' });
    if (mine.sent) input.value = mine.sent;
    const done = el('button', { type: 'submit', class: 'primary lv-big', text: 'Done' });
    const lock = (v) => { input.disabled = v; done.disabled = v; };
    ui.unlock = () => { lock(false); input.focus(); };
    ui.getValue = () => input.value.trim();
    const form = el('form', { class: 'gv-form', onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return L.toast('Write something first.'); submit(v); lock(true); } },
      input,
      ideas && el('button', { type: 'button', class: 'small', text: '🎲 Idea', title: 'Fill in a random idea', onclick: () => { input.value = IDEAS[(Math.random() * IDEAS.length) | 0]; input.focus(); } }),
      done);
    ui.main.replaceChildren(el('div', { class: 'lv-card gv-step' }, el('h2', { text: title }), el('p', { class: 'muted', text: sub }), top, form, waitingNote()));
    if (mine.sent) { submitted = mine.sent; lock(true); }
    updateWaiting();
    setTimeout(() => input.focus(), 50);
  }

  function writeStep(mine) {
    textStep('Start a vine', 'Write something for the next person to draw. Weird is good.', null, 'a dog drinking fancy wine', mine, true);
  }

  function describeStep(mine) {
    const prev = mine.prev;
    const img = prev?.v ? el('img', { class: 'gv-img', src: prev.v, alt: 'The drawing to describe' }) : el('div', { class: 'gv-img gv-blank', text: '(they didn\'t draw anything)' });
    textStep('What is this?', `${nameOf(prev?.by)} drew this. Describe it so the next person can draw it.`, img, 'Describe the drawing', mine, false);
  }

  function drawStep(mine) {
    board = new L.Board(BW, BH, { canDraw: () => submitted == null });
    const bar = (board.bar = L.toolbar(board, { clear: async () => { if (await W.confirm('Start over?', 'This clears your drawing.', 'Clear')) board.clear(); } }));
    const done = el('button', { type: 'button', class: 'primary', text: 'Done drawing', onclick: () => {
      if (board.isEmpty()) return L.toast('Draw something first.');
      submit(board.image(BW, BH, 'image/webp', 0.85));
      bar.classList.add('off'); done.disabled = true;
    } });
    ui.unlock = () => { bar.classList.remove('off'); done.disabled = false; };
    ui.getValue = () => (board.isEmpty() ? '' : board.image(BW, BH, 'image/webp', 0.85));
    ui.main.replaceChildren(el('div', { class: 'gv-draw' },
      el('div', { class: 'gv-prompt' }, el('small', { text: `Draw this (from ${nameOf(mine.prev?.by)})` }), el('b', { text: mine.prev?.v || '' })),
      el('div', { class: 'gv-draw-bar' }, bar, done),
      el('div', { class: 'sc-stage lv-stage' }, board.paper),
      waitingNote()));
    if (mine.sent) { submitted = mine.sent; bar.classList.add('off'); done.disabled = true; L.toast('You already sent your drawing for this round.'); }
    updateWaiting();
  }

  function submit(v) {
    submitted = v;
    room.send({ t: 'submit', v });
    updateWaiting();
  }

  // Time's up: send whatever is there.
  function forceSubmit() {
    if (!g || g.phase !== 'play' || !g.mine || submitted != null) return;
    const v = ui.getValue?.();
    if (v) { submit(v); ui.main.querySelectorAll('input, button.primary').forEach((b) => { b.disabled = true; }); board?.bar?.classList.add('off'); }
  }

  function nameOf(id) { return room?.player(id)?.name || 'Someone'; }

  // ------------------------------------------------------------------ reveal

  function reveal() {
    ui.album = el('div', { class: 'gv-album' });
    ui.revealBar = el('div', { class: 'gv-reveal-bar' });
    ui.main.replaceChildren(el('div', { class: 'gv-reveal' }, ui.revealBar, ui.album));
    ui.chains = [];
    (g.chains || []).forEach((c, ci) => c.forEach((e, si) => addReveal({ chain: ci, step: si, e, owner: c[0]?.by }, true)));
    revealButtons();
    ui.album.lastElementChild?.scrollIntoView({ block: 'end' });
  }

  function chainBox(ci, owner) {
    if (ui.chains[ci]) return ui.chains[ci];
    const p = room.player(owner);
    const list = el('div', { class: 'gv-vine' });
    const save = el('button', { type: 'button', class: 'small', text: 'Save picture', onclick: () => saveChain(ci) });
    const box = el('section', { class: 'gv-chain' }, el('div', { class: 'gv-chain-h' }, p ? L.avatar(p, 30) : null, el('h3', { text: `${p?.name || 'Someone'}'s vine` }), save), list);
    box.list = list;
    ui.album.append(box);
    ui.chains[ci] = box;
    return box;
  }

  function addReveal(m, quiet) {
    if (!ui.album) return;
    if (!quiet && g) {
      // keep our copy up to date so the "Save picture" button has everything
      g.chains ||= [];
      (g.chains[m.chain] ||= [])[m.step] = m.e;
      g.rv = { chain: m.chain, step: m.step };
    }
    const box = chainBox(m.chain, m.owner);
    const p = room.player(m.e.by);
    const who = el('div', { class: 'gv-who' }, p ? L.avatar(p, 22) : null, el('span', { text: p?.name || 'Someone' }));
    let body;
    if (m.e.kind === 'img') body = m.e.v ? el('img', { class: 'gv-img', src: m.e.v, alt: '' }) : el('div', { class: 'gv-img gv-blank', text: '(nothing drawn)' });
    else body = el('div', { class: 'gv-bubble' + (m.step === 0 ? ' first' : ''), text: m.e.v });
    const item = el('div', { class: 'gv-item ' + (m.e.kind === 'img' ? 'is-img' : 'is-text') + (quiet ? '' : ' pop') }, who, body);
    box.list.append(item);
    if (!quiet) { item.scrollIntoView({ behavior: 'smooth', block: 'center' }); revealButtons(); }
  }

  function revealButtons() {
    const host = room.isHost();
    const doneAll = g.phase === 'done';
    const kids = [];
    if (doneAll) {
      kids.push(el('b', { text: 'That\'s every vine! 🍇' }));
      if (host) kids.push(el('button', { type: 'button', class: 'primary', text: 'Play again', onclick: () => room.send({ t: 'lobby' }) }));
      else kids.push(el('span', { class: 'muted', text: 'The host can start another game.' }));
    } else {
      const rv = g.rv || { chain: 0, step: 0 };
      kids.push(el('b', { text: `Vine ${rv.chain + 1} of ${g.total || g.order?.length || 1}` }));
      if (host) kids.push(el('button', { type: 'button', class: 'primary', text: 'Next ▸', onclick: () => room.send({ t: 'next' }) }));
      else kids.push(el('span', { class: 'muted', text: 'The host is showing the vines…' }));
    }
    ui.revealBar.replaceChildren(...kids);
  }

  // One tall picture of a whole vine.
  async function saveChain(ci) {
    const chain = g.chains?.[ci] || [];
    const Wd = 900, pad = 30, imgH = Math.round((Wd - pad * 2) * BH / BW);
    const heights = chain.map((e) => (e.kind === 'img' ? imgH + 40 : 110));
    const H = pad * 2 + 70 + heights.reduce((a, b) => a + b + 20, 0);
    const c = document.createElement('canvas'); c.width = Wd; c.height = H;
    const x = c.getContext('2d');
    x.fillStyle = '#f5f0ff'; x.fillRect(0, 0, Wd, H);
    x.fillStyle = '#4c1d95'; x.font = '700 30px system-ui, sans-serif';
    x.fillText(`${nameOf(chain[0]?.by)}'s vine 🍇`, pad, pad + 34);
    let y = pad + 70;
    for (let i = 0; i < chain.length; i++) {
      const e = chain[i];
      x.fillStyle = '#6b7280'; x.font = '600 16px system-ui, sans-serif';
      x.fillText(nameOf(e.by) + (e.kind === 'img' ? ' drew:' : i === 0 ? ' wrote:' : ' guessed:'), pad, y + 16);
      if (e.kind === 'img') {
        x.fillStyle = '#fff'; x.fillRect(pad, y + 28, Wd - pad * 2, imgH);
        if (e.v) { const im = await loadImg(e.v); x.drawImage(im, pad, y + 28, Wd - pad * 2, imgH); }
        x.strokeStyle = '#ddd6fe'; x.lineWidth = 2; x.strokeRect(pad, y + 28, Wd - pad * 2, imgH);
      } else {
        x.fillStyle = '#7c3aed'; roundRect(x, pad, y + 28, Wd - pad * 2, 64, 18); x.fill();
        x.fillStyle = '#fff'; x.font = '600 24px system-ui, sans-serif';
        x.fillText(fit(x, e.v, Wd - pad * 2 - 40), pad + 20, y + 68);
      }
      y += heights[i] + 20;
    }
    c.toBlob((b) => b && W.download(b, `grapevine-${room.code}-${ci + 1}.png`), 'image/png');
  }
  const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(i); i.src = src; });
  function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
  function fit(x, t, w) { if (x.measureText(t).width <= w) return t; while (t.length && x.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; }

  L.keys(() => board, () => active && !!board && !pane.hidden);

  G.show = (p) => { pane = p; active = true; if (!gate || L.wanted('grapevine', room)) showGate(); };
  G.hide = () => { active = false; };
  G._room = () => room;
  G._board = () => board;
})();
