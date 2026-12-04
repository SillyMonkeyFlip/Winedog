// WineDog Draw: Sniff It Out. Each turn one person draws a secret word and everyone else sniffs it
// out by typing guesses in the chat. Faster guesses get more points.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const L = W.Live;
  const S = (W.Sniff = {});
  const el = L.el;
  const BW = 1200, BH = 840;
  let pane, gate, room = null, board = null, active = false;
  let ui = {}, g = null, myWord = '';

  const ART = `<svg viewBox="0 0 120 90" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <rect x="44" y="14" width="66" height="48" rx="6" fill="#fff" stroke="currentColor" stroke-width="3"/>
    <path d="M54 50c6-14 12-20 18-12s8 8 14 0 8-10 14-6" stroke="#3b82f6" stroke-width="4"/>
    <text x="77" y="34" font-size="16" font-weight="800" fill="#d8456f" stroke="none" text-anchor="middle" font-family="system-ui">? ?</text>
    <path d="M10 70c0-14 6-24 16-26 6-1 10 2 12 6l6 2c3 1 4 4 2 6l-4 4c-2 2-5 2-7 1" fill="#c08457" stroke="currentColor" stroke-width="2.5"/>
    <path d="M20 46c-4-6-3-12 1-14 3 4 4 9 3 13" fill="#8b5a2b" stroke="currentColor" stroke-width="2.5"/>
    <circle cx="30" cy="54" r="2" fill="currentColor" stroke="none"/>
    <circle cx="45" cy="55" r="3" fill="#111" stroke="none"/>
    <path d="M50 52c3-2 5-2 7 0M52 58c3 0 5 1 6 3" stroke="currentColor" stroke-width="1.5" opacity=".6"/>
    <path d="M10 70v12h30V66" fill="#c08457" stroke="currentColor" stroke-width="2.5"/></svg>`;

  function showGate() {
    board?.destroy();
    board = null; room = null; g = null; myWord = '';
    gate = L.gate('sniff', {
      title: 'Sniff It Out',
      art: ART,
      blurb: 'One person draws a secret word. Everyone else races to sniff it out in the chat.',
      steps: ['Take turns drawing a word you pick from 3', 'Guess by typing in the chat', 'Faster guesses get more points', 'Hints appear as time runs low'],
    }, enter);
    pane.replaceChildren(el('div', { class: 'sc lv lv-sn' }, gate));
    gate.tryRejoin();
  }

  function enter(r) {
    room = r;
    ui = {};
    board = new L.Board(BW, BH, { room, canDraw: () => g?.phase === 'draw' && g.drawer === room.you });
    board.attach(room);
    board.bar = L.toolbar(board, { clear: () => { board.clear(); room.send({ t: 'clear' }); } });
    ui.bar = board.bar;
    ui.word = el('div', { class: 'sn-word' });
    ui.overlay = el('div', { class: 'sn-overlay', hidden: true });
    ui.stage = el('div', { class: 'sc-stage lv-stage' }, board.paper, ui.overlay);
    ui.round = el('div', { class: 'gv-round' });
    ui.clock = el('div', { class: 'lv-clock', hidden: true });
    ui.scores = el('div', { class: 'sn-scores' });
    ui.chat = L.chatBox(room, { placeholder: 'Type your guess…', button: 'Guess' });
    const head = L.header(room, 'Sniff It Out', showGate);
    head.insertBefore(ui.round, head.querySelector('.lv-grow'));
    head.insertBefore(ui.clock, head.querySelector('.lv-grow'));
    const left = el('aside', { class: 'sn-left' }, ui.scores);
    const right = el('aside', { class: 'sc-side lv-side sn-right' }, el('section', { class: 'sc-panel lv-grow-panel' }, el('h3', { text: 'Guesses' }), ui.chat));
    pane.replaceChildren(el('div', { class: 'sc lv lv-sn' }, head,
      el('div', { class: 'sc-body' }, left, el('div', { class: 'sc-main' }, ui.word, ui.bar, ui.stage), right)));
    room.on('players', () => { drawScores(); if (g?.phase === 'lobby') render(); });
    room.on('game', (m) => {
      const prev = g;
      g = m.g;
      if (!prev || prev.phase !== g.phase || prev.drawer !== g.drawer) myWord = g.word || '';
      if (g.word) myWord = g.word;
      render();
    });
    room.on('hint', (m) => { if (g) { g.mask = m.mask; drawWord(); } });
    room.on('word', (m) => { myWord = m.word; drawWord(); });
    room.on('error', (m) => { if (m.fatal) { L.toast(m.msg); showGate(); } });
  }

  function drawScores() {
    if (!room) return;
    const list = room.players.filter((p) => p.online || g?.order?.includes(p.id)).sort((a, b) => b.score - a.score);
    ui.scores.replaceChildren(...list.map((p, i) => {
      const drawing = g && (g.phase === 'draw' || g.phase === 'choose') && g.drawer === p.id;
      const got = g?.phase === 'draw' && g.guessed?.includes(p.id);
      return el('div', { class: 'sn-row' + (got ? ' got' : '') + (p.online ? '' : ' off') + (p.id === room.you ? ' me' : '') },
        el('span', { class: 'sn-rank', text: '#' + (i + 1) }), L.avatar(p, 30),
        el('div', { class: 'sn-name' }, el('b', { text: p.name }), el('small', { text: `${p.score} points` })),
        drawing && el('span', { class: 'sn-pen', title: 'Drawing', text: '✏️' }),
        got && el('span', { class: 'sn-pen', title: 'Got it', text: '✓' }));
    }));
  }

  function drawWord() {
    const n = ui.word;
    if (!g || g.phase === 'lobby' || g.phase === 'done') { n.replaceChildren(el('span', { class: 'muted', text: g?.phase === 'done' ? 'Game over' : 'Waiting to start' })); return; }
    if (g.phase === 'choose') { n.replaceChildren(el('span', { class: 'muted', text: g.drawer === room.you ? 'Pick a word to draw' : `${name(g.drawer)} is picking a word…` })); return; }
    if (g.phase === 'reveal') { n.replaceChildren(el('span', { class: 'muted', text: 'The word was' }), el('b', { class: 'sn-answer', text: g.last?.word || '' })); return; }
    if (myWord) {
      n.replaceChildren(el('span', { class: 'muted', text: g.drawer === room.you ? 'Draw this:' : 'You got it:' }), el('b', { class: 'sn-answer', text: myWord }));
      return;
    }
    const mask = g.mask || '';
    const lens = mask.split(' ').map((w) => w.length).join(', ');
    n.replaceChildren(el('span', { class: 'muted', text: 'Guess this:' }),
      el('span', { class: 'sn-mask' }, ...[...mask].map((ch) => el('i', { class: ch === ' ' ? 'sp' : ch === '_' ? '' : 'shown', text: ch === '_' ? '' : ch }))),
      el('small', { class: 'muted', text: `(${lens})` }));
  }

  function render() {
    drawScores();
    drawWord();
    const iDraw = g.phase === 'draw' && g.drawer === room.you;
    ui.bar.classList.toggle('off', !iDraw);
    ui.bar.hidden = !iDraw;
    ui.chat.input.placeholder = iDraw ? 'Chat (you can\'t say the word)' : g.phase === 'draw' && myWord ? 'Chat with others who got it' : 'Type your guess…';
    ui.round.textContent = g.phase === 'lobby' ? '' : g.phase === 'done' ? 'Final scores' : `Round ${Math.min(g.round, g.rounds)} of ${g.rounds}`;
    L.countdown(room, ui.clock, () => (g.phase === 'draw' || g.phase === 'choose' ? g.deadline : 0));
    overlay();
    const k = `${g.phase}-${g.round}-${g.drawer}`;
    if (g.phase === 'choose' && g.drawer === room.you && ui.toasted !== k) { ui.toasted = k; L.toast('Your turn to draw!'); }
  }

  function name(id) { return room?.player(id)?.name || 'Someone'; }

  function seg(opts, get, set, disabled) {
    const s = el('div', { class: 'seg' });
    const btns = opts.map(([v, l]) => el('button', { type: 'button', text: l, disabled, onclick: () => { set(v); mark(); } }));
    const mark = () => btns.forEach((b, i) => b.classList.toggle('on', opts[i][0] === get()));
    mark();
    s.append(...btns);
    return s;
  }

  function overlay() {
    const o = ui.overlay;
    const show = (...kids) => { o.replaceChildren(el('div', { class: 'lv-card sn-card' }, ...kids)); o.hidden = false; };
    if (g.phase === 'lobby') {
      const host = room.isHost();
      const opts = { ...g.opts };
      const send = () => room.send({ t: 'opts', opts });
      const n = room.players.filter((p) => p.online).length;
      return show(el('div', { class: 'lv-gate-art', html: ART }),
        el('h2', { text: 'Waiting for players' }),
        el('p', { class: 'muted', text: `Send your friends the code ${room.code}. ${n === 1 ? '1 person is' : `${n} people are`} here.` }),
        el('label', { text: 'Rounds' }),
        seg([[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], () => opts.rounds, (v) => { opts.rounds = v; send(); }, !host),
        el('label', { text: 'Time to draw' }),
        seg([[60, '60s'], [80, '80s'], [100, '100s'], [120, '120s']], () => opts.drawSec, (v) => { opts.drawSec = v; send(); }, !host),
        host ? el('button', { type: 'button', class: 'primary lv-big', text: n < 2 ? 'Need at least 2 players' : 'Start', disabled: n < 2, onclick: () => room.send({ t: 'start', opts }) })
          : el('p', { class: 'lv-wait', text: 'Waiting for the host to start…' }));
    }
    if (g.phase === 'choose') {
      if (g.drawer === room.you && g.choices) {
        return show(el('h2', { text: 'Pick a word to draw' }),
          el('div', { class: 'sn-choices' }, g.choices.map((w, i) => el('button', { type: 'button', class: 'primary', text: w, onclick: () => room.send({ t: 'pick', i }) }))),
          el('p', { class: 'muted small', text: 'One gets picked for you if time runs out.' }));
      }
      const p = room.player(g.drawer);
      return show(p ? L.avatar(p, 56) : null, el('h2', { text: `${name(g.drawer)} is picking a word` }), el('p', { class: 'muted', text: 'Get ready to guess!' }));
    }
    if (g.phase === 'reveal') {
      const gained = g.last?.gained || {};
      const ids = Object.keys(gained);
      return show(el('p', { class: 'muted', text: 'The word was' }), el('h2', { class: 'sn-big', text: g.last?.word || '' }),
        ids.length ? el('div', { class: 'sn-gains' }, ids.map((id) => el('div', {}, el('span', { text: name(Number(id)) }), el('b', { text: '+' + gained[id] }))))
          : el('p', { class: 'muted', text: 'Nobody sniffed it out this time.' }));
    }
    if (g.phase === 'done') {
      const pod = g.podium || [];
      const medal = ['🥇', '🥈', '🥉'];
      return show(el('h2', { text: 'Final scores' }),
        el('div', { class: 'sn-podium' }, pod.slice(0, 3).map((p, i) => el('div', { class: 'sn-pod p' + (i + 1) }, el('div', { class: 'sn-medal', text: medal[i] }), L.avatar(p, 48), el('b', { text: p.name }), el('small', { text: p.score + ' points' })))),
        pod.length > 3 && el('ol', { class: 'sn-rest', start: 4 }, pod.slice(3).map((p) => el('li', { text: `${p.name}: ${p.score}` }))),
        room.isHost() ? el('button', { type: 'button', class: 'primary lv-big', text: 'Play again', onclick: () => room.send({ t: 'lobby' }) })
          : el('p', { class: 'lv-wait', text: 'The host can start another game.' }));
    }
    o.hidden = true;
  }

  L.keys(() => board, () => active && !!board && !pane.hidden);

  S.show = (p) => { pane = p; active = true; if (!gate || L.wanted('sniff', room)) showGate(); };
  S.hide = () => { active = false; };
  S._room = () => room;
  S._board = () => board;
})();
