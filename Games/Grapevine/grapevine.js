// Grapevine (WineDog Games tab): a pass-it-on drawing party game. Everyone writes something, the next
// person draws it, the next person describes that drawing, and so on. At the end every vine is revealed.
// Modes (picked by the host in the lobby, run by worker/src/rooms.js):
//   classic    write, draw, describe, draw...           speed      the same with 30 second drawings
//   blind      Invisible Ink: your lines vanish as you draw them
//   animation  each person draws the next frame; the reveal plays a flipbook (and saves a GIF)
//   memory     see a drawing for a few seconds, then redraw it from memory
//   addon      add something to the drawing you get
//   story      no drawing: write the next line of a story, seeing only the line before
(() => {
  const W = window.WDDraw;
  const L = W.Live;
  const el = L.el;
  const BW = 800, BH = 560;
  const app = document.getElementById('app');
  let gate, room = null;
  let ui = {}, g = null, key = '', board = null, submitted = null;

  const MODES = [
    { id: 'classic', icon: '✏️', name: 'Classic', desc: 'Write, draw, guess, repeat.' },
    { id: 'speed', icon: '⚡', name: 'Speed', desc: 'Classic, but only 30 seconds to draw.' },
    { id: 'blind', icon: '👻', name: 'Invisible Ink', desc: 'Your lines vanish while you draw.' },
    { id: 'animation', icon: '🎞️', name: 'Animation', desc: 'Everyone draws the next frame of a flipbook.' },
    { id: 'memory', icon: '🧠', name: 'Memory', desc: 'Peek at a drawing, then redraw it from memory.' },
    { id: 'addon', icon: '➕', name: 'Add-On', desc: 'Add something to the drawing you get.' },
    { id: 'story', icon: '📖', name: 'Story', desc: 'No drawing. Write the next line of a story.' },
  ];
  const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0];

  const ART = `<svg viewBox="0 0 120 90" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M14 18c18-8 30 6 46 0s28-10 46 2" stroke="#4d7c0f" stroke-width="4"/>
    <path d="M38 14c-6-8-16-6-18 2 8 2 14 2 18-2zM84 12c4-9 14-9 18-2-6 4-12 5-18 2z" fill="#84cc16" stroke="#1d0b33" stroke-width="2"/>
    <g fill="#8b5cf6" stroke="#1d0b33" stroke-width="2">
      <circle cx="30" cy="34" r="7"/><circle cx="42" cy="34" r="7"/><circle cx="36" cy="45" r="7"/><circle cx="36" cy="56" r="6"/></g>
    <g fill="#c084fc" stroke="#1d0b33" stroke-width="2">
      <circle cx="78" cy="30" r="7"/><circle cx="90" cy="31" r="7"/><circle cx="84" cy="42" r="7"/><circle cx="84" cy="53" r="6"/></g>
    <rect x="10" y="62" width="36" height="22" rx="6" fill="#fff" stroke="#1d0b33" stroke-width="3"/>
    <path d="M16 70h24M16 76h14" stroke="#1d0b33" stroke-width="2.5"/>
    <rect x="70" y="62" width="40" height="22" rx="5" fill="#fff" stroke="#1d0b33" stroke-width="3"/>
    <path d="M76 79c4-8 8-10 12-5s6 2 12-6" stroke="#e5484d" stroke-width="3"/>
    <path d="M50 73h14m-4-4 4 4-4 4" stroke="#9be15d" stroke-width="4"/></svg>`;

  const IDEAS = ['a dog drinking fancy wine', 'a cat stuck in a tree', 'a pizza on vacation', 'a robot learning to dance',
    'a shark at the dentist', 'a ghost eating spaghetti', 'a frog king on a throne', 'a snowman at the beach',
    'a dinosaur riding a bike', 'a penguin in space', 'an angry cupcake', 'a wizard who lost his hat', 'grandma doing a kickflip',
    'a burger with legs running away', 'two snails having a race', 'a cow on the moon', 'a giant banana attacking a city',
    'a sad cloud raining on one guy', 'a spider knitting a sweater', 'a squirrel stealing a phone', 'a car made of cheese',
    'a fish walking a dog', 'a superhero afraid of bees', 'a haunted toaster', 'a monkey DJ', 'a bear at a sleepover',
    'an octopus juggling', 'a pirate who gets seasick', 'a cactus giving hugs', 'a volcano sneezing'];
  const STARTS = ['Once upon a time, a dog found a mysterious bottle of wine.', 'Nobody expected the toaster to start talking.',
    'The aliens landed in the school cafeteria during lunch.', 'Grandma said she had one last secret to tell.',
    'The pizza delivery guy knocked three times, then vanished.', 'It was a normal Tuesday until the cat learned to fly.'];
  const pick = (a) => a[(Math.random() * a.length) | 0];

  const logo = (cls = '') => el('div', { class: 'gp-logo ' + cls, html: 'GRAPE<span>VINE</span>' });

  // ------------------------------------------------------------------ board with extras

  // under: a picture drawn below the ink that is part of the result (Add-On).
  // onion: a faint picture below the ink that is not part of the result (Animation).
  // blind: finished lines are hidden while drawing (Invisible Ink).
  class VineBoard extends L.Board {
    setUnder(src) { this.under = null; if (src) loadImg(src).then((i) => { this.under = i; this.dirty = true; }); }
    setOnion(src) { this.onion = null; if (src) loadImg(src).then((i) => { this.onion = i; this.dirty = true; }); }
    render() {
      this.dirty = false;
      const b = this.base.getContext('2d');
      while (this.baked < this.strokes.length && this.strokes[this.baked].done) this.drawStroke(b, this.strokes[this.baked++]);
      const ink = this.ink.getContext('2d');
      ink.globalCompositeOperation = 'copy';
      ink.drawImage(this.base, 0, 0);
      ink.globalCompositeOperation = 'source-over';
      for (let i = this.baked; i < this.strokes.length; i++) this.drawStroke(ink, this.strokes[i]);
      const x = this.ctx;
      x.fillStyle = '#fff';
      x.fillRect(0, 0, this.w, this.h);
      if (this.under) x.drawImage(this.under, 0, 0, this.w, this.h);
      if (this.onion) { x.save(); x.globalAlpha = 0.28; x.drawImage(this.onion, 0, 0, this.w, this.h); x.restore(); }
      if (this.opts.blind && this.canDraw()) {
        if (this.mine && !this.mine.e) this.drawStroke(x, this.mine);
      } else x.drawImage(this.ink, 0, 0);
      if (this.cursor && this.canDraw()) {
        x.save();
        x.beginPath();
        x.arc(this.cursor.x, this.cursor.y, Math.max(1.5, this.tool.size / 2), 0, Math.PI * 2);
        x.lineWidth = 1.5; x.strokeStyle = 'rgba(0,0,0,.55)'; x.stroke();
        x.strokeStyle = 'rgba(255,255,255,.8)'; x.lineWidth = 0.75; x.stroke();
        x.restore();
      }
    }
    image(w = this.w, h = this.h, type = 'image/png', q) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
      this.render();
      if (this.under) x.drawImage(this.under, 0, 0, w, h);
      x.drawImage(this.ink, 0, 0, w, h);
      return type ? c.toDataURL(type, q) : c;
    }
  }

  // ------------------------------------------------------------------ make or join

  function showGate() {
    board?.destroy();
    board = null; room = null; g = null; key = '';
    if (!W.signedIn()) return W.needSignIn(app, 'Grapevine');
    gate = L.gate('grapevine', {
      title: 'Grapevine',
      art: ART,
      blurb: 'Pass a message down the vine with drawings. It never comes out the way it started.',
      steps: ['Everyone writes something silly', 'The next person draws it', 'The next person guesses what the drawing is', 'Keep passing, then watch every vine unfold'],
    }, enter);
    gate.querySelector('h2').replaceWith(logo());
    app.replaceChildren(gate);
    gate.tryRejoin();
  }

  function enter(r) {
    room = r;
    ui = {};
    ui.main = el('div', { class: 'gp-main' });
    ui.round = el('div', { class: 'gp-round', hidden: true });
    ui.mode = el('div', { class: 'gp-mode-tag', hidden: true });
    ui.clock = el('div', { class: 'lv-clock', hidden: true });
    ui.chat = L.chatBox(room);
    ui.people = el('div', { class: 'gp-plist' });
    const head = L.header(room, 'Grapevine', showGate);
    head.prepend(logo());
    const grow = head.querySelector('.lv-grow');
    head.insertBefore(ui.mode, grow);
    head.insertBefore(ui.round, grow);
    head.insertBefore(ui.clock, grow);
    app.replaceChildren(el('div', { class: 'gp-room' }, head,
      el('div', { class: 'gp-body' },
        el('aside', { class: 'gp-panel gp-side-l' }, el('h3', { text: 'PLAYERS' }), ui.people),
        ui.main,
        el('aside', { class: 'gp-panel gp-side-r' }, el('h3', { text: 'CHAT' }), ui.chat))));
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
      return el('div', { class: 'gp-prow' + (p.online ? '' : ' off') }, L.avatar(p, 30), el('span', { class: 'nm', text: p.name + (p.id === room.you ? ' (you)' : '') }),
        p.id === room.host && el('em', { text: 'host' }),
        g?.phase === 'play' && order?.includes(p.id) && el('i', { class: 'gp-tick' + (done ? ' on' : ''), text: done ? '✓' : '…', title: done ? 'Done' : 'Still working' }));
    }));
  }

  // ------------------------------------------------------------------ phases

  function render() {
    const k = g.phase === 'play' ? `play-${g.round}` : g.phase;
    drawPeople();
    const mode = modeOf(g.opts?.mode);
    ui.mode.hidden = g.phase === 'lobby';
    ui.mode.textContent = mode.icon + ' ' + mode.name;
    ui.round.hidden = g.phase !== 'play';
    ui.round.textContent = g.phase === 'play' ? (g.kind === 'frame' ? `Frame ${g.round + 1} of ${g.rounds}` : `Step ${g.round + 1} of ${g.rounds}`) : '';
    L.countdown(room, ui.clock, () => (g.phase === 'play' ? g.deadline : 0));
    if (k === key && g.phase !== 'lobby') { updateWaiting(); return; }
    key = k;
    board?.destroy();
    board = null;
    submitted = null;
    clearInterval(ui.peekT);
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
    const modes = el('div', { class: 'gp-modes' }, MODES.map((m) => el('button', {
      type: 'button', class: 'gp-mode' + (o.mode === m.id ? ' on' : ''), disabled: !host,
      onclick: () => { o.mode = m.id; if (m.id === 'animation' && o.drawSec > 60) o.drawSec = 30; send(); },
    }, el('b', {}, el('i', { text: m.icon }), m.name), el('small', { text: m.desc }))));
    const opts = el('div', { class: 'gp-opts' });
    const add = (label, node) => opts.append(el('div', {}, el('label', { text: label }), node));
    if (o.mode === 'animation') {
      add('Time per frame', seg([[20, '20s'], [30, '30s'], [60, '1 min'], [90, '1.5 min']], () => o.drawSec, (v) => { o.drawSec = v; send(); }, !host));
      const frames = (l) => Math.min(24, Math.max(4, n * l));
      add('Frames', seg([[1, String(frames(1))], [2, String(frames(2))], [3, String(frames(3))]], () => o.loops, (v) => { o.loops = v; send(); }, !host));
    } else if (o.mode === 'story') {
      add('Time to write', seg([[30, '30s'], [45, '45s'], [60, '1 min'], [90, '1.5 min']], () => o.writeSec, (v) => { o.writeSec = v; send(); }, !host));
    } else if (o.mode === 'speed') {
      opts.append(el('p', { class: 'muted', style: 'grid-column: 1 / -1; margin: 0; font-weight: 700', text: 'Speed mode: 30 seconds to draw and 20 seconds to write.' }));
    } else {
      add('Time to draw', seg([[60, '1 min'], [90, '1.5 min'], [120, '2 min'], [180, '3 min']], () => o.drawSec, (v) => { o.drawSec = v; send(); }, !host));
      if (o.mode !== 'memory' && o.mode !== 'addon') add('Time to write', seg([[30, '30s'], [45, '45s'], [60, '1 min'], [90, '1.5 min']], () => o.writeSec, (v) => { o.writeSec = v; send(); }, !host));
    }
    ui.main.replaceChildren(el('div', { class: 'gp-sheet' },
      el('h2', { text: host ? 'Pick a mode' : 'Get ready!' }),
      el('p', { text: `Send your friends the code ${room.code}. Best with 4 or more people. ${n === 1 ? '1 person is' : `${n} people are`} here.` }),
      el('label', { class: 'gp-l', text: 'Mode' }), modes,
      opts,
      host ? el('button', { type: 'button', class: 'primary lv-big', text: n < 2 ? 'Need at least 2 players' : '▶ Start', disabled: n < 2, onclick: () => room.send({ t: 'start', opts: o }) })
        : el('p', { class: 'lv-wait', text: 'Waiting for the host to start…' })));
  }

  function play() {
    const mine = g.mine;
    if (!mine) {
      ui.main.replaceChildren(el('div', { class: 'gp-sheet' }, el('h2', { text: 'A game is going on' }),
        el('p', { text: "You joined in the middle, so you're watching this one. You'll be in the next game." })));
      return;
    }
    const prev = mine.prev;
    const from = nameOf(prev?.by);
    switch (g.kind) {
      case 'write':
        return textStep('Start a vine', 'Write something for the next person to draw. Weird is good.', null, 'a dog drinking fancy wine', mine, IDEAS);
      case 'describe':
        return textStep('What is this?', `${from} drew this. Describe it so the next person can draw it.`, imgOf(prev), 'Describe the drawing', mine);
      case 'continue':
        return textStep(g.round === 0 ? 'Start a story' : 'What happens next?',
          g.round === 0 ? 'Write the first line. The next person only sees your line.' : `${from} wrote this. Keep the story going in one line.`,
          prev ? el('div', { class: 'gp-quote', text: prev.v }) : null, g.round === 0 ? 'Once upon a time…' : 'And then…', mine, g.round === 0 ? STARTS : null);
      case 'draw':
        if (g.round === 0) return drawStep(mine, { small: 'Draw anything you like', big: pick(IDEAS), idea: true });
        return drawStep(mine, { small: `Draw this (from ${from})`, big: prev?.v || '', blind: g.opts.mode === 'blind' });
      case 'frame':
        return drawStep(mine, g.round === 0
          ? { small: 'Frame 1', big: 'Draw the first frame of an animation' }
          : { small: `Frame ${g.round + 1} of ${g.rounds}`, big: 'Draw the next frame. The last one shows faintly underneath.', onion: prev?.v });
      case 'copy':
        return drawStep(mine, { small: `Redraw ${from}'s drawing`, big: 'Draw it again from memory', peek: prev?.v });
      case 'add':
        return drawStep(mine, { small: `${from}'s drawing`, big: 'Add something to it', under: prev?.v });
    }
  }

  function imgOf(e) {
    return e?.v ? el('img', { class: 'gp-img', src: e.v, alt: 'The drawing' }) : el('div', { class: 'gp-img gp-blank', text: '(nothing was drawn)' });
  }

  function waitingNote() {
    ui.wait = el('div', { class: 'gp-waiting', hidden: true }, el('b', { text: '✓ Sent!' }), el('span'),
      el('button', { type: 'button', class: 'small', text: 'Change it', onclick: () => { submitted = null; ui.unlock?.(); updateWaiting(); } }));
    return ui.wait;
  }
  function updateWaiting() {
    if (!ui.wait || !g || g.phase !== 'play') return;
    ui.wait.hidden = submitted == null;
    ui.wait.querySelector('span').textContent = `Waiting for the others (${g.done || 0} of ${g.total} done)`;
  }

  function textStep(title, sub, top, placeholder, mine, ideas) {
    const input = el('input', { type: 'text', maxlength: 120, placeholder, autocomplete: 'off', class: 'gp-input' });
    if (mine.sent) input.value = mine.sent;
    const done = el('button', { type: 'submit', class: 'primary lv-big', text: 'Done' });
    const lock = (v) => { input.disabled = v; done.disabled = v; };
    ui.unlock = () => { lock(false); input.focus(); };
    ui.getValue = () => input.value.trim();
    const form = el('form', { class: 'gp-form', onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return L.toast('Write something first.'); submit(v); lock(true); } },
      input,
      ideas && el('button', { type: 'button', class: 'small', text: '🎲', title: 'Fill in a random idea', onclick: () => { input.value = pick(ideas); input.focus(); } }),
      done);
    ui.main.replaceChildren(el('div', { class: 'gp-sheet' }, el('h2', { text: title }), el('p', { text: sub }), top, form, waitingNote()));
    if (mine.sent) { submitted = mine.sent; lock(true); }
    updateWaiting();
    setTimeout(() => input.focus(), 50);
  }

  // o: { small, big, idea, blind, onion, under, peek }
  function drawStep(mine, o) {
    let peeking = !!o.peek && !mine.sent;
    board = new VineBoard(BW, BH, { canDraw: () => submitted == null && !peeking, blind: o.blind });
    if (o.under) board.setUnder(o.under);
    if (o.onion) board.setOnion(o.onion);
    const bar = (board.bar = L.toolbar(board, { clear: async () => { if (await W.confirm('Start over?', 'This clears your drawing.', 'Clear')) board.clear(); } }));
    const empty = () => board.isEmpty() && !board.under;
    const value = () => board.image(BW, BH, 'image/webp', 0.85);
    const done = el('button', { type: 'button', class: 'primary', text: '✓ Done', onclick: () => {
      if (board.isEmpty()) return L.toast(o.under ? 'Add something first.' : 'Draw something first.');
      submit(value());
      bar.classList.add('off'); done.disabled = true;
    } });
    ui.unlock = () => { bar.classList.remove('off'); done.disabled = false; };
    ui.getValue = () => (empty() ? '' : value());
    const big = el('b', { text: o.big });
    const prompt = el('div', { class: 'gp-prompt' }, el('small', { text: o.small }), big,
      o.idea && el('button', { type: 'button', class: 'small', style: 'margin-left:10px', text: '🎲 Another idea', onclick: () => { big.textContent = pick(IDEAS); } }));
    const card = el('div', { class: 'gp-canvas-card' }, el('div', { class: 'lv-stage' }, board.paper), el('div', { class: 'gp-tools' }, bar, done));
    const wrap = el('div', { class: 'gp-draw' }, prompt, card, waitingNote());
    if (o.blind) L.toast('Invisible Ink: your lines disappear as you draw them!');
    ui.main.replaceChildren(wrap);
    if (peeking) {
      const secs = g.peek || 6;
      const fill = el('i');
      const left = el('span', { text: String(secs) });
      const peek = el('div', { class: 'gp-peek' }, el('div', { class: 'gp-peek-card' },
        el('b', {}, 'Remember this! ', left), imgOf({ v: o.peek }), el('div', { class: 'gp-peek-bar' }, fill)));
      ui.main.append(peek);
      requestAnimationFrame(() => { fill.style.transitionDuration = secs + 's'; fill.style.width = '0%'; });
      const end = Date.now() + secs * 1000;
      clearInterval(ui.peekT);
      ui.peekT = setInterval(() => {
        const s = Math.ceil((end - Date.now()) / 1000);
        left.textContent = String(Math.max(0, s));
        if (s <= 0) { clearInterval(ui.peekT); peeking = false; peek.remove(); board.dirty = true; }
      }, 200);
    }
    if (mine.sent) { submitted = mine.sent; bar.classList.add('off'); done.disabled = true; L.toast('You already sent your drawing for this step.'); }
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

  const isAnim = () => g?.opts?.mode === 'animation';

  function reveal() {
    ui.album = el('div', { class: 'gp-album' + (g.opts?.mode === 'story' ? ' gp-story' : '') });
    ui.revealBar = el('div', { class: 'gp-reveal-bar' });
    ui.main.replaceChildren(el('div', { class: 'gp-reveal' }, ui.revealBar, ui.album));
    ui.chains = [];
    (g.chains || []).forEach((c, ci) => c.forEach((e, si) => addReveal({ chain: ci, step: si, e, owner: c[0]?.by, last: si === c.length - 1 }, true)));
    revealButtons();
    ui.album.lastElementChild?.scrollIntoView({ block: 'end' });
  }

  function chainBox(ci, owner) {
    if (ui.chains[ci]) return ui.chains[ci];
    const p = room.player(owner);
    const anim = isAnim();
    const list = el('div', { class: anim ? 'gp-flip' : 'gp-vine' });
    const save = el('button', { type: 'button', class: 'small', text: anim ? 'Save GIF' : 'Save picture', onclick: () => (anim ? saveGif(ci, save) : saveChain(ci)) });
    const box = el('section', { class: 'gp-chain' }, el('div', { class: 'gp-chain-h' }, p ? L.avatar(p, 32) : null,
      el('h3', { text: anim ? `${p?.name || 'Someone'}'s animation` : g.opts?.mode === 'story' ? `${p?.name || 'Someone'}'s story` : `${p?.name || 'Someone'}'s vine` }), save), list);
    box.list = list;
    if (anim) flipbook(box);
    ui.album.append(box);
    ui.chains[ci] = box;
    return box;
  }

  function addReveal(m, quiet) {
    if (!ui.album) return;
    if (!quiet && g) {
      // keep our copy up to date so the save buttons have everything
      g.chains ||= [];
      (g.chains[m.chain] ||= [])[m.step] = m.e;
      g.rv = { chain: m.chain, step: m.step };
    }
    const box = chainBox(m.chain, m.owner);
    if (isAnim()) {
      box.addFrame(m.e, m.step);
      if (m.last) { box.play(); if (!quiet) { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); revealButtons(); } }
      return;
    }
    const p = room.player(m.e.by);
    const right = m.e.kind === 'text' && m.step > 0 && g.opts?.mode !== 'story';
    const who = el('div', { class: 'gp-who' }, p ? L.avatar(p, 24) : null, el('span', { text: p?.name || 'Someone' }));
    const body = m.e.kind === 'img' ? imgOf(m.e) : el('div', { class: 'gp-bubble', text: m.e.v });
    const item = el('div', { class: 'gp-item ' + (m.e.kind === 'img' ? 'is-img' : 'is-text') + (right ? ' right' : '') + (quiet ? '' : ' pop') }, who, body);
    box.list.append(item);
    if (!quiet) { item.scrollIntoView({ behavior: 'smooth', block: 'center' }); revealButtons(); }
  }

  // A flipbook player inside a chain box: box.addFrame(e, i), box.play().
  function flipbook(box) {
    const cv = el('canvas', { width: BW, height: BH });
    const x = cv.getContext('2d');
    const strip = el('div', { class: 'gp-frames' });
    const frames = [];
    let fps = 6, i = 0, timer = 0, playing = false;
    const draw = () => {
      const f = frames[i];
      x.fillStyle = '#fff'; x.fillRect(0, 0, BW, BH);
      if (f?.img?.complete) x.drawImage(f.img, 0, 0, BW, BH);
      strip.querySelectorAll('figure').forEach((n, k) => n.classList.toggle('on', k === i));
    };
    const tick = () => { if (!frames.length) return; i = (i + 1) % frames.length; draw(); };
    const playBtn = el('button', { type: 'button', class: 'small primary', text: '⏸ Pause' });
    const setPlaying = (v) => {
      playing = v;
      clearInterval(timer);
      if (v) timer = setInterval(tick, 1000 / fps);
      playBtn.textContent = v ? '⏸ Pause' : '▶ Play';
    };
    playBtn.addEventListener('click', () => setPlaying(!playing));
    const speed = seg([[3, 'Slow'], [6, 'Normal'], [12, 'Fast']], () => fps, (v) => { fps = v; box.fps = v; if (playing) setPlaying(true); });
    box.list.append(cv, el('div', { class: 'gp-flip-row' }, playBtn, speed), strip);
    box.fps = fps;
    box.addFrame = (e, k) => {
      const img = new Image();
      img.onload = () => { if (k === i) draw(); };
      if (e.v) img.src = e.v;
      frames[k] = { e, img };
      const p = room.player(e.by);
      const fig = el('figure', { title: `Frame ${k + 1} by ${p?.name || 'someone'}`, onclick: () => { setPlaying(false); i = k; draw(); } },
        e.v ? el('img', { src: e.v, alt: '' }) : el('div', { class: 'gp-img gp-blank', text: '—' }), el('span', { text: `${k + 1}. ${p?.name || ''}` }));
      const after = [...strip.children].find((n) => Number(n.dataset.k) > k);
      fig.dataset.k = k;
      strip.insertBefore(fig, after || null);
    };
    box.play = () => { i = 0; draw(); setPlaying(true); };
    box.frames = frames;
  }

  async function saveGif(ci, btn) {
    const chain = (g.chains?.[ci] || []).filter(Boolean);
    if (!chain.length) return;
    btn.disabled = true; btn.textContent = 'Making GIF…';
    await new Promise((r) => setTimeout(r, 30));
    try {
      const w = 480, h = 336;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      const frames = [];
      for (const e of chain) {
        x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
        if (e.v) x.drawImage(await loadImg(e.v), 0, 0, w, h);
        frames.push(x.getImageData(0, 0, w, h));
      }
      const fps = ui.chains[ci]?.fps || 6;
      W.download(W.encodeGIF(frames, Math.round(1000 / fps)), `grapevine-animation-${room.code}-${ci + 1}.gif`);
    } catch (e) { console.error(e); L.toast('Could not make the GIF.'); }
    btn.disabled = false; btn.textContent = 'Save GIF';
  }

  function revealButtons() {
    const host = room.isHost();
    const kids = [];
    if (g.phase === 'done') {
      kids.push(el('span', { text: "That's every vine! 🍇" }));
      if (host) kids.push(el('button', { type: 'button', class: 'primary', text: 'Play again', onclick: () => room.send({ t: 'lobby' }) }));
      else kids.push(el('span', { class: 'muted', text: 'The host can start another game.' }));
    } else {
      const rv = g.rv || { chain: 0, step: 0 };
      const total = g.total || g.order?.length || 1;
      kids.push(el('span', { text: `${isAnim() ? 'Animation' : g.opts?.mode === 'story' ? 'Story' : 'Vine'} ${rv.chain + 1} of ${total}` }));
      const lastOne = rv.chain >= total - 1 && (isAnim() || rv.step >= (g.chains?.[rv.chain]?.length || g.rounds || 1) - 1);
      if (host) kids.push(el('button', { type: 'button', class: 'primary', text: lastOne ? 'Finish ▸' : 'Next ▸', onclick: () => room.send({ t: 'next' }) }));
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
    x.fillStyle = '#f1eafc'; x.fillRect(0, 0, Wd, H);
    x.fillStyle = '#3b1d6e'; x.font = '800 30px system-ui, sans-serif';
    x.fillText(`${nameOf(chain[0]?.by)}'s ${g.opts?.mode === 'story' ? 'story' : 'vine'} 🍇`, pad, pad + 34);
    let y = pad + 70;
    for (let i = 0; i < chain.length; i++) {
      const e = chain[i];
      x.fillStyle = '#6b5a85'; x.font = '700 16px system-ui, sans-serif';
      x.fillText(nameOf(e.by) + (e.kind === 'img' ? ' drew:' : i === 0 ? ' wrote:' : g.opts?.mode === 'story' ? ' wrote:' : ' guessed:'), pad, y + 16);
      if (e.kind === 'img') {
        x.fillStyle = '#fff'; x.fillRect(pad, y + 28, Wd - pad * 2, imgH);
        if (e.v) { const im = await loadImg(e.v); x.drawImage(im, pad, y + 28, Wd - pad * 2, imgH); }
        x.strokeStyle = '#1d0b33'; x.lineWidth = 3; x.strokeRect(pad, y + 28, Wd - pad * 2, imgH);
      } else {
        x.fillStyle = '#7c3aed'; roundRect(x, pad, y + 28, Wd - pad * 2, 64, 20); x.fill();
        x.strokeStyle = '#1d0b33'; x.lineWidth = 3; x.stroke();
        x.fillStyle = '#fff'; x.font = '700 24px system-ui, sans-serif';
        x.fillText(fit(x, e.v, Wd - pad * 2 - 40), pad + 20, y + 68);
      }
      y += heights[i] + 20;
    }
    c.toBlob((b) => b && W.download(b, `grapevine-${room.code}-${ci + 1}.png`), 'image/png');
  }
  function loadImg(src) { return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(i); i.src = src; }); }
  function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
  function fit(x, t, w) { if (x.measureText(t).width <= w) return t; while (t.length && x.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; }

  L.keys(() => board, () => !!board);
  showGate();
})();
