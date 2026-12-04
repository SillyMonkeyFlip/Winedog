// WineDog Draw: Shared Canvas. Everyone in the room draws on the same board at the same time.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const L = W.Live;
  const T = (W.Together = {});
  const el = L.el;
  const BW = 1400, BH = 980;
  let pane, gate, room = null, board = null, active = false;

  const ART = `<svg viewBox="0 0 120 90" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <rect x="10" y="10" width="100" height="70" rx="8" fill="#fff" stroke="currentColor" stroke-width="3"/>
    <path d="M24 60c8-20 16-28 24-18s10 14 18 4" stroke="#e5484d" stroke-width="5"/>
    <path d="M58 30c10 2 22 6 34 22" stroke="#3b82f6" stroke-width="5"/>
    <circle cx="82" cy="62" r="7" stroke="#22c55e" stroke-width="5"/>
    <path d="M44 38l6 14 2-6 6-2z" fill="#e5484d" stroke="#fff" stroke-width="1.5"/>
    <path d="M92 48l6 14 2-6 6-2z" fill="#3b82f6" stroke="#fff" stroke-width="1.5"/></svg>`;

  function showGate() {
    board?.destroy();
    board = null;
    room = null;
    gate = L.gate('canvas', {
      title: 'Shared Canvas',
      art: ART,
      blurb: 'Draw together on one board, live. Make a room, then send the code to your friends.',
      steps: ['Everyone sees every line as it is drawn', 'You can undo your own lines', 'The host can clear the board'],
    }, enter);
    pane.replaceChildren(el('div', { class: 'sc lv' }, gate));
    gate.tryRejoin();
  }

  function enter(r) {
    room = r;
    board = new L.Board(BW, BH, { room, cursors: true });
    board.attach(room);
    room.on('error', (m) => { if (m.fatal) { L.toast(m.msg); showGate(); } });
    const bar = (board.bar = L.toolbar(board, { clear: async () => {
      if (!room.isHost()) return L.toast('Only the host can clear the board.');
      if (await W.confirm('Clear the board?', "This wipes everyone's drawing for the whole room.", 'Clear it')) { board.clear(); room.send({ t: 'clear' }); }
    } }));
    const stage = el('div', { class: 'sc-stage lv-stage' }, board.paper);
    const people = el('div', { class: 'lv-plist' });
    const drawPeople = () => people.replaceChildren(...room.players.filter((p) => p.online).map((p) =>
      el('div', { class: 'lv-prow' }, L.avatar(p, 26), el('span', { class: 'lv-pname', text: p.name }), p.id === room.host && el('em', { text: 'host' }), p.id === room.you && el('em', { text: 'you' }))));
    room.on('players', () => { drawPeople(); bar.ui.clear.hidden = !room.isHost(); });
    const chat = L.chatBox(room);
    const side = el('aside', { class: 'sc-side lv-side' },
      el('section', { class: 'sc-panel' }, el('h3', { text: 'People here' }), people),
      el('section', { class: 'sc-panel lv-grow-panel' }, el('h3', { text: 'Chat' }), chat),
      el('section', { class: 'sc-panel' },
        el('button', { type: 'button', class: 'small', text: 'Save as picture', onclick: () => save() }),
        el('button', { type: 'button', class: 'small', text: 'Copy into the Drawing tab', onclick: () => toEditor() })));
    const head = L.header(room, 'Shared Canvas', showGate);
    pane.replaceChildren(el('div', { class: 'sc lv' }, head, el('div', { class: 'sc-body' }, el('div', { class: 'sc-main' }, bar, stage), side)));
    drawPeople();
  }

  function save() {
    const c = board.image(BW, BH, null);
    c.toBlob((b) => b && W.download(b, `shared-canvas-${room.code}.png`), 'image/png');
  }

  function toEditor() { L.openInEditor(board.image(BW, BH, null), 'Shared Canvas'); }

  L.keys(() => board, () => active && !!board && !pane.hidden);

  T.show = (p) => {
    pane = p;
    active = true;
    if (!gate || L.wanted('canvas', room)) showGate();
  };
  T.hide = () => { active = false; };
  T._room = () => room;
  T._board = () => board;
})();
