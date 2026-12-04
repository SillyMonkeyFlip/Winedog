// WineDog Draw: shared pieces for the live (multiplayer) tabs: Shared Canvas, Grapevine and Sniff It Out.
//   W.Live.el(...)            tiny DOM helper
//   W.Live.Room               WebSocket connection to a room (create / join by code, auto-reconnect)
//   W.Live.Board              a stroke-based drawing board that can be shared live
//   W.Live.toolbar(board)     pen / eraser / sizes / colors / undo
//   W.Live.gate(...)          the "make a room or join one" screen
//   W.Live.chatBox(room)      chat list + input
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const L = (W.Live = {});

  const el = (L.el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
    return e;
  });
  const icon = (L.icon = (svg, cls = 'dw-i') => el('span', { html: `<svg class="${cls}" viewBox="0 0 24 24">${svg}</svg>` }).firstChild);
  const toast = (L.toast = (m) => (W.toast ? W.toast(m) : window.WDPeople?.toast?.(m)));

  L.COLORS = ['#111111', '#ffffff', '#e5484d', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#d8456f', '#8b5a2b', '#f5d0a9', '#9ca3af', '#4b5563'];

  // ------------------------------------------------------------------ room connection

  function token() { try { return localStorage.getItem('winedog_token') || ''; } catch { return ''; } }

  class Room {
    constructor(kind, code) {
      this.kind = kind;
      this.code = code;
      this.handlers = {};
      this.players = [];
      this.host = 0;
      this.you = 0;
      this.skew = 0;
      this.tries = 0;
      this.closed = false;
      this.open();
    }
    on(t, fn) { (this.handlers[t] ||= []).push(fn); return this; }
    emit(t, m) { for (const fn of this.handlers[t] || []) { try { fn(m); } catch (e) { console.error(e); } } }
    open() {
      const base = String(window.WINEDOG_API || '').replace(/^http/, 'ws');
      const ws = (this.ws = new WebSocket(`${base}/api/rooms/ws?code=${encodeURIComponent(this.code)}&t=${encodeURIComponent(token())}`));
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.now) this.skew = m.now - Date.now();
        if (m.t === 'hello') { this.you = m.you; this.tries = 0; this.emit('status', 'open'); }
        if (m.t === 'players') { this.players = m.players; this.host = m.host; }
        if (m.t === 'error' && m.fatal) this.closed = true;
        this.emit(m.t, m);
      };
      ws.onclose = (ev) => {
        clearInterval(this.ping);
        if (this.closed) { this.emit('status', 'closed'); return; }
        if (ev.code === 1006 && this.tries === 0 && !this.everOpen) {
          // never got in: probably signed out or the room is gone
        }
        if (++this.tries > 6) { this.closed = true; this.emit('error', { msg: 'Lost the connection to the room.', fatal: true }); this.emit('status', 'closed'); return; }
        this.emit('status', 'reconnecting');
        this.retry = setTimeout(() => this.open(), Math.min(8000, 600 * 2 ** this.tries));
      };
      ws.onopen = () => {
        this.everOpen = true;
        clearInterval(this.ping);
        this.ping = setInterval(() => this.send({ t: 'ping' }), 25000);
      };
    }
    send(obj) { if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; } return false; }
    now() { return Date.now() + this.skew; }
    isHost() { return this.you && this.you === this.host; }
    player(id) { return this.players.find((p) => p.id === id); }
    close() { this.closed = true; clearTimeout(this.retry); clearInterval(this.ping); try { this.ws.close(1000); } catch {} }
  }
  L.Room = Room;

  L.createRoom = async (kind) => {
    const { code } = await window.WDApi('/api/rooms', { method: 'POST', body: JSON.stringify({ kind }) });
    return code;
  };

  // ------------------------------------------------------------------ drawing board

  // Strokes are kept as point lists, so a late joiner (or an undo) can redraw the whole board.
  // Finished strokes at the start of the list are baked into `base`; the rest are drawn every frame.
  class Board {
    constructor(w, h, opts = {}) {
      this.w = w; this.h = h;
      this.opts = opts;           // { room, canDraw(), local }
      this.canvas = el('canvas', { class: 'lv-canvas', width: w, height: h });
      this.ctx = this.canvas.getContext('2d');
      this.base = document.createElement('canvas'); this.base.width = w; this.base.height = h;
      this.ink = document.createElement('canvas'); this.ink.width = w; this.ink.height = h;
      this.strokes = []; this.byId = new Map(); this.baked = 0;
      this.tool = { kind: 'pen', color: '#111111', size: 8 };
      this.n = 0; this.mine = null; this.pending = [];
      this.dirty = true;
      this.cursor = null;
      this.paper = el('div', { class: 'lv-paper' }, this.canvas);
      this.paper.style.aspectRatio = `${w} / ${h}`;
      this.cursors = new Map();
      this.bindInput();
      const loop = () => { this.raf = requestAnimationFrame(loop); if (this.dirty) this.render(); };
      loop();
    }
    destroy() { cancelAnimationFrame(this.raf); }
    canDraw() { return this.opts.canDraw ? this.opts.canDraw() : true; }

    // ---- data
    load(list) {
      this.strokes = []; this.byId.clear(); this.baked = 0;
      this.base.getContext('2d').clearRect(0, 0, this.w, this.h);
      for (const s of list || []) this.add({ ...s, p: [...s.p] });
      this.dirty = true;
    }
    add(s) { if (this.byId.has(s.id)) return; this.strokes.push(s); this.byId.set(s.id, s); this.dirty = true; }
    append(id, pts) { const s = this.byId.get(id); if (s) { for (const v of pts) s.p.push(v); this.dirty = true; } }
    end(id) { const s = this.byId.get(id); if (s) { s.done = true; this.dirty = true; } }
    remove(id) {
      const i = this.strokes.findIndex((s) => s.id === id);
      if (i < 0) return;
      this.strokes.splice(i, 1);
      this.byId.delete(id);
      if (i < this.baked) this.rebake();
      this.dirty = true;
    }
    clear() { this.load([]); }
    rebake() {
      this.baked = 0;
      this.base.getContext('2d').clearRect(0, 0, this.w, this.h);
    }
    isEmpty() { return !this.strokes.length; }

    // ---- drawing
    drawStroke(x, s) {
      const p = s.p;
      if (!p.length) return;
      x.save();
      x.lineCap = 'round'; x.lineJoin = 'round';
      x.lineWidth = s.s;
      x.strokeStyle = s.c;
      x.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
      x.beginPath();
      x.moveTo(p[0], p[1]);
      if (p.length === 2) x.lineTo(p[0] + 0.1, p[1]);
      for (let i = 2; i < p.length - 2; i += 2) {
        const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
        x.quadraticCurveTo(p[i], p[i + 1], mx, my);
      }
      if (p.length > 2) x.lineTo(p[p.length - 2], p[p.length - 1]);
      x.stroke();
      x.restore();
    }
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
      x.drawImage(this.ink, 0, 0);
      // brush outline
      if (this.cursor && this.canDraw()) {
        x.save();
        x.beginPath();
        x.arc(this.cursor.x, this.cursor.y, Math.max(1.5, this.tool.size / 2), 0, Math.PI * 2);
        x.lineWidth = 1.5;
        x.strokeStyle = 'rgba(0,0,0,.55)';
        x.stroke();
        x.strokeStyle = 'rgba(255,255,255,.8)';
        x.lineWidth = 0.75;
        x.stroke();
        x.restore();
      }
    }
    image(w = this.w, h = this.h, type = 'image/png', q) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
      this.render();
      x.drawImage(this.ink, 0, 0, w, h);
      return type ? c.toDataURL(type, q) : c;
    }

    // ---- input
    toBoard(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: Math.round(((e.clientX - r.left) / r.width) * this.w * 10) / 10, y: Math.round(((e.clientY - r.top) / r.height) * this.h * 10) / 10 };
    }
    bindInput() {
      const cv = this.canvas;
      cv.addEventListener('pointerdown', (e) => {
        if (e.button > 0 || !this.canDraw()) return;
        e.preventDefault();
        try { cv.setPointerCapture(e.pointerId); } catch {}
        const p = this.toBoard(e);
        const t = this.tool;
        const s = { id: `${this.opts.room?.you || 'me'}-${Date.now().toString(36)}-${++this.n}`, by: this.opts.room?.you || 0, c: t.color, s: t.size, e: t.kind === 'eraser', p: [p.x, p.y], done: false, mine: true };
        this.add(s);
        this.mine = s;
        this.opts.room?.send({ t: 'sb', id: s.id, c: s.c, s: s.s, e: s.e, p: s.p });
        this.flushT = setInterval(() => this.flush(), 50);
      });
      cv.addEventListener('pointermove', (e) => {
        this.cursor = this.toBoard(e);
        this.dirty = true;
        if (this.opts.room && this.opts.cursors) {
          const now = performance.now();
          if (now - (this.curT || 0) > 60) { this.curT = now; this.opts.room.send({ t: 'cur', x: this.cursor.x, y: this.cursor.y }); }
        }
        if (!this.mine) return;
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        for (const ce of evs.length ? evs : [e]) {
          const p = this.toBoard(ce);
          this.mine.p.push(p.x, p.y);
          this.pending.push(p.x, p.y);
        }
      });
      const end = () => {
        if (!this.mine) return;
        this.flush();
        clearInterval(this.flushT);
        this.mine.done = true;
        this.opts.room?.send({ t: 'se', id: this.mine.id });
        this.mine = null;
        this.dirty = true;
        this.opts.onStroke?.();
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', () => { this.cursor = null; this.dirty = true; });
    }
    flush() {
      if (!this.pending.length || !this.mine) return;
      this.opts.room?.send({ t: 'sp', id: this.mine.id, p: this.pending });
      this.pending = [];
    }
    undoMine() {
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const s = this.strokes[i];
        if (s.mine && s.done) { this.remove(s.id); this.opts.room?.send({ t: 'undo' }); return true; }
      }
      return false;
    }

    // ---- other people's cursors (Shared Canvas)
    showCursor(p, x, y) {
      if (!p) return;
      let c = this.cursors.get(p.id);
      if (!c) {
        c = el('div', { class: 'lv-cur' }, icon('<path d="M4 3l7 17 2.5-7.5L21 10z"/>', 'lv-cur-i'), el('span'));
        this.paper.append(c);
        this.cursors.set(p.id, c);
      }
      c.style.setProperty('--c', p.color);
      c.querySelector('span').textContent = p.name;
      c.style.left = (x / this.w) * 100 + '%';
      c.style.top = (y / this.h) * 100 + '%';
      c.hidden = false;
      clearTimeout(c.t);
      c.t = setTimeout(() => { c.hidden = true; }, 4000);
    }

    // ---- hook a networked board to a room
    attach(room) {
      room.on('hello', (m) => this.load(m.strokes))
        .on('sb', (m) => { const { t, ...s } = m; this.add(s); })
        .on('sp', (m) => this.append(m.id, m.p))
        .on('se', (m) => this.end(m.id))
        .on('undo', (m) => this.remove(m.id))
        .on('clear', () => this.clear())
        .on('full', () => toast('The board is full. The host can clear it to keep drawing.'))
        .on('cur', (m) => this.showCursor(room.player(m.by), m.x, m.y));
    }
  }
  L.Board = Board;

  // ------------------------------------------------------------------ toolbar

  L.toolbar = (board, extra = {}) => {
    const ui = {};
    const toolBtn = (id, label, svg) => el('button', { type: 'button', class: 'sc-tool', 'data-tool': id, title: label, html: `<svg class="dw-i" viewBox="0 0 24 24">${svg}</svg>`, onclick: () => { board.tool.kind = id; mark(); } });
    ui.tools = el('div', { class: 'sc-tools' },
      toolBtn('pen', 'Pen (B)', '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4.5 1.5L5 15z"/>'),
      toolBtn('eraser', 'Eraser (E)', '<path d="m7.5 20.5-4-4a2 2 0 0 1 0-2.8l9.9-9.9a2 2 0 0 1 2.8 0l4.1 4.1a2 2 0 0 1 0 2.8L11.5 19.5"/><path d="M21 20.5H7.5"/>'),
      el('span', { class: 'sc-sep' }),
      el('button', { type: 'button', class: 'sc-tool', title: 'Undo my last line (Ctrl+Z)', html: '<svg class="dw-i" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>', onclick: () => board.undoMine() }),
      extra.clear && (ui.clear = el('button', { type: 'button', class: 'sc-tool', title: 'Clear the board', html: '<svg class="dw-i" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>', onclick: extra.clear })));
    ui.sizes = el('div', { class: 'sc-sizes' });
    for (const s of [3, 8, 16, 32, 60]) ui.sizes.append(el('button', { type: 'button', 'data-s': s, title: `Size ${s}`, html: `<i style="width:${Math.max(4, Math.min(24, s / 1.6))}px;height:${Math.max(4, Math.min(24, s / 1.6))}px"></i>`, onclick: () => { board.tool.size = s; mark(); } }));
    ui.colors = el('div', { class: 'sc-colors' });
    for (const c of L.COLORS) {
      const b = el('button', { type: 'button', 'data-c': c, title: c, onclick: () => { board.tool.color = c; if (board.tool.kind === 'eraser') board.tool.kind = 'pen'; mark(); } });
      b.style.background = c;
      ui.colors.append(b);
    }
    const custom = el('input', { type: 'color', value: '#d8456f', title: 'Any color' });
    custom.addEventListener('input', () => { board.tool.color = custom.value; board.tool.kind = 'pen'; mark(); });
    ui.colors.append(el('label', { class: 'sc-custom', title: 'Pick any color' }, custom));
    function mark() {
      ui.tools.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === board.tool.kind));
      ui.sizes.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.s) === board.tool.size));
      ui.colors.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === board.tool.color));
    }
    mark();
    const bar = el('div', { class: 'sc-bar lv-bar' }, ui.tools, ui.sizes, ui.colors);
    bar.mark = mark;
    bar.ui = ui;
    return bar;
  };

  // Keyboard shortcuts for whichever live board is on screen.
  L.keys = (board, isActive) => {
    document.addEventListener('keydown', (e) => {
      if (!isActive() || W.dialogOpen?.() || e.target.closest?.('input, textarea, select') || !board().canDraw()) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); board().undoMine(); }
      else if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'e') { board().tool.kind = 'eraser'; board().bar?.mark(); }
      else if (!e.ctrlKey && !e.metaKey && !e.altKey && (k === 'b' || k === 'p')) { board().tool.kind = 'pen'; board().bar?.mark(); }
    });
  };

  // ------------------------------------------------------------------ people + chat

  L.avatar = (p, size = 28) => {
    const a = el('span', { class: 'lv-av', title: p.name, style: `width:${size}px;height:${size}px;--c:${p.color}` });
    if (p.avatar) a.append(el('img', { src: p.avatar, alt: '' }));
    else a.textContent = (p.name || '?').trim().charAt(0).toUpperCase();
    return a;
  };

  L.chatBox = (room, opts = {}) => {
    const list = el('div', { class: 'lv-chat-list' });
    const input = el('input', { type: 'text', maxlength: 200, placeholder: opts.placeholder || 'Say something…', autocomplete: 'off' });
    const form = el('form', { class: 'lv-chat-form', onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return; room.send({ t: 'chat', text: v }); input.value = ''; } }, input,
      el('button', { type: 'submit', class: 'small primary', text: opts.button || 'Send' }));
    const box = el('div', { class: 'lv-chat' }, list, form);
    const add = (m) => {
      const row = el('div', { class: 'lv-msg lv-' + (m.kind || 'msg') });
      if (m.kind === 'msg' || m.kind === 'good-chat') {
        const n = el('b', { text: m.name + ': ' });
        n.style.color = m.color;
        row.append(n, document.createTextNode(m.text));
      } else row.textContent = m.text;
      const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      list.append(row);
      while (list.children.length > 150) list.firstChild.remove();
      if (stick) list.scrollTop = list.scrollHeight;
    };
    room.on('hello', (m) => { list.replaceChildren(); m.chat.forEach(add); list.scrollTop = list.scrollHeight; });
    room.on('chat', (m) => add(m.m));
    box.input = input;
    return box;
  };

  // ------------------------------------------------------------------ "make or join a room" screen

  // kind: 'canvas' | 'grapevine' | 'sniff'
  // info: { title, art (svg string), blurb, steps: [..] }
  // onRoom(room) is called with a connected Room.
  L.gate = (kind, info, onRoom) => {
    const err = el('p', { class: 'lv-err', hidden: true });
    const code = el('input', { type: 'text', maxlength: 5, placeholder: 'ABCDE', autocomplete: 'off', spellcheck: 'false', class: 'lv-code-in' });
    code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
    const make = el('button', { type: 'button', class: 'primary lv-big', text: 'Make a room' });
    const join = el('button', { type: 'submit', class: 'lv-big', text: 'Join' });
    const busy = (b) => { make.disabled = join.disabled = b; };
    const go = (c) => {
      err.hidden = true;
      busy(true);
      const room = new Room(kind, c);
      let done = false;
      room.on('hello', () => { if (done) return; done = true; busy(false); remember(kind, c); onRoom(room); });
      room.on('error', (m) => { if (done || !m.fatal) return; done = true; busy(false); forget(kind); err.textContent = m.msg; err.hidden = false; room.close(); });
      room.on('status', (s) => { if (s === 'closed' && !done) { done = true; busy(false); err.textContent = 'Could not reach the room. Check your connection.'; err.hidden = false; } });
    };
    make.addEventListener('click', async () => {
      busy(true);
      try { go(await L.createRoom(kind)); } catch (e) { busy(false); err.textContent = e.message === 'network' ? 'Could not reach WineDog. Check your connection.' : e.message; err.hidden = false; }
    });
    const form = el('form', { class: 'lv-join', onsubmit: (e) => { e.preventDefault(); if (code.value.length !== 5) { err.textContent = 'Room codes are 5 letters.'; err.hidden = false; return; } go(code.value); } }, code, join);
    const node = el('div', { class: 'lv-gate lv-gate-' + kind },
      el('div', { class: 'lv-gate-card' },
        el('div', { class: 'lv-gate-art', html: info.art }),
        el('h2', { text: info.title }),
        el('p', { class: 'muted', text: info.blurb }),
        info.steps && el('ol', { class: 'lv-steps' }, info.steps.map((s) => el('li', { text: s }))),
        make,
        el('div', { class: 'lv-or' }, el('span', { text: 'or join with a code' })),
        form,
        err));
    node.tryRejoin = () => { const c = recall(kind); if (c) go(c); };
    node.focusCode = () => code.focus();
    return node;
  };
  function remember(kind, c) { try { sessionStorage.setItem('wd_room_' + kind, c); } catch {} }
  function forget(kind) { try { sessionStorage.removeItem('wd_room_' + kind); } catch {} }
  function recall(kind) { try { return sessionStorage.getItem('wd_room_' + kind); } catch { return null; } }
  L.forget = forget;

  // An invite link asked for this room (see assets/invite.js). Answers true when the tab should
  // leave the room it's in (if any) and show the gate again, which then joins the invited room.
  L.wanted = (kind, room) => {
    const want = W.wantRoom?.[kind];
    if (!want) return false;
    delete W.wantRoom[kind];
    if (room && room.code === want) return false;
    room?.close();
    return true;
  };

  // Room header: title, code chip (click to copy), people, leave.
  L.header = (room, title, onLeave) => {
    const people = el('div', { class: 'lv-people' });
    const status = el('span', { class: 'lv-status', hidden: true });
    const chip = el('button', { type: 'button', class: 'lv-chip', title: 'Copy the room code', onclick: () => {
      navigator.clipboard?.writeText(room.code).then(() => toast(`Copied ${room.code}. Send it to your friends!`), () => toast('Room code: ' + room.code));
    } }, el('small', { text: 'Room' }), el('b', { text: room.code }), icon('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'));
    const leave = el('button', { type: 'button', class: 'small', text: 'Leave', onclick: () => { forget(room.kind); room.close(); onLeave(); } });
    const invite = window.WDInvite && el('button', { type: 'button', class: 'small primary lv-invite', title: 'Send friends a link into this room', text: 'Invite friends',
      onclick: () => window.WDInvite.open({ kind: room.kind, code: room.code }) });
    const head = el('div', { class: 'sc-top lv-top' }, el('h2', { text: title }), chip, status, people, el('span', { class: 'lv-grow' }), invite, leave);
    const draw = () => {
      people.replaceChildren(...room.players.filter((p) => p.online).map((p) => {
        const a = L.avatar(p, 26);
        if (p.id === room.host) a.classList.add('host');
        a.title = p.name + (p.id === room.host ? ' (host)' : '') + (p.id === room.you ? ' (you)' : '');
        return a;
      }));
    };
    room.on('players', draw);
    room.on('status', (s) => { status.hidden = s === 'open'; status.textContent = s === 'reconnecting' ? 'Reconnecting…' : s === 'closed' ? 'Disconnected' : ''; });
    return head;
  };

  // Copy a finished picture into the Drawing tab as a new document.
  L.openInEditor = async (canvas, name) => {
    if (W.doc?.saved === false && W.history?.list.length > 1 && !(await W.confirm('Replace your drawing?', `This opens the ${name} picture in the Drawing tab, replacing what is there now.`, 'Replace it'))) return;
    W.openTab('draw');
    await W.showEditor();
    const layers = [W.makeLayer(name, canvas)];
    W.doc.w = canvas.width; W.doc.h = canvas.height;
    W.loadDoc({ w: canvas.width, h: canvas.height, layers, name, active: 0, historyName: 'From ' + name });
  };

  // Countdown text for a server deadline.
  L.countdown = (room, node, getDeadline, onLow) => {
    clearInterval(node._t);
    const tick = () => {
      const d = getDeadline();
      if (!d) { node.hidden = true; return; }
      const left = Math.max(0, Math.ceil((d - room.now()) / 1000));
      node.hidden = false;
      node.textContent = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : String(left);
      node.classList.toggle('low', left <= 10);
      if (onLow && left <= 0) onLow();
    };
    tick();
    node._t = setInterval(tick, 250);
  };
})();
