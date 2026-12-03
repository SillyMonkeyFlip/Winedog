// WineDog buddies (browser side). Sent by the Worker only to accounts given buddy access in /dev,
// then run by assets/home.js. Everything the buddies need lives in this one file:
// the walking/climbing engine, the secret #buddies page, the maker, the template and
// the Shimeji converter.
(() => {
  if (window.WDBuddy) return;
  const BOOT = window.WDBuddyBoot || {};
  delete window.WDBuddyBoot;
  const api = BOOT.api;
  const $ = (id) => document.getElementById(id);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null) el.append(c);
    return el;
  };
  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------------------------------------------------------------- sheet layout
  // Every buddy is one PNG: 4 columns x 8 rows of square frames, drawn facing RIGHT.
  const COLS = 4, ROWS = 8, BASE = 64;
  const ROW_INFO = [
    { name: 'Stand', tip: 'Standing still. Frame 3 is a blink, frame 4 is a happy face.', labels: ['Stand', 'Stand 2', 'Blink', 'Happy'] },
    { name: 'Walk', tip: 'A 4-step walk cycle.', labels: ['Step 1', 'Step 2', 'Step 3', 'Step 4'] },
    { name: 'Sit and sleep', tip: 'Frames 1-2 sitting, frames 3-4 sleeping (played as a loop).', labels: ['Sit', 'Sit blink', 'Sleep 1', 'Sleep 2'] },
    { name: 'Fall and land', tip: 'Frames 1-2 falling or thrown, frames 3-4 landing (squash, then recover).', labels: ['Fall 1', 'Fall 2', 'Land', 'Recover'] },
    { name: 'Picked up', tip: 'Held by the scruff. Frame 1 swings left, frame 3 swings right.', labels: ['Swing left', 'Held', 'Swing right', 'Kick'] },
    { name: 'Climb wall', tip: 'Climbing up a wall that is on the RIGHT side of the frame, head up.', labels: ['Climb 1', 'Climb 2', 'Climb 3', 'Climb 4'] },
    { name: 'Ceiling', tip: 'Upside down, feet at the TOP of the frame, crawling to the right.', labels: ['Crawl 1', 'Crawl 2', 'Crawl 3', 'Crawl 4'] },
    { name: 'Tricks', tip: 'Frames 1-2 trick one (a bark), frames 3-4 trick two (a sip of wine).', labels: ['Trick A1', 'Trick A2', 'Trick B1', 'Trick B2'] },
  ];
  const ANIM = {
    stand: { row: 0, frames: [0, 0, 1, 0, 0, 1, 2, 0, 3, 3], fps: 3 },
    walk:  { row: 1, frames: [0, 1, 2, 3], fps: 8 },
    sit:   { row: 2, frames: [0, 0, 0, 1], fps: 2 },
    sleep: { row: 2, frames: [2, 3], fps: 1.2 },
    fall:  { row: 3, frames: [0, 1], fps: 8 },
    land:  { row: 3, frames: [2, 2, 3], fps: 9, once: true },
    drag:  { row: 4, frames: [1, 3], fps: 3 },
    climb: { row: 5, frames: [0, 1, 2, 3], fps: 6 },
    ceil:  { row: 6, frames: [0, 1, 2, 3], fps: 6 },
    bark:  { row: 7, frames: [0, 1], fps: 5 },
    wine:  { row: 7, frames: [2, 2, 3, 3, 3, 2], fps: 1.6 },
  };

  // ---------------------------------------------------------------- settings (saved to the account)
  const DEFAULTS = { on: true, size: 1, multiply: true, max: 8, climb: true, list: { winedog: { on: true, count: 1 } } };
  const S = Object.assign({}, DEFAULTS, BOOT.settings || {});
  S.list = Object.assign({}, BOOT.settings ? {} : DEFAULTS.list, S.list || {});
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try { await api('/api/buddy/settings', { method: 'POST', body: JSON.stringify({ settings: S }) }); }
      catch (e) { toast('Buddy settings could not be saved: ' + (e.message || e)); }
    }, 500);
  }
  const entry = (id) => (S.list[id] ||= { on: false, count: 1 });

  // Fun extras per buddy, set in the editor. Saved buddies keep theirs with the sheet;
  // the built-in WineDog keeps its in the settings.
  const REACTIONS = {
    say: 'Say a line', bark: 'Trick A (bark)', wine: 'Trick B (sip)', jump: 'Jump', spin: 'Spin',
    hearts: 'Hearts', nap: 'Take a nap', zoom: 'Zoom around', copy: 'Make a copy',
  };
  const REACT_DEFAULT = ['say', 'bark', 'hearts', 'jump', 'wine'];
  const WINEDOG_META = {
    phrases: ['Woof!', 'Bark bark!', 'Got any snacks?', '*sniff sniff*', 'Wine time?', 'Pet me!', "I'm a good dog."],
    order: 'random', click: REACT_DEFAULT, grab: 'Hey! Put me down!', thrown: 'Wheee!', land: 'Ta-da!', speed: 1, climb: true,
  };
  const blankMeta = () => ({ phrases: ['Hi!'], order: 'random', click: REACT_DEFAULT.slice(), grab: '', thrown: '', land: '', speed: 1, climb: true });
  function metaOf(id) {
    if (id === 'winedog') return Object.assign({}, WINEDOG_META, S.meta || {});
    return sheets.get(id)?.meta || blankMeta();
  }

  // ---------------------------------------------------------------- sheets
  // id "winedog" is the built-in one; saved ones use their database id (as a string).
  const sheets = new Map(); // id -> { id, name, url?, img?, fs?, updated_at, loading? }
  sheets.set('winedog', { id: 'winedog', name: 'WineDog', url: BOOT.sheet, builtin: true });
  for (const s of BOOT.sheets || []) sheets.set(String(s.id), { id: String(s.id), name: s.name, meta: Object.assign(blankMeta(), s.meta || {}), updated_at: s.updated_at, share: s.share || null });
  for (const id of Object.keys(S.list)) if (!sheets.has(id)) delete S.list[id];

  function loadImage(url) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('bad image')); i.src = url; });
  }
  async function getSheet(id) {
    const s = sheets.get(id);
    if (!s) throw new Error('missing');
    if (s.img) return s;
    if (!s.loading) {
      s.loading = (async () => {
        if (!s.url) s.url = (await api('/api/buddy/sheets/' + encodeURIComponent(id))).image;
        s.img = await loadImage(s.url);
        s.fs = Math.floor(s.img.width / COLS);
        return s;
      })().catch((e) => { s.loading = null; throw e; });
    }
    return s.loading;
  }

  // ---------------------------------------------------------------- engine
  const CSS = `
  #wdb-layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; overflow: hidden; contain: strict; }
  .wdb-buddy { position: absolute; left: 0; top: 0; pointer-events: auto; cursor: grab;
    touch-action: none; user-select: none; -webkit-user-select: none; will-change: transform; }
  .wdb-sprite { position: absolute; inset: 0; background-repeat: no-repeat; image-rendering: pixelated; pointer-events: none; }
  .wdb-bubble { position: absolute; left: 50%; bottom: 100%; transform: translate(-50%, -4px); background: #fff; color: #18181b;
    font: 600 13px/1.3 ui-sans-serif, system-ui, sans-serif; padding: 6px 10px; border-radius: 12px; max-width: 220px; width: max-content;
    text-align: center; box-shadow: 0 4px 14px rgba(0,0,0,.35); pointer-events: none; white-space: pre-wrap; overflow-wrap: anywhere; }
  .wdb-bubble.below { bottom: auto; top: 100%; transform: translate(-50%, 6px); }
  .wdb-bubble.below::after { top: auto; bottom: 100%; border-top-color: transparent; border-bottom-color: #fff; }
  .wdb-bubble::after { content: ''; position: absolute; left: 50%; top: 100%; margin-left: -6px; border: 6px solid transparent; border-top-color: #fff; }
  .wdb-heart { position: absolute; left: 0; top: 0; font-size: 18px; pointer-events: none; color: #e5486f; text-shadow: 0 1px 2px rgba(0,0,0,.4); }
  .wdb-buddy.dragging { cursor: grabbing; }
  .wdb-menu { position: fixed; z-index: 2147483001; background: var(--panel, #131317); border: 1px solid var(--line, #26262e);
    border-radius: 10px; padding: 5px; min-width: 190px; box-shadow: 0 10px 30px rgba(0,0,0,.45); pointer-events: auto; }
  .wdb-menu button { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 8px 10px; border-radius: 6px; font-size: 13.5px; color: var(--text, #e8e8ec); }
  .wdb-menu button:hover { background: var(--panel-2, #1a1a20); }
  .wdb-menu hr { border: 0; border-top: 1px solid var(--line, #26262e); margin: 4px 2px; }
  `;
  document.head.append(h('style', { id: 'wdb-style', text: CSS }));
  const layer = h('div', { id: 'wdb-layer', 'aria-hidden': 'true' });
  document.body.append(layer);

  const G = 2000;                 // gravity, px/s²
  const buddies = [];
  let plats = [];
  const PLAT_SEL = '.panel, .card, .game, .clock, .greeting, .vid-stage-wrap, .map-stage, .frame-wrap, .player-bar, .games-head, .wdb-card, .settings-wrap > h1, .wdb-wrap > h1';

  function scanPlatforms() {
    const ih = innerHeight, iw = innerWidth;
    const W = size();
    const out = [];
    for (const el of document.querySelectorAll(PLAT_SEL)) {
      if (layer.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < W * 0.9 || r.height < 6 || r.top < W * 0.6 || r.top > ih - 20 || r.right < 0 || r.left > iw) continue;
      out.push({ el, left: Math.max(0, r.left), right: Math.min(iw, r.right), top: r.top });
      if (out.length > 200) break;
    }
    plats = out;
  }
  const size = () => Math.round(BASE * (Number(S.size) || 1));

  class Buddy {
    constructor(sheetId, opts = {}) {
      this.sheetId = sheetId;
      this.clone = !!opts.clone;
      this.temp = opts.temp || null; // { url } for maker test buddies
      this.sp = h('div', { class: 'wdb-sprite' });
      this.el = h('div', { class: 'wdb-buddy' }, this.sp);
      layer.append(this.el);
      this.phraseI = 0;
      const W = size();
      this.x = opts.x ?? rnd(W, innerWidth - W);
      this.y = opts.y ?? -10;
      this.vx = opts.vx ?? rnd(-80, 80);
      this.vy = opts.vy ?? 0;
      this.dir = Math.random() < 0.5 ? -1 : 1;
      this.surface = null;
      this.bounces = 0;
      this.set('fall');
      this.ready = false;
      this.load();
      this.bind();
    }
    async load() {
      try {
        if (this.temp) {
          const img = await loadImage(this.temp.url);
          this.sheet = { url: this.temp.url, img, fs: Math.floor(img.width / COLS) };
        } else this.sheet = await getSheet(this.sheetId);
        this.sp.style.backgroundImage = `url("${this.sheet.url}")`;
        this.ready = true;
        this.render();
      } catch { this.remove(); }
    }
    set(state, time) {
      this.state = state;
      this.t = 0;
      this.timer = time ?? 0;
      if (state === 'climb') this.paused = 0;
    }
    remove() {
      this.el.remove();
      const i = buddies.indexOf(this);
      if (i >= 0) buddies.splice(i, 1);
    }
    get meta() { return this.temp ? this.temp.meta : metaOf(this.sheetId); }
    get canClimb() { return S.climb && this.meta.climb !== false; }
    get speed() { return clamp(Number(this.meta.speed) || 1, 0.25, 4) * (this.zoom > 0 ? 3 : 1); }

    say(text, secs) {
      text = String(text || '').trim();
      if (!text) return;
      this.bubble?.remove();
      this.bubble = h('div', { class: 'wdb-bubble', text });
      this.el.append(this.bubble);
      clearTimeout(this.bubbleTimer);
      this.bubbleTimer = setTimeout(() => { this.bubble?.remove(); this.bubble = null; }, (secs || clamp(1.5 + text.length * 0.06, 2, 7)) * 1000);
    }
    nextLine() {
      const lines = (this.meta.phrases || []).filter((x) => String(x).trim());
      if (!lines.length) return '';
      if (this.meta.order === 'order') return lines[this.phraseI++ % lines.length];
      return pick(lines);
    }
    hearts() {
      const W = size();
      for (let i = 0; i < 5; i++) {
        const el = h('span', { class: 'wdb-heart', text: '\u2665' });
        layer.append(el);
        const x0 = this.x + rnd(-W / 3, W / 3), y0 = (this.state === 'ceil' ? this.y + W : this.y - W * 0.7);
        el.animate([
          { transform: `translate(${x0}px, ${y0}px) scale(.6)`, opacity: 1 },
          { transform: `translate(${x0 + rnd(-20, 20)}px, ${y0 - rnd(50, 90)}px) scale(1.1)`, opacity: 0 },
        ], { duration: rnd(900, 1400), delay: i * 90, easing: 'ease-out', fill: 'both' }).onfinish = () => el.remove();
      }
    }
    // Clicked: do one of the reactions picked in the buddy editor.
    react() {
      const grounded = ['stand', 'walk', 'sit', 'sleep', 'land', 'bark', 'wine'].includes(this.state);
      let opts = (this.meta.click || REACT_DEFAULT).filter((r) => REACTIONS[r]);
      if (!grounded) opts = opts.filter((r) => ['say', 'hearts', 'spin'].includes(r));
      if (!opts.length) return;
      const r = pick(opts);
      if (r === 'say') { const t = this.nextLine(); if (t) this.say(t); else this.set('bark', 1.2); }
      else if (r === 'bark') this.set('bark', rnd(1.2, 2));
      else if (r === 'wine') this.set('wine', rnd(2.5, 4));
      else if (r === 'jump') { this.fallOff(rnd(-60, 60), -rnd(650, 900)); }
      else if (r === 'spin') this.sp.animate([{ rotate: '0deg' }, { rotate: (this.dir < 0 ? '-' : '') + '360deg' }], { duration: 600, easing: 'ease-in-out' });
      else if (r === 'hearts') this.hearts();
      else if (r === 'nap') this.set('sleep', rnd(6, 14));
      else if (r === 'zoom') { this.zoom = 2.5; this.set('walk', 2.5); }
      else if (r === 'copy') spawnClone(this, true);
      if (r !== 'say' && this.meta.sayOnClick) { const t = this.nextLine(); if (t) this.say(t); }
    }

    fallOff(vx = 0, vy = 0) { this.vx = vx; this.vy = vy; this.surface = null; this.set('fall'); }

    // What to do next while standing on something.
    think() {
      const r = Math.random();
      if (r < 0.28) this.set('stand', rnd(1.5, 4));
      else if (r < 0.7) { this.set('walk', rnd(2, 7)); if (Math.random() < 0.4) this.dir *= -1; }
      else if (r < 0.82) this.set('sit', rnd(3, 8));
      else if (r < 0.88) this.set('sleep', rnd(6, 16));
      else if (r < 0.95) this.set('bark', rnd(1, 2));
      else this.set('wine', rnd(3, 5));
    }

    update(dt) {
      const W = size(), iw = innerWidth, ih = innerHeight;
      this.t += dt;
      const st = this.state;
      if (st === 'drag') return;

      if (st === 'fall') {
        this.vy = Math.min(this.vy + G * dt, 2600);
        let nx = this.x + this.vx * dt;
        let ny = this.y + this.vy * dt;
        // Side walls: bounce, or grab on if thrown hard.
        for (const side of [-1, 1]) {
          const edge = side < 0 ? W / 2 : iw - W / 2;
          if ((side < 0 && nx < edge) || (side > 0 && nx > edge)) {
            if (this.canClimb && Math.abs(this.vx) > 260 && Math.random() < 0.6) {
              this.dir = side; this.x = side < 0 ? 0 : iw; this.y = clamp(ny - W / 2, W / 2, ih - W / 2);
              this.set('climb', rnd(2, 6)); return;
            }
            nx = edge; this.vx = -this.vx * 0.45;
          }
        }
        // Ceiling
        if (ny - W < 0 && this.vy < 0) {
          if (this.canClimb && this.vy < -900 && Math.random() < 0.5) {
            this.x = clamp(nx, W / 2, iw - W / 2); this.y = 0; this.dir = this.vx < 0 ? -1 : 1;
            this.set('ceil', rnd(2, 6)); return;
          }
          ny = W; this.vy = 0;
        }
        // Landing on the bottom of the window or on top of a panel / tile.
        if (this.vy > 0) {
          let land = null;
          if (ny >= ih) land = { top: ih, el: null };
          for (const p of plats) {
            if (this.y <= p.top + 1 && ny >= p.top && nx > p.left + W * 0.15 && nx < p.right - W * 0.15 && (!land || p.top < land.top)) land = p;
          }
          if (land) {
            ny = land.top;
            if (this.vy > 1300 && this.bounces < 2) { this.vy = -this.vy * 0.32; this.vx *= 0.6; this.bounces++; }
            else { this.vy = 0; this.vx = 0; this.bounces = 0; this.surface = land.el ? { el: land.el } : null; this.set('land'); }
          }
        }
        this.x = nx; this.y = ny;
        return;
      }

      if (st === 'climb') {
        const side = this.dir;
        this.x = side < 0 ? 0 : iw;
        this.paused -= dt;
        if (this.paused <= 0 && Math.random() < dt * 0.4) this.paused = rnd(0.6, 2);
        if (this.paused <= 0) this.y -= 32 * this.speed * (W / BASE) * dt;
        this.y = Math.min(this.y, ih - W / 2);
        this.timer -= dt;
        if (this.y - W / 2 <= 0) { this.y = 0; this.x = side < 0 ? W / 2 : iw - W / 2; this.dir = -side; this.set('ceil', rnd(3, 9)); }
        else if (this.timer <= 0 && Math.random() < dt * 0.35) this.fallOff(-side * 140, -60);
        return;
      }

      if (st === 'ceil') {
        this.y = 0;
        this.x += this.dir * 34 * this.speed * (W / BASE) * dt;
        if (this.x < W / 2 || this.x > iw - W / 2) { this.x = clamp(this.x, W / 2, iw - W / 2); this.dir *= -1; }
        this.timer -= dt;
        if (this.timer <= 0 && Math.random() < dt * 0.5) this.fallOff(0, 0);
        return;
      }

      // ---- on the ground or on a platform
      let left = W / 2, right = iw - W / 2;
      if (this.surface) {
        const el = this.surface.el;
        const r = el.isConnected ? el.getBoundingClientRect() : null;
        if (!r || r.width === 0 || this.x < r.left || this.x > r.right || r.top > ih || r.top < 0) { this.fallOff(this.dir * 40, 0); return; }
        this.y = r.top;
        left = Math.max(left, r.left + W * 0.25); right = Math.min(right, r.right - W * 0.25);
      } else this.y = ih;

      if (st === 'land') { if (this.t * ANIM.land.fps >= ANIM.land.frames.length) { this.think(); if (Math.random() < 0.15) this.say(this.meta.land); } return; }

      if (st === 'walk') {
        if (this.zoom > 0) this.zoom -= dt;
        this.x += this.dir * 42 * this.speed * (W / BASE) * dt;
        const hitL = this.x < left, hitR = this.x > right;
        if (hitL || hitR) {
          this.x = clamp(this.x, left, right);
          const atScreenEdge = (hitL && left <= W / 2 + 1) || (hitR && right >= iw - W / 2 - 1);
          if (atScreenEdge && !this.surface && this.canClimb && Math.random() < 0.45) {
            this.x = hitL ? 0 : iw; this.y = ih - W / 2; this.set('climb', rnd(2, 6)); return;
          }
          if (this.surface && !atScreenEdge && Math.random() < 0.5) { this.x += this.dir * W * 0.3; this.fallOff(this.dir * 60, -120); return; }
          this.dir *= -1;
        }
      } else this.x = clamp(this.x, Math.min(left, right), Math.max(left, right));

      this.timer -= dt;
      if (this.timer <= 0) this.think();
    }

    frame() {
      if (this.state === 'drag') {
        const v = this.dragVx || 0;
        return { row: 4, col: v < -120 ? 0 : v > 120 ? 2 : ANIM.drag.frames[Math.floor(this.t * ANIM.drag.fps) % 2] };
      }
      const a = ANIM[this.state] || ANIM.stand;
      let i = Math.floor(this.t * a.fps * (this.state === 'walk' ? Math.sqrt(this.speed) : 1));
      if (this.state === 'climb' && this.paused > 0) i = 0;
      i = a.once ? Math.min(i, a.frames.length - 1) : i % a.frames.length;
      return { row: a.row, col: a.frames[i] };
    }

    render() {
      if (!this.ready) return;
      const W = size();
      const { row, col } = this.frame();
      const s = this.el.style, ss = this.sp.style;
      if (this._w !== W) {
        this._w = W;
        s.width = s.height = W + 'px';
        ss.backgroundSize = `${W * COLS}px ${W * ROWS}px`;
      }
      const pos = `${-col * W}px ${-row * W}px`;
      if (this._pos !== pos) { ss.backgroundPosition = pos; this._pos = pos; }
      let left, top, flip;
      const st = this.state;
      if (st === 'climb') { flip = this.dir < 0; left = this.dir < 0 ? this.x : this.x - W; top = this.y - W / 2; }
      else if (st === 'ceil') { flip = this.dir < 0; left = this.x - W / 2; top = this.y; }
      else { flip = this.dir < 0; left = this.x - W / 2; top = this.y - W; }
      s.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      if (this.bubble) this.bubble.classList.toggle('below', top < 70);
      if (this._flip !== flip) { ss.transform = flip ? 'scaleX(-1)' : ''; this._flip = flip; }
    }

    bind() {
      const el = this.el;
      let down = null, samples = [], press = null;
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        closeMenu();
        el.setPointerCapture(e.pointerId);
        down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
        samples = [{ x: e.clientX, y: e.clientY, t: down.t }];
        press = setTimeout(() => { if (down && !down.moved) { const d = down; down = null; this.fallOff(0, 0); openMenu(this, d.x, d.y); } }, 650);
      });
      el.addEventListener('pointermove', (e) => {
        if (!down) return;
        if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) return;
        if (!down.moved) { down.moved = true; clearTimeout(press); this.surface = null; this.set('drag'); el.classList.add('dragging'); this.say(this.meta.grab); }
        const now = performance.now();
        samples.push({ x: e.clientX, y: e.clientY, t: now });
        while (samples.length > 2 && now - samples[0].t > 90) samples.shift();
        const a = samples[0];
        this.dragVx = (e.clientX - a.x) / Math.max(0.016, (now - a.t) / 1000);
        this.x = e.clientX;
        this.y = e.clientY + size() * 0.8;
        this.dir = 1;
      });
      const up = (e) => {
        clearTimeout(press);
        if (!down) return;
        const d = down; down = null;
        el.classList.remove('dragging');
        if (!d.moved) { this.react(); return; }
        const now = performance.now();
        const a = samples[0];
        const secs = Math.max(0.016, (now - a.t) / 1000);
        let vx = (e.clientX - a.x) / secs, vy = (e.clientY - a.y) / secs;
        if (now - samples[samples.length - 1].t > 120) vx = vy = 0; // held still before letting go
        this.dir = vx < 0 ? -1 : 1;
        this.fallOff(clamp(vx, -2400, 2400), clamp(vy, -2400, 2400));
        if (Math.hypot(vx, vy) > 700) this.say(this.meta.thrown); else if (this.bubble) { this.bubble.remove(); this.bubble = null; }
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(this, e.clientX, e.clientY); });
    }
  }

  // ---------------------------------------------------------------- right-click menu
  let menu = null;
  function closeMenu() { menu?.remove(); menu = null; }
  function openMenu(b, x, y) {
    closeMenu();
    const name = b.temp ? 'Test buddy' : (sheets.get(b.sheetId)?.name || 'Buddy');
    const item = (text, fn) => h('button', { type: 'button', text, onclick: () => { closeMenu(); fn(); } });
    menu = h('div', { class: 'wdb-menu', role: 'menu' },
      h('div', { class: 'muted small', style: 'padding:6px 10px 4px', text: name }),
      item('Say something', () => b.say(b.nextLine() || '...')),
      item('Do a trick', () => b.set(pick(['bark', 'wine']), rnd(1.5, 3))),
      item('Take a nap', () => { if (['stand', 'walk', 'sit', 'land', 'bark', 'wine'].includes(b.state)) b.set('sleep', rnd(8, 20)); }),
      item('Make another one', () => spawnClone(b, true)),
      h('hr'),
      item('Put this one away', () => putAway(b)),
      item('Put all buddies away', () => setMaster(false)),
      h('hr'),
      item('Buddy page', () => { location.hash = '#buddies'; }),
    );
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = clamp(x, 4, innerWidth - r.width - 4) + 'px';
    menu.style.top = clamp(y, 4, innerHeight - r.height - 4) + 'px';
  }
  document.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  function putAway(b) {
    if (b.temp || b.clone) { b.remove(); return; }
    const en = entry(b.sheetId);
    b.remove();
    if (en.count > 1) en.count--; else en.on = false;
    save(); renderPage();
    toast(en.on ? 'Put one away' : `${sheets.get(b.sheetId)?.name || 'Buddy'} is off. Turn it back on from the buddy page.`);
  }

  function spawnClone(b, manual) {
    if (buddies.length >= (Number(S.max) || 8)) { if (manual) toast(`That's the most buddies at once (${S.max}). You can change it on the buddy page.`); return; }
    const c = new Buddy(b.sheetId, { clone: true, temp: b.temp, x: b.x, y: b.state === 'ceil' ? size() : b.state === 'climb' ? b.y + size() / 2 : b.y - 2, vx: rnd(-260, 260), vy: -rnd(500, 800) });
    buddies.push(c);
    if (!b.temp && ['stand', 'walk', 'sit', 'sleep'].includes(b.state)) b.set('bark', 1.2);
  }

  // Keep the right number of each buddy on screen.
  function sync() {
    const want = new Map();
    if (S.on) for (const [id, en] of Object.entries(S.list)) if (en.on && sheets.has(id)) want.set(id, clamp(Number(en.count) || 1, 1, 10));
    for (const b of [...buddies]) {
      if (b.temp) continue;
      if (!want.has(b.sheetId)) b.remove();
    }
    for (const [id, n] of want) {
      const mine = buddies.filter((b) => b.sheetId === id && !b.clone && !b.temp);
      for (let i = mine.length; i < n; i++) buddies.push(new Buddy(id));
      for (let i = n; i < mine.length; i++) mine[i].remove();
    }
  }
  function setMaster(on) {
    S.on = on;
    if (!on) for (const b of [...buddies]) b.remove();
    sync(); save(); renderPage();
    toast(on ? 'Buddies on' : 'Buddies off. Turn them back on in Settings or on the buddy page.');
  }

  let last = performance.now(), scanT = 0, multT = 0, raf = 0;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!buddies.length) return;
    scanT -= dt;
    if (scanT <= 0) { scanT = 0.4; scanPlatforms(); }
    multT -= dt;
    if (multT <= 0) {
      multT = 1;
      if (S.multiply && buddies.length < (Number(S.max) || 8) && Math.random() < 1 / 150) {
        const parent = pick(buddies.filter((b) => !b.temp && ['stand', 'walk', 'sit'].includes(b.state)));
        if (parent) spawnClone(parent, false);
      }
    }
    for (const b of [...buddies]) { if (b.ready) b.update(dt); b.render(); }
  }
  raf = requestAnimationFrame(loop);
  addEventListener('resize', () => { scanT = 0; });

  // ================================================================ secret page (#buddies)
  const PAGE_CSS = `
  .wdb-wrap { max-width: 1100px; margin: 0 auto; padding: 28px 32px 80px; }
  .wdb-wrap > h1 { font-size: 22px; margin: 0 0 4px; }
  .wdb-wrap h2 { font-size: 15px; margin: 0 0 6px; }
  .wdb-wrap .panel { margin-bottom: 18px; }
  .wdb-top { display: flex; flex-wrap: wrap; gap: 18px 28px; align-items: center; }
  .wdb-top .field { margin: 0; }
  .wdb-top label { margin: 0 0 6px; }
  .wdb-switch { display: inline-flex; align-items: center; gap: 10px; cursor: pointer; font-size: 14px; color: var(--text); margin: 0; letter-spacing: 0; }
  .wdb-switch input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .wdb-switch i { width: 40px; height: 22px; border-radius: 22px; background: var(--line); position: relative; transition: background .15s; flex: none; }
  .wdb-switch i::after { content: ''; position: absolute; left: 3px; top: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--muted); transition: transform .15s, background .15s; }
  .wdb-switch input:checked + i { background: var(--accent); }
  .wdb-switch input:checked + i::after { transform: translateX(18px); background: var(--accent-text); }
  .wdb-switch input:focus-visible + i { outline: 2px solid var(--focus); outline-offset: 2px; }
  .wdb-switch.big { font-size: 16px; font-weight: 600; }
  .wdb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px; margin-top: 14px; }
  .wdb-card { background: var(--panel-2); border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .wdb-card.off { opacity: .6; }
  .wdb-card canvas { width: 100%; aspect-ratio: 2 / 1; background: var(--bg); border-radius: 8px; image-rendering: pixelated; }
  .wdb-card .nm { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wdb-card .row { justify-content: space-between; }
  .wdb-card .acts { display: flex; flex-wrap: wrap; gap: 6px; }
  .wdb-step { display: inline-flex; align-items: center; gap: 4px; }
  .wdb-step button { padding: 2px 9px; }
  .wdb-step span { min-width: 18px; text-align: center; font-variant-numeric: tabular-nums; }
  .wdb-share { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; border-top: 1px solid var(--line); padding-top: 8px; }
  .wdb-code { font-family: ui-monospace, monospace; letter-spacing: .12em; font-size: 14px; }
  .wdb-found { display: flex; gap: 14px; align-items: center; margin-top: 12px; }
  .wdb-found canvas { width: 160px; aspect-ratio: 2 / 1; background: var(--bg); border-radius: 8px; image-rendering: pixelated; }
  .wdb-found .nm { font-weight: 600; }
  .wdb-new { align-items: stretch; justify-content: center; border-style: dashed; }
  .wdb-new button { width: 100%; }
  .wdb-xyz { display: flex; gap: 8px; max-width: 640px; }
  .wdb-xyz input { flex: 1; min-width: 0; }
  .wdb-steps { margin: 6px 0 12px; padding-left: 22px; line-height: 1.7; }
  .wdb-steps a { color: var(--accent, #e8708c); }
  .wdb-maker { display: grid; grid-template-columns: minmax(280px, 460px) 1fr; gap: 22px; align-items: start; }
  @media (max-width: 900px) { .wdb-maker { grid-template-columns: 1fr; } .wdb-wrap { padding: 20px 14px 60px; } }
  .wdb-ed { width: 100%; max-width: 460px; aspect-ratio: 1; display: block; border-radius: 10px; border: 1px solid var(--line); touch-action: none; image-rendering: pixelated; cursor: crosshair; background: #2a2a31; }
  .wdb-tools { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 10px 0; }
  .wdb-tools input[type=color] { width: 42px; height: 34px; padding: 2px; }
  .wdb-pal { display: flex; flex-wrap: wrap; gap: 4px; }
  .wdb-pal button { width: 22px; height: 22px; padding: 0; border-radius: 5px; }
  .wdb-frames { display: grid; grid-template-columns: 110px repeat(4, 52px); gap: 6px 6px; align-items: center; }
  .wdb-frames .lbl { font-size: 12px; color: var(--muted); line-height: 1.2; }
  .wdb-frames canvas { width: 52px; height: 52px; border-radius: 7px; border: 2px solid var(--line); background: var(--bg); image-rendering: pixelated; cursor: pointer; }
  .wdb-frames canvas.on { border-color: var(--accent); }
  .wdb-frames canvas.drop { border-style: dashed; border-color: var(--accent); }
  .wdb-prev { width: 128px; height: 128px; background: var(--bg); border-radius: 10px; image-rendering: pixelated; border: 1px solid var(--line); }
  .wdb-extras textarea { min-height: 110px; }
  .wdb-checks { display: flex; flex-wrap: wrap; gap: 4px 16px; }
  .wdb-checks .check { margin: 2px 0; }
  .wdb-tip { font-size: 12.5px; color: var(--muted); margin: 6px 0 0; }
  .wdb-tpl { display: grid; grid-template-columns: auto 1fr; gap: 18px; align-items: start; }
  .wdb-tpl canvas { width: 160px; image-rendering: pixelated; border-radius: 8px; background: #fff; }
  .wdb-tpl ol { margin: 0; padding-left: 20px; font-size: 13.5px; line-height: 1.6; }
  @media (max-width: 640px) { .wdb-tpl { grid-template-columns: 1fr; } }
  `;
  document.head.append(h('style', { id: 'wdb-page-style', text: PAGE_CSS }));

  const view = h('main', { class: 'view', id: 'view-buddies', 'data-extra': '', 'data-tab': 'buddies', hidden: true });
  const wrap = h('div', { class: 'wdb-wrap' });
  view.append(wrap);
  (document.querySelector('#home.app') || document.querySelector('.app') || document.body).append(view);

  const switchEl = (checked, label, onchange, big) => {
    const input = h('input', { type: 'checkbox' });
    input.checked = !!checked;
    input.addEventListener('change', () => onchange(input.checked));
    return h('label', { class: 'wdb-switch' + (big ? ' big' : '') }, input, h('i'), label ? h('span', { text: label }) : null);
  };
  const seg = (opts, value, onpick) => {
    const box = h('div', { class: 'seg' });
    for (const [v, label] of opts) {
      const b = h('button', { type: 'button', class: String(v) === String(value) ? 'on' : '', text: label });
      b.addEventListener('click', () => { box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); onpick(v); });
      box.append(b);
    }
    return box;
  };
  const fileBtn = (label, accept, multiple, onfiles, dir) => {
    const input = h('input', { type: 'file', accept, multiple: multiple || false });
    if (dir) { input.webkitdirectory = true; input.removeAttribute('accept'); }
    input.addEventListener('change', () => { const f = [...input.files]; input.value = ''; if (f.length) onfiles(f); });
    return h('label', { class: 'filebtn' }, input, label);
  };
  function download(url, name) {
    const a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
  }

  // Little animated previews on the buddy cards.
  const previews = new Set();
  function previewCanvas(getImg, row = 1, frames = [0, 1, 2, 3], fps = 6) {
    const c = h('canvas', { width: 128, height: 64 });
    c._draw = (t) => {
      const img = getImg();
      if (!img) return;
      const fs = Math.floor(img.width / COLS);
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, 128, 64);
      const f = frames[Math.floor(t * fps) % frames.length];
      g.drawImage(img, f * fs, row * fs, fs, fs, 32, 0, 64, 64);
    };
    previews.add(c);
    return c;
  }
  (function tick(now) {
    requestAnimationFrame(tick);
    if (view.hidden) return;
    for (const c of previews) { if (!c.isConnected) previews.delete(c); else c._draw(now / 1000); }
  })(0);

  function renderPage() {
    if (view.hidden) { renderSettings(); return; }
    const scroll = document.scrollingElement.scrollTop;
    const keepMaker = maker.box && maker.box.isConnected ? maker.box : null;
    wrap.replaceChildren(
      h('h1', { text: 'Buddies' }),
      h('p', { class: 'muted settings-note', text: 'Only people with buddy access can see this page. Buddies walk around every WineDog page. Drag them, throw them, click them, right-click for more. Everything here is saved to your account, so it follows you to other devices.' }),

      h('section', { class: 'panel' },
        h('div', { class: 'wdb-top' },
          switchEl(S.on, S.on ? 'Buddies are on' : 'Buddies are off', (v) => setMaster(v), true),
          h('div', { class: 'field' }, h('label', { text: 'Size' }),
            seg([[0.75, 'Small'], [1, 'Normal'], [1.5, 'Big'], [2, 'Huge']], S.size, (v) => { S.size = v; save(); })),
          h('div', { class: 'field' }, h('label', { text: `Most at once: ${S.max}` }),
            (() => { const r = h('input', { type: 'range', min: 1, max: 30, value: S.max, style: 'width:160px;padding:0' });
              r.addEventListener('input', () => { S.max = Number(r.value); r.previousSibling.textContent = `Most at once: ${S.max}`; save(); });
              return r; })()),
          switchEl(S.multiply, 'They multiply sometimes', (v) => { S.multiply = v; save(); }),
          switchEl(S.climb, 'Climb walls and ceiling', (v) => { S.climb = v; save(); }),
          h('button', { type: 'button', class: 'small', text: 'Call them back', onclick: () => { for (const b of [...buddies]) b.remove(); sync(); } }),
        ),
      ),

      h('section', { class: 'panel' },
        h('h2', { text: 'Your buddies' }),
        h('p', { class: 'muted small', text: 'Switch each buddy on or off, and pick how many of it walk around.' }),
        h('div', { class: 'wdb-grid' },
          ...[...sheets.values()].map(card),
          h('div', { class: 'wdb-card wdb-new' },
            h('button', { type: 'button', class: 'primary', text: '+ New buddy', onclick: () => openMaker({ name: 'My buddy', fs: BASE, meta: blankMeta() }) }),
            fileBtn('Upload a sprite sheet', 'image/png,image/*', false, (f) => importSheet(f[0])),
            fileBtn('Convert a Shimeji (.zip)', '.zip,application/zip,image/png', true, (f) => convertShimeji(f)),
            fileBtn('Convert a Shimeji folder', '', true, (f) => convertShimeji(f), true),
            fileBtn('Convert an RPG Maker sprite', 'image/png,image/*', false, (f) => convertRpgMaker(f[0])),
          ),
        ),
      ),

      sharePanel(),
      xyzPanel(),

      keepMaker || h('div', { id: 'wdb-maker-slot' }),
      templatePanel(),
    );
    document.scrollingElement.scrollTop = scroll;
    renderSettings();
  }

  function card(s) {
    const en = entry(s.id);
    if (!s.img && !s.loading) getSheet(s.id).catch(() => {});
    const countBox = h('span', { text: String(en.count || 1) });
    const step = (d) => { en.count = clamp((en.count || 1) + d, 1, 10); countBox.textContent = en.count; save(); sync(); };
    const el = h('div', { class: 'wdb-card' + (en.on ? '' : ' off') },
      previewCanvas(() => s.img),
      h('div', { class: 'nm', text: s.name, title: s.name }),
      h('div', { class: 'row' },
        switchEl(en.on, en.on ? 'On' : 'Off', (v) => { en.on = v; if (v && !S.on) S.on = true; save(); sync(); renderPage(); }),
        h('div', { class: 'wdb-step', title: 'How many' },
          h('button', { type: 'button', class: 'small', text: '−', onclick: () => step(-1) }), countBox,
          h('button', { type: 'button', class: 'small', text: '+', onclick: () => step(1) }))),
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'small', text: 'Edit', onclick: () => editSheet(s) }),
        h('button', { type: 'button', class: 'small', text: 'Download', onclick: async () => { const x = await getSheet(s.id); download(x.url, fileName(s.name)); } }),
        s.builtin ? null : h('button', { type: 'button', class: 'small', text: s.share ? 'Shared' : 'Share', title: 'Get a code so other people can add this buddy', onclick: () => shareSheet(s) }),
        s.builtin ? null : h('button', { type: 'button', class: 'small danger', text: 'Delete', onclick: () => deleteSheet(s) })),
      s.share ? h('div', { class: 'wdb-share' },
        h('span', { class: 'muted small', text: 'Share code' }),
        h('b', { class: 'wdb-code', text: s.share }),
        h('button', { type: 'button', class: 'small', text: 'Copy', onclick: () => copyCode(s.share) }),
        h('button', { type: 'button', class: 'small', text: 'Stop', title: 'Stop sharing. The code stops working; copies people already added stay theirs.', onclick: () => unshareSheet(s) })) : null,
    );
    return el;
  }

  // ---------------------------------------------------------------- sharing
  async function copyCode(code) {
    try { await navigator.clipboard.writeText(code); toast(`Copied ${code}. Send it to a friend: they type it on their Buddies page.`); }
    catch { toast(`The share code is ${code}`); }
  }
  async function shareSheet(s) {
    try {
      const r = await api(`/api/buddy/sheets/${s.id}/share`, { method: 'POST' });
      s.share = r.code;
      renderPage();
      copyCode(r.code);
    } catch (e) { toast(e.message || 'Could not share it'); }
  }
  async function unshareSheet(s) {
    try {
      await api(`/api/buddy/sheets/${s.id}/share`, { method: 'DELETE' });
      s.share = null;
      renderPage();
      toast(`${s.name} is not shared any more`);
    } catch (e) { toast(e.message || 'Could not stop sharing it'); }
  }
  function sharePanel() {
    const inp = h('input', { type: 'text', maxlength: 12, placeholder: 'Share code, like K7QX2M', spellcheck: 'false', autocomplete: 'off', style: 'text-transform:uppercase;letter-spacing:.12em;max-width:220px' });
    const look = h('button', { type: 'button', class: 'primary', text: 'Look it up' });
    const out = h('div', { class: 'wdb-found' });
    const run = async () => {
      const code = inp.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!code || look.disabled) return;
      look.disabled = true;
      try {
        const r = await api('/api/buddy/shared/' + encodeURIComponent(code));
        const img = await loadImage(r.image);
        const add = h('button', { type: 'button', class: 'primary small', text: 'Add to my buddies' });
        add.addEventListener('click', async () => {
          add.disabled = true;
          try {
            const a = await api(`/api/buddy/shared/${encodeURIComponent(r.code)}/add`, { method: 'POST' });
            const ns = { id: String(a.id), name: a.name, meta: Object.assign(blankMeta(), a.meta || {}), url: r.image, img, fs: Math.floor(img.width / COLS), updated_at: a.updated_at };
            sheets.set(ns.id, ns);
            S.list[ns.id] = { on: true, count: 1 };
            S.on = true;
            save(); sync(); renderPage();
            toast(`${a.name} added to your buddies`);
          } catch (e) { add.disabled = false; toast(e.message || 'Could not add it'); }
        });
        out.replaceChildren(
          previewCanvas(() => img),
          h('div', {},
            h('div', { class: 'nm', text: r.name }),
            h('div', { class: 'muted small', text: r.mine ? 'This is one of yours.' : `Shared by ${r.from}` }),
            h('div', { style: 'margin-top:8px' }, add)));
      } catch (e) { out.replaceChildren(h('p', { class: 'error', text: e.message || 'Not found' })); }
      finally { look.disabled = false; }
    };
    look.addEventListener('click', run);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    return h('section', { class: 'panel' },
      h('h2', { text: 'Share buddies' }),
      h('p', { class: 'muted small', text: 'Press Share on one of your buddies to get its code, then send the code to a friend. They type it here to add their own copy. Friends need buddy access too.' }),
      h('div', { class: 'wdb-xyz' }, inp, look),
      out);
  }
  const fileName = (n) => (String(n).replace(/[^\w\- ]+/g, '').trim() || 'buddy') + '.png';

  async function deleteSheet(s) {
    if (!confirm(`Delete ${s.name}? This can't be undone.`)) return;
    try {
      await api('/api/buddy/sheets/' + s.id, { method: 'DELETE' });
      sheets.delete(s.id);
      delete S.list[s.id];
      for (const b of [...buddies]) if (b.sheetId === s.id) b.remove();
      save(); renderPage();
      toast(`${s.name} deleted`);
    } catch (e) { toast(e.message); }
  }

  // ---------------------------------------------------------------- Settings tab switch
  function renderSettings() {
    const host = document.querySelector('#view-settings .settings-wrap');
    if (!host) return;
    let p = $('wdb-settings');
    if (!p) {
      p = h('section', { class: 'panel', id: 'wdb-settings' });
      const after = host.querySelector('.panel');
      if (after) after.after(p); else host.append(p);
    }
    p.replaceChildren(
      h('h2', { text: 'Buddies' }),
      h('p', { class: 'muted small', text: 'Little friends that walk around WineDog. Saved to your account.' }),
      switchEl(S.on, 'Show buddies', (v) => setMaster(v)),
    );
  }

  // ---------------------------------------------------------------- template
  function makeTemplate(fs) {
    // Everything on the template is very faint (alpha under 32). Uploading a sheet removes
    // pixels that faint, so you can draw straight on top of the template.
    const c = h('canvas', { width: fs * COLS, height: fs * ROWS });
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const base = sheets.get('winedog').img;
    for (let r = 0; r < ROWS; r++) for (let col = 0; col < COLS; col++) {
      const x = col * fs, y = r * fs;
      g.fillStyle = (r + col) % 2 ? 'rgba(120,70,200,0.05)' : 'rgba(120,70,200,0.09)';
      g.fillRect(x, y, fs, fs);
      if (base) { g.globalAlpha = 0.1; g.drawImage(base, col * BASE, r * BASE, BASE, BASE, x, y, fs, fs); g.globalAlpha = 1; }
      g.fillStyle = 'rgba(120,70,200,0.11)';
      // where the feet go: floor rows at the bottom, climbing at the right, ceiling at the top
      if (r === 5) g.fillRect(x + fs - 1, y, 1, fs);
      else if (r === 6) g.fillRect(x, y, fs, 1);
      else g.fillRect(x, y + fs - 1, fs, 1);
      g.font = `bold ${Math.max(7, Math.round(fs / 9))}px sans-serif`;
      g.fillText(`${r + 1}.${col + 1} ${ROW_INFO[r].labels[col]}`, x + 3, y + Math.max(8, Math.round(fs / 9)) + 2);
    }
    return c;
  }
  function templatePanel() {
    const show = h('canvas', { width: BASE * COLS, height: BASE * ROWS });
    const paint = () => {
      const c = makeTemplate(BASE);
      const g = show.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      // Shown darker here so you can read it; the downloaded file is faint.
      for (let i = 0; i < 4; i++) g.drawImage(c, 0, 0);
    };
    paint();
    if (!sheets.get('winedog').img) getSheet('winedog').then(paint).catch(() => {});
    return h('section', { class: 'panel' },
      h('h2', { text: 'Make your own: the template' }),
      h('div', { class: 'wdb-tpl' },
        show,
        h('div', {},
          h('p', { class: 'muted small', style: 'margin-top:0', text: 'A buddy is one PNG picture: 4 columns by 8 rows of square frames, drawn facing RIGHT on a see-through background. Frames can be any size (64 or 128 pixels work best). Draw it in any art app, or right here with + New buddy.' }),
          h('ol', {}, ...ROW_INFO.map((r) => h('li', {}, h('b', { text: r.name + ': ' }), r.tip))),
          h('p', { class: 'wdb-tip', text: 'The template has a faint WineDog in every box to show the size and where the feet go. Draw over it: anything that faint is removed when you upload, so you don\'t need to erase the guide. You can also upload a separate picture for each pose in the editor.' }),
          h('div', { class: 'row wrap-row', style: 'margin-top:12px;flex-wrap:wrap' },
            h('button', { type: 'button', class: 'small primary', text: 'Download template (64 px)', onclick: async () => { await getSheet('winedog').catch(() => {}); download(makeTemplate(64).toDataURL('image/png'), 'buddy-template-64.png'); } }),
            h('button', { type: 'button', class: 'small', text: 'Template (128 px)', onclick: async () => { await getSheet('winedog').catch(() => {}); download(makeTemplate(128).toDataURL('image/png'), 'buddy-template-128.png'); } }),
            h('button', { type: 'button', class: 'small', text: 'WineDog example sheet', onclick: () => download(sheets.get('winedog').url, 'WineDog buddy.png') })),
        ),
      ),
    );
  }

  // Turn any picture into a sheet canvas: drop the faint template guide, keep the 4x8 grid.
  async function sheetFromImage(img) {
    let fs = Math.round(img.width / COLS);
    if (Math.abs(img.height / ROWS - fs) > 2) throw new Error(`That picture is ${img.width}x${img.height}. A buddy sheet is 4 frames wide and 8 frames tall (like 256x512 or 512x1024).`);
    const target = clamp(fs, 16, 256);
    const c = h('canvas', { width: target * COLS, height: target * ROWS });
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = target < fs;
    g.drawImage(img, 0, 0, c.width, c.height);
    stripFaint(g, c.width, c.height);
    return { canvas: c, fs: target };
  }
  function stripFaint(g, w, hh) {
    const d = g.getImageData(0, 0, w, hh);
    for (let i = 3; i < d.data.length; i += 4) if (d.data[i] < 32) { d.data[i] = 0; d.data[i - 1] = d.data[i - 2] = d.data[i - 3] = 0; }
    g.putImageData(d, 0, 0);
  }
  async function importSheet(file) {
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      URL.revokeObjectURL(url);
      const { canvas, fs } = await sheetFromImage(img);
      openMaker({ name: file.name.replace(/\.[^.]+$/, '').slice(0, 40), fs, canvas, meta: blankMeta() });
      toast('Sheet loaded. Check it in the editor, then press Save.');
    } catch (e) { toast(e.message || "That picture couldn't be used."); }
  }

  // ---------------------------------------------------------------- RPG Maker converter
  // An RPG Maker VX / VX Ace / MV / MZ character is a 3x4 grid: columns are step, stand, step;
  // rows face down, left, right, up. Files without a "$" in front usually hold 8 characters
  // (4 across, 2 down), so we ask which one to use.
  async function convertRpgMaker(file) {
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      URL.revokeObjectURL(url);
      const base = file.name.replace(/\.[^.]+$/, '').replace(/^[!$]+/, '');
      const single = file.name.startsWith('$') || img.width / img.height < 0.95;
      const cw = single ? img.width : img.width / 4, ch = single ? img.height : img.height / 2;
      if (single) return rpgToMaker(img, 0, 0, cw, ch, base);
      pickCharacter(img, cw, ch, (i) => rpgToMaker(img, (i % 4) * cw, Math.floor(i / 4) * ch, cw, ch, `${base} ${i + 1}`));
    } catch (e) { toast(e.message || "That picture couldn't be used."); }
  }
  function pickCharacter(img, cw, ch, done) {
    const dlg = h('dialog', { class: 'panel', style: 'max-width:560px;color:var(--text)' });
    const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0' });
    for (let i = 0; i < 8; i++) {
      const c = h('canvas', { width: 64, height: 64, style: 'width:100%;image-rendering:pixelated;background:var(--bg);border-radius:8px;cursor:pointer;border:2px solid var(--line)' });
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const fw = cw / 3, fh = ch / 4, sc = Math.min(64 / fw, 64 / fh);
      g.drawImage(img, (i % 4) * cw + fw, Math.floor(i / 4) * ch, fw, fh, (64 - fw * sc) / 2, 64 - fh * sc, fw * sc, fh * sc);
      c.addEventListener('click', () => { dlg.close(); dlg.remove(); done(i); });
      grid.append(c);
    }
    dlg.append(h('h2', { text: 'This sheet has 8 characters. Pick one.' }), grid,
      h('button', { type: 'button', class: 'small', text: 'Cancel', onclick: () => { dlg.close(); dlg.remove(); } }));
    document.body.append(dlg);
    dlg.showModal();
  }
  function rpgToMaker(img, sx, sy, cw, ch, name) {
    const fw = Math.floor(cw / 3), fh = Math.floor(ch / 4);
    if (fw < 8 || fh < 8) throw new Error("That doesn't look like an RPG Maker character sheet (3 frames across, 4 down).");
    // Frame size: keep big sprites up to 128 px; scale small ones up by whole steps so pixels stay crisp.
    const big = Math.max(fw, fh);
    const fs = big >= 64 ? Math.min(128, big) : big * Math.ceil(64 / big);
    // Trim the empty space around each character so it stands on the floor line.
    const src = h('canvas', { width: fw * 3, height: fh * 4 });
    const sg = src.getContext('2d', { willReadFrequently: true });
    sg.drawImage(img, sx, sy, fw * 3, fh * 4, 0, 0, fw * 3, fh * 4);
    const frame = (dir, col) => {
      const d = sg.getImageData(col * fw, dir * fh, fw, fh).data;
      let bottom = 0;
      for (let y = fh - 1; y >= 0 && !bottom; y--) for (let x = 0; x < fw; x++) if (d[(y * fw + x) * 4 + 3] > 20) { bottom = y + 1; break; }
      return { x: col * fw, y: dir * fh, w: fw, h: bottom || fh };
    };
    const D = 0, L = 1, Rt = 2, U = 3, A = 0, S = 1, B = 2;
    const c = h('canvas', { width: fs * COLS, height: fs * ROWS });
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const sc = Math.min(fs / fw, fs / fh) * (big >= 64 ? 1 : 1);
    // put(row, col, dir, step, how): how = floor (default), wall, ceil, lie, tilt
    const put = (r, col, dir, step, how = 'floor', angle = 0) => {
      const f = frame(dir, step);
      const w = f.w * sc, hh = f.h * sc;
      const cx = col * fs, cy = r * fs;
      g.save();
      if (how === 'wall') {
        // back view pressed against a wall on the right
        g.drawImage(src, f.x, f.y, f.w, f.h, cx + fs - w, cy + (fs - hh) / 2, w, hh);
      } else if (how === 'ceil') {
        g.translate(cx, cy + hh); g.scale(1, -1);
        g.drawImage(src, f.x, f.y, f.w, f.h, (fs - w) / 2, 0, w, hh);
      } else if (how === 'lie') {
        g.translate(cx + fs / 2, cy + fs); g.rotate(-Math.PI / 2);
        g.drawImage(src, f.x, f.y, f.w, f.h, 0, -w / 2, hh, w);
      } else {
        g.translate(cx + fs / 2, cy + fs);
        if (angle) { g.translate(0, -hh * 0.9); g.rotate(angle); g.translate(0, hh * 0.9); }
        if (how === 'squash') g.scale(1.12, 0.85);
        g.drawImage(src, f.x, f.y, f.w, f.h, -w / 2, -hh, w, hh);
      }
      g.restore();
    };
    // 1 stand, 2 walk (facing right), 3 sit and sleep, 4 fall and land, 5 picked up, 6 climb, 7 ceiling, 8 tricks
    [[Rt, S], [Rt, S], [D, S], [D, S]].forEach(([d, st], i) => put(0, i, d, st));
    [[Rt, A], [Rt, S], [Rt, B], [Rt, S]].forEach(([d, st], i) => put(1, i, d, st));
    put(2, 0, D, S); put(2, 1, D, S); put(2, 2, Rt, S, 'lie'); put(2, 3, Rt, S, 'lie');
    put(3, 0, D, A); put(3, 1, D, B); put(3, 2, D, S, 'squash'); put(3, 3, D, S);
    put(4, 0, D, A, 'tilt', 0.18); put(4, 1, D, S); put(4, 2, D, B, 'tilt', -0.18); put(4, 3, D, S);
    [[U, A], [U, S], [U, B], [U, S]].forEach(([d, st], i) => put(5, i, d, st, 'wall'));
    [[Rt, A], [Rt, S], [Rt, B], [Rt, S]].forEach(([d, st], i) => put(6, i, d, st, 'ceil'));
    put(7, 0, D, A); put(7, 1, D, B); put(7, 2, L, S); put(7, 3, U, S);
    openMaker({ name: (name || 'RPG buddy').slice(0, 40), fs, canvas: c, meta: Object.assign(blankMeta(), { phrases: ['Hi!', `I'm ${name}!`] }) });
    toast('Converted. Check the frames (sleeping and climbing are guesses), then press Save.');
  }

  async function editSheet(s) {
    try {
      const x = await getSheet(s.id);
      const c = h('canvas', { width: x.img.width, height: x.img.height });
      c.getContext('2d').drawImage(x.img, 0, 0);
      openMaker({ id: s.id, builtin: !!s.builtin, name: s.name, fs: x.fs, canvas: c, meta: Object.assign({}, metaOf(s.id)) });
    } catch { toast("That buddy couldn't be loaded."); }
  }

  // ---------------------------------------------------------------- Shimeji converter
  // Reads a Shimeji / Shimeji-ee pack (shime1.png ... shime46.png, or a .zip of it) and lays
  // the standard frames out as a buddy sheet. Shimeji face left, buddies face right, so
  // every frame is mirrored.
  const SHIME_MAP = [
    [1, 1, 1, 1],       // stand
    [1, 2, 1, 3],       // walk
    [11, 26, 21, 20],   // sit, sit looking up, lying down
    [4, 4, 18, 19],     // falling, bounce on landing
    [7, 5, 9, 6],       // being dragged
    [12, 13, 14, 13],   // climbing a wall
    [23, 24, 25, 24],   // ceiling
    [1, 22, 31, 32],    // jump, sit and dangle legs
  ];
  async function unzip(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer);
    let e = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("That isn't a zip file.");
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const out = [];
    for (let k = 0; k < n && dv.getUint32(p, true) === 0x02014b50; k++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      out.push({
        name,
        async blob() {
          const s = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
          const data = buf.subarray(s, s + csize);
          if (method === 0) return new Blob([data]);
          if (method === 8) return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
          throw new Error('This zip uses a kind of compression the converter can\'t read. Try unzipping it and picking the folder.');
        },
      });
    }
    return out;
  }
  // shimejis.xyz has no zips, but each Shimeji's frames are served one by one at
  // https://sprites.shimejis.xyz/directory/<slug>/img/shime1.png ... shime46.png (open to other sites).
  function shimejiXyzSlug(text) {
    const t = String(text || '').trim();
    const m = t.match(/sprites\.shimejis\.xyz\/directory\/([^/?#]+)/i)
      || t.match(/shimejis\.xyz\/directory\/(?:shimeji\/)?([^/?#]+)/i)
      || t.match(/^([a-z0-9][a-z0-9-]*)$/i);
    const slug = m && m[1];
    return slug && !/^(shimeji|community-uploads-shimeji-pack)$/i.test(slug) ? slug : null;
  }
  function shimejiXyzName(slug) {
    const s = slug.replace(/-[0-9a-f]{6}$/i, '').replace(/-by-.*$/i, '').replace(/-/g, ' ').trim();
    return (s.replace(/\b\w/g, (c) => c.toUpperCase()) || 'Shimeji').slice(0, 40);
  }
  function xyzPanel() {
    const inp = h('input', { type: 'text', placeholder: 'https://shimejis.xyz/directory/shimeji/...', title: 'A Shimeji page link from shimejis.xyz' });
    const go = h('button', { type: 'button', class: 'primary', text: 'Make buddy' });
    const run = async () => {
      if (!inp.value.trim() || go.disabled) return;
      go.disabled = true; go.textContent = 'Downloading...';
      try { await getShimejiXyz(inp.value); inp.value = ''; } finally { go.disabled = false; go.textContent = 'Make buddy'; }
    };
    go.addEventListener('click', run);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    const site = h('a', { href: 'https://shimejis.xyz/directory', target: '_blank', rel: 'noopener', text: 'shimejis.xyz' });
    return h('section', { class: 'panel' },
      h('h2', { text: 'Get a Shimeji from shimejis.xyz' }),
      h('ol', { class: 'wdb-steps' },
        h('li', {}, 'Go to ', site, ' and find a Shimeji you like.'),
        h('li', { text: 'Click it to open its page, then copy the link from the address bar.' }),
        h('li', { text: 'Paste the link below and press Make buddy.' }),
        h('li', { text: 'The buddy editor opens with your Shimeji. Check the frames, give it a name, then press Save.' })),
      h('div', { class: 'wdb-xyz' }, inp, go),
      h('p', { class: 'muted small', text: 'Tip: a picture link from the Shimeji (ending in shime1.png) works too. Have a Shimeji .zip instead? Use "Convert a Shimeji (.zip)" above.' }),
    );
  }
  async function getShimejiXyz(text) {
    const slug = shimejiXyzSlug(text);
    if (!slug) { toast('Paste the link of a Shimeji page on shimejis.xyz (like shimejis.xyz/directory/...).'); return; }
    const base = `https://sprites.shimejis.xyz/directory/${encodeURIComponent(slug)}/img/shime`;
    const grab = async (n) => {
      try {
        const r = await fetch(`${base}${n}.png`);
        if (!r.ok || !/image/i.test(r.headers.get('content-type') || '')) return null;
        return await r.blob();
      } catch { return null; }
    };
    toast('Downloading the Shimeji frames...');
    const got = new Map();
    // The standard set is 46 frames; some Shimeji have extras, so keep going until one is missing.
    (await Promise.all(Array.from({ length: 46 }, (_, i) => grab(i + 1)))).forEach((b, i) => { if (b) got.set(i + 1, b); });
    for (let n = 47; n <= 150; n++) { const b = await grab(n); if (!b) break; got.set(n, b); }
    if (!got.size) { toast("Couldn't download that Shimeji. Check the link, or try again in a minute."); return; }
    const name = shimejiXyzName(slug);
    await convertShimeji([], [...got].map(([n, b]) => ({ name: `${name}/img/shime${n}.png`, blob: async () => b })));
  }
  async function convertShimeji(files, extra = []) {
    try {
      let items = [...extra];
      let packName = '';
      for (const f of files) {
        if (/\.zip$/i.test(f.name)) { packName ||= f.name.replace(/\.zip$/i, ''); items.push(...await unzip(f)); }
        else items.push({ name: f.webkitRelativePath || f.name, blob: async () => f });
      }
      // Group shimeN.png files by folder and use the folder with the most frames.
      const groups = new Map();
      for (const it of items) {
        const m = it.name.match(/(?:^|\/)shime(\d+)\.png$/i);
        if (!m) continue;
        const dir = it.name.slice(0, it.name.length - m[0].length);
        if (!groups.has(dir)) groups.set(dir, new Map());
        groups.get(dir).set(Number(m[1]), it);
      }
      if (!groups.size) throw new Error('No Shimeji frames found. Pick the pack .zip, or the folder with shime1.png, shime2.png and so on.');
      const [dir, frames] = [...groups.entries()].sort((a, b) => b[1].size - a[1].size)[0];
      const folder = dir.split('/').filter((x) => x && !/^img$/i.test(x)).pop();
      const name = (folder || packName || 'Shimeji').slice(0, 40);
      const imgs = new Map();
      for (const [num, it] of frames) {
        try { const url = URL.createObjectURL(await it.blob()); imgs.set(num, await loadImage(url)); URL.revokeObjectURL(url); } catch {}
      }
      const first = imgs.get(1) || [...imgs.values()][0];
      if (!first) throw new Error("The Shimeji pictures couldn't be read.");
      const fs = clamp(Math.max(first.width, first.height), 32, 128);
      const c = h('canvas', { width: fs * COLS, height: fs * ROWS });
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = first.width > fs;
      SHIME_MAP.forEach((row, r) => row.forEach((num, col) => {
        const img = imgs.get(num) || first;
        const sc = fs / Math.max(img.width, img.height);
        const w = img.width * sc, hh = img.height * sc;
        g.save();
        g.translate(col * fs + fs, r * fs);
        g.scale(-1, 1);
        g.drawImage(img, (fs - w) / 2, fs - hh, w, hh);
        g.restore();
      }));
      openMaker({ name, fs, canvas: c, meta: Object.assign(blankMeta(), { phrases: [`Hi, I'm ${name}!`] }) });
      toast(`Converted ${name} (${imgs.size} Shimeji frames). Check the frames, then press Save.`);
    } catch (e) { toast(e.message || 'That Shimeji could not be converted.'); }
  }

  // ================================================================ buddy maker
  const PALETTE = ['#000000', '#1c181e', '#ffffff', '#b8622c', '#8c441c', '#7a3818', '#d68c54', '#9c9ca4', '#b2264a', '#e8708c', '#f0c450',
    '#f59e42', '#4cc38a', '#3fa7f5', '#a78bfa', '#8b5a2b', '#d9a066'];
  const ROW_ANIM = ['stand', 'walk', 'sit', 'fall', 'drag', 'climb', 'ceil', 'bark'];
  const maker = { box: null };

  function openMaker(opts) {
    const fs = opts.fs || BASE;
    const sheetC = opts.canvas || h('canvas', { width: fs * COLS, height: fs * ROWS });
    const sg = sheetC.getContext('2d', { willReadFrequently: true });
    const mk = Object.assign(maker, {
      id: opts.id || null, builtin: !!opts.builtin, name: opts.name || 'My buddy', fs, sheetC, sg,
      cur: 0, tool: 'pen', color: '#b8622c', brush: 1, onion: true, undo: [], redo: [], clip: null,
      artDirty: false, meta: Object.assign(blankMeta(), opts.meta || {}),
    });
    const zoom = Math.max(1, Math.floor(448 / fs));
    const ed = h('canvas', { class: 'wdb-ed', width: fs * zoom, height: fs * zoom });
    const eg = ed.getContext('2d');
    const prev = h('canvas', { class: 'wdb-prev', width: 128, height: 128 });
    const thumbs = [];
    const fx = (i) => (i % COLS) * fs, fy = (i) => Math.floor(i / COLS) * fs;

    // ---- drawing
    function draw() {
      eg.imageSmoothingEnabled = false;
      const cell = Math.max(zoom, Math.round(ed.width / 16));
      for (let y = 0; y < ed.height; y += cell) for (let x = 0; x < ed.width; x += cell) {
        eg.fillStyle = ((x + y) / cell) % 2 ? '#2e2e36' : '#26262d';
        eg.fillRect(x, y, cell, cell);
      }
      const i = mk.cur;
      if (mk.onion && i % COLS) { eg.globalAlpha = 0.25; eg.drawImage(sheetC, fx(i - 1), fy(i), fs, fs, 0, 0, ed.width, ed.height); eg.globalAlpha = 1; }
      eg.drawImage(sheetC, fx(i), fy(i), fs, fs, 0, 0, ed.width, ed.height);
      if (zoom >= 5) {
        eg.strokeStyle = 'rgba(255,255,255,0.06)'; eg.lineWidth = 1; eg.beginPath();
        for (let k = 1; k < fs; k++) { eg.moveTo(k * zoom + 0.5, 0); eg.lineTo(k * zoom + 0.5, ed.height); eg.moveTo(0, k * zoom + 0.5); eg.lineTo(ed.width, k * zoom + 0.5); }
        eg.stroke();
      }
      // where the feet go
      const row = Math.floor(i / COLS);
      eg.fillStyle = 'rgba(232,112,140,0.55)';
      if (row === 5) eg.fillRect(ed.width - 2, 0, 2, ed.height); else if (row === 6) eg.fillRect(0, 0, ed.width, 2); else eg.fillRect(0, ed.height - 2, ed.width, 2);
      drawThumb(i);
    }
    function drawThumb(i) {
      const t = thumbs[i];
      if (!t) return;
      const g = t.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, t.width, t.height);
      g.drawImage(sheetC, fx(i), fy(i), fs, fs, 0, 0, t.width, t.height);
      t.classList.toggle('on', i === mk.cur);
    }
    function pushUndo(i = mk.cur) {
      mk.undo.push({ i, data: sg.getImageData(fx(i), fy(i), fs, fs) });
      if (mk.undo.length > 80) mk.undo.shift();
      mk.redo = [];
      mk.artDirty = true;
    }
    function swapHistory(from, to) {
      const st = from.pop();
      if (!st) return;
      to.push({ i: st.i, data: sg.getImageData(fx(st.i), fy(st.i), fs, fs) });
      sg.putImageData(st.data, fx(st.i), fy(st.i));
      select(st.i);
    }
    const hex = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
    function plot(px, py) {
      const b = mk.brush, o = Math.floor((b - 1) / 2);
      const x = clamp(px - o, 0, fs), y = clamp(py - o, 0, fs);
      const w = Math.min(b, fs - x), hh = Math.min(b, fs - y);
      if (w <= 0 || hh <= 0) return;
      if (mk.tool === 'erase') sg.clearRect(fx(mk.cur) + x, fy(mk.cur) + y, w, hh);
      else { sg.fillStyle = mk.color; sg.fillRect(fx(mk.cur) + x, fy(mk.cur) + y, w, hh); }
    }
    function fill(px, py) {
      const d = sg.getImageData(fx(mk.cur), fy(mk.cur), fs, fs), a = d.data;
      const at = (x, y) => (y * fs + x) * 4;
      const s0 = at(px, py), target = [a[s0], a[s0 + 1], a[s0 + 2], a[s0 + 3]];
      const [r, g, b] = hex(mk.color);
      if (target[0] === r && target[1] === g && target[2] === b && target[3] === 255) return;
      const same = (k) => a[k] === target[0] && a[k + 1] === target[1] && a[k + 2] === target[2] && a[k + 3] === target[3];
      const stack = [[px, py]];
      while (stack.length) {
        const [x, y] = stack.pop();
        if (x < 0 || y < 0 || x >= fs || y >= fs) continue;
        const k = at(x, y);
        if (!same(k)) continue;
        a[k] = r; a[k + 1] = g; a[k + 2] = b; a[k + 3] = 255;
        stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
      sg.putImageData(d, fx(mk.cur), fy(mk.cur));
    }
    let drawing = null;
    const toPx = (e) => {
      const r = ed.getBoundingClientRect();
      return [Math.floor((e.clientX - r.left) / r.width * fs), Math.floor((e.clientY - r.top) / r.height * fs)];
    };
    ed.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const [x, y] = toPx(e);
      if (mk.tool === 'pick') {
        const p = sg.getImageData(fx(mk.cur) + clamp(x, 0, fs - 1), fy(mk.cur) + clamp(y, 0, fs - 1), 1, 1).data;
        if (p[3]) { setColor('#' + [p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')); setTool('pen'); }
        return;
      }
      pushUndo();
      if (mk.tool === 'fill') { fill(clamp(x, 0, fs - 1), clamp(y, 0, fs - 1)); draw(); return; }
      ed.setPointerCapture(e.pointerId);
      drawing = [x, y];
      plot(x, y); draw();
    });
    ed.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const [x, y] = toPx(e);
      let [x0, y0] = drawing;
      const n = Math.max(Math.abs(x - x0), Math.abs(y - y0));
      for (let k = 1; k <= n; k++) plot(Math.round(x0 + (x - x0) * k / n), Math.round(y0 + (y - y0) * k / n));
      drawing = [x, y];
      draw();
    });
    const stop = () => { drawing = null; };
    ed.addEventListener('pointerup', stop);
    ed.addEventListener('pointercancel', stop);

    // ---- pictures for one pose (or several, filling the frames after it)
    async function putPictures(files, start) {
      const list = files.filter((f) => /^image\//.test(f.type) || /\.(png|gif|jpe?g|webp)$/i.test(f.name));
      if (!list.length) return;
      list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      let i = start;
      for (const f of list) {
        if (i >= COLS * ROWS) break;
        try {
          const url = URL.createObjectURL(f);
          const img = await loadImage(url);
          URL.revokeObjectURL(url);
          pushUndo(i);
          sg.clearRect(fx(i), fy(i), fs, fs);
          const sc = Math.min(fs / img.width, fs / img.height);
          const w = Math.round(img.width * sc), hh = Math.round(img.height * sc);
          sg.imageSmoothingEnabled = sc < 1;
          const row = Math.floor(i / COLS);
          // Sit on the line where the feet go: bottom, right wall (climb) or top (ceiling).
          const dx = row === 5 ? fs - w : Math.round((fs - w) / 2);
          const dy = row === 6 ? 0 : row === 5 ? Math.round((fs - hh) / 2) : fs - hh;
          sg.drawImage(img, fx(i) + dx, fy(i) + dy, w, hh);
          drawThumb(i);
          i++;
        } catch { toast(`${f.name} couldn't be used.`); }
      }
      select(Math.min(start, COLS * ROWS - 1));
      toast(list.length > 1 ? `${list.length} pictures added, starting at this frame` : 'Picture added to this frame');
    }

    // ---- frame list
    const framesBox = h('div', { class: 'wdb-frames' });
    ROW_INFO.forEach((info, r) => {
      framesBox.append(h('div', { class: 'lbl' }, h('b', { text: `${r + 1}. ${info.name}` })));
      for (let col = 0; col < COLS; col++) {
        const i = r * COLS + col;
        const t = h('canvas', { width: 52, height: 52, title: `${info.name}: ${info.labels[col]}. Drop a picture here to use it.` });
        t.addEventListener('click', () => select(i));
        t.addEventListener('dragover', (e) => { e.preventDefault(); t.classList.add('drop'); });
        t.addEventListener('dragleave', () => t.classList.remove('drop'));
        t.addEventListener('drop', (e) => { e.preventDefault(); t.classList.remove('drop'); putPictures([...e.dataTransfer.files], i); });
        thumbs[i] = t;
        framesBox.append(t);
      }
    });
    const frameTitle = h('div', { style: 'font-weight:600;margin-bottom:2px' });
    const frameTip = h('div', { class: 'wdb-tip', style: 'margin:0 0 8px' });
    function select(i) {
      const old = mk.cur;
      mk.cur = i;
      drawThumb(old);
      const r = Math.floor(i / COLS);
      frameTitle.textContent = `Frame ${r + 1}.${(i % COLS) + 1}: ${ROW_INFO[r].name}, ${ROW_INFO[r].labels[i % COLS]}`;
      frameTip.textContent = ROW_INFO[r].tip;
      draw();
    }

    // ---- tools
    const toolBtns = {};
    const toolBtn = (id, label) => (toolBtns[id] = h('button', { type: 'button', class: 'small', text: label, onclick: () => setTool(id) }));
    function setTool(t) { mk.tool = t; for (const [k, b] of Object.entries(toolBtns)) b.classList.toggle('primary', k === t); }
    const colorIn = h('input', { type: 'color', value: mk.color, title: 'Color' });
    colorIn.addEventListener('input', () => setColor(colorIn.value));
    function setColor(c) { mk.color = c; colorIn.value = c; if (mk.tool === 'erase' || mk.tool === 'pick') setTool('pen'); }
    const frameOp = (label, fn, title) => h('button', { type: 'button', class: 'small', text: label, title: title || '', onclick: () => { fn(); draw(); } });

    // ---- extras (the fun stuff)
    const m = mk.meta;
    const phrases = h('textarea', { placeholder: 'One line per line. Shown in a speech bubble.', maxlength: 4000 });
    phrases.value = (m.phrases || []).join('\n');
    phrases.addEventListener('input', () => { m.phrases = phrases.value.split('\n').map((x) => x.slice(0, 140)).filter((x) => x.trim()).slice(0, 60); });
    const textIn = (key, ph) => { const i = h('input', { placeholder: ph, maxlength: 140 }); i.value = m[key] || ''; i.addEventListener('input', () => { m[key] = i.value; }); return i; };
    const reactBox = h('div', { class: 'wdb-checks' }, ...Object.entries(REACTIONS).map(([k, label]) => {
      const c = h('input', { type: 'checkbox' });
      c.checked = (m.click || []).includes(k);
      c.addEventListener('change', () => { m.click = Object.keys(REACTIONS).filter((x) => x === k ? c.checked : (m.click || []).includes(x)); });
      return h('label', { class: 'check' }, c, ' ' + label);
    }));
    const climbSw = switchEl(m.climb !== false, 'Climbs walls and the ceiling', (v) => { m.climb = v; });

    const nameIn = h('input', { maxlength: 40 });
    nameIn.value = mk.name;
    nameIn.addEventListener('input', () => { mk.name = nameIn.value; });

    const extras = h('div', { class: 'wdb-extras' },
      h('h2', { text: 'Personality' }),
      h('div', { class: 'field' }, h('label', { text: 'Things it says when clicked' }), phrases,
        h('div', { style: 'margin-top:8px' }, seg([['random', 'Random order'], ['order', 'In order']], m.order || 'random', (v) => { m.order = v; }))),
      h('div', { class: 'field' }, h('label', { text: 'When you click it, it does one of these (picked at random)' }), reactBox),
      h('div', { class: 'grid', style: 'gap:0 14px' },
        h('div', { class: 'field' }, h('label', { text: 'Says when picked up' }), textIn('grab', 'Hey! Put me down!')),
        h('div', { class: 'field' }, h('label', { text: 'Says when thrown' }), textIn('thrown', 'Wheee!')),
        h('div', { class: 'field' }, h('label', { text: 'Sometimes says after landing' }), textIn('land', 'Ta-da!'))),
      h('div', { class: 'field' }, h('label', { text: 'Speed' }),
        seg([[0.5, 'Slow'], [1, 'Normal'], [1.6, 'Fast'], [2.6, 'Zoomy']], m.speed || 1, (v) => { m.speed = v; })),
      climbSw,
    );

    // ---- preview + test
    let testBuddy = null;
    const testBtn = h('button', { type: 'button', class: 'small', text: 'Test on screen', onclick: () => {
      testBuddy?.remove();
      const url = sheetC.toDataURL('image/png');
      testBuddy = new Buddy(null, { temp: { url, meta: Object.assign({}, m) }, x: innerWidth / 2 });
      buddies.push(testBuddy);
      toast('Test buddy dropped in. Right-click it to put it away.');
    } });
    (function anim(now) {
      if (!prev.isConnected && maker.box && !maker.box.isConnected) return;
      requestAnimationFrame(anim);
      if (view.hidden) return;
      const r = Math.floor(mk.cur / COLS);
      const a = ANIM[ROW_ANIM[r]];
      const frames = r === 2 ? [0, 0, 1, 2, 3, 2, 3] : r === 3 ? [0, 1, 2, 3] : r === 4 ? [0, 1, 2, 1] : r === 7 ? [0, 1, 2, 3] : a.frames;
      const f = frames[Math.floor(now / 1000 * (a.fps || 5)) % frames.length];
      const g = prev.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, 128, 128);
      g.drawImage(sheetC, f * fs, r * fs, fs, fs, 0, 0, 128, 128);
    })(0);

    // ---- save
    async function doSave() {
      const name = (mk.name || '').trim() || 'My buddy';
      const meta = Object.assign({}, m);
      try {
        if (mk.builtin && !mk.artDirty) {
          S.meta = meta; save();
          for (const b of buddies) if (b.sheetId === 'winedog') b.phraseI = 0;
          toast('WineDog saved');
          closeMaker(); return;
        }
        const image = sheetC.toDataURL('image/png');
        let s;
        if (mk.id && !mk.builtin) {
          const r = await api('/api/buddy/sheets/' + mk.id, { method: 'PATCH', body: JSON.stringify({ name, image, meta }) });
          s = sheets.get(mk.id);
          Object.assign(s, { name: r.name, meta: Object.assign(blankMeta(), meta), url: image, img: null, loading: null, updated_at: r.updated_at });
          for (const b of [...buddies]) if (b.sheetId === mk.id) b.remove();
        } else {
          const r = await api('/api/buddy/sheets', { method: 'POST', body: JSON.stringify({ name: mk.builtin ? name + ' copy' : name, image, meta }) });
          s = { id: String(r.id), name: r.name, meta: Object.assign(blankMeta(), meta), url: image, updated_at: r.updated_at };
          sheets.set(s.id, s);
          S.list[s.id] = { on: true, count: 1 };
          S.on = true;
        }
        await getSheet(s.id);
        save(); sync();
        toast(`${s.name} saved to your account`);
        closeMaker();
      } catch (e) { toast(e.message || 'Could not save'); }
    }
    function closeMaker() {
      testBuddy?.remove();
      maker.box?.remove(); maker.box = null;
      renderPage();
    }

    const box = h('section', { class: 'panel', id: 'wdb-maker' },
      h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap;margin-bottom:12px' },
        h('h2', { style: 'margin:0', text: mk.builtin ? 'Edit WineDog' : mk.id ? 'Edit buddy' : 'New buddy' }),
        h('div', { class: 'row', style: 'flex-wrap:wrap' },
          testBtn,
          h('button', { type: 'button', class: 'small', text: 'Download PNG', onclick: () => download(sheetC.toDataURL('image/png'), fileName(mk.name)) }),
          h('button', { type: 'button', class: 'small', text: 'Cancel', onclick: () => { if (!mk.artDirty || confirm('Close the editor without saving?')) closeMaker(); } }),
          h('button', { type: 'button', class: 'small primary', text: 'Save', onclick: doSave }))),
      h('div', { class: 'field', style: 'max-width:360px' }, h('label', { text: 'Name' }), nameIn),
      mk.builtin ? h('p', { class: 'wdb-tip', text: 'Changing the drawing saves a copy of WineDog as a new buddy. Changing only the personality updates WineDog itself.' }) : null,
      h('div', { class: 'wdb-maker' },
        h('div', {},
          frameTitle, frameTip,
          ed,
          h('div', { class: 'wdb-tools' }, toolBtn('pen', 'Pencil'), toolBtn('erase', 'Eraser'), toolBtn('fill', 'Fill'), toolBtn('pick', 'Pick color'),
            colorIn, seg([[1, '1px'], [2, '2px'], [4, '4px']], 1, (v) => { mk.brush = v; })),
          h('div', { class: 'wdb-pal' }, ...PALETTE.map((c) => h('button', { type: 'button', style: `background:${c}`, title: c, onclick: () => setColor(c) }))),
          h('div', { class: 'wdb-tools' },
            frameOp('Undo', () => swapHistory(mk.undo, mk.redo)),
            frameOp('Redo', () => swapHistory(mk.redo, mk.undo)),
            frameOp('Copy', () => { mk.clip = sg.getImageData(fx(mk.cur), fy(mk.cur), fs, fs); toast('Frame copied'); }),
            frameOp('Paste', () => { if (mk.clip) { pushUndo(); sg.putImageData(mk.clip, fx(mk.cur), fy(mk.cur)); } }),
            frameOp('Mirror', () => {
              pushUndo();
              const tmp = h('canvas', { width: fs, height: fs });
              tmp.getContext('2d').putImageData(sg.getImageData(fx(mk.cur), fy(mk.cur), fs, fs), 0, 0);
              sg.clearRect(fx(mk.cur), fy(mk.cur), fs, fs);
              sg.save(); sg.translate(fx(mk.cur) + fs, fy(mk.cur)); sg.scale(-1, 1); sg.drawImage(tmp, 0, 0); sg.restore();
            }, 'Flip this frame left-right'),
            frameOp('Copy last frame', () => { if (mk.cur % COLS) { pushUndo(); sg.putImageData(sg.getImageData(fx(mk.cur - 1), fy(mk.cur), fs, fs), fx(mk.cur), fy(mk.cur)); } }, 'Start from the frame before this one'),
            frameOp('Clear', () => { pushUndo(); sg.clearRect(fx(mk.cur), fy(mk.cur), fs, fs); }),
            switchEl(true, 'Onion skin', (v) => { mk.onion = v; draw(); })),
          h('div', { class: 'wdb-tools' },
            fileBtn('Upload picture for this pose', 'image/*', true, (f) => putPictures(f, mk.cur))),
          h('p', { class: 'wdb-tip', text: 'Tip: pick several pictures at once (or drop them on the frames) to fill this frame and the ones after it, in name order. Pictures are shrunk to fit and stood on the pink line.' }),
        ),
        h('div', {},
          h('div', { class: 'row', style: 'align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:14px' },
            framesBox,
            h('div', {}, h('div', { class: 'muted small', style: 'margin-bottom:6px', text: 'Preview' }), prev)),
          extras,
        ),
      ),
    );
    maker.box?.remove();
    maker.box = box;
    if (view.hidden) location.hash = '#buddies';
    if (!box.isConnected) {
      const slot = $('wdb-maker-slot');
      if (slot) slot.replaceWith(box); else wrap.append(box);
    }
    setTool('pen');
    for (let i = 0; i < COLS * ROWS; i++) drawThumb(i);
    select(0);
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ================================================================ nav tab (only people with buddy access ever get this code)
  const railTab = h('a', { class: 'tab', href: '#buddies', 'data-tab': 'buddies', id: 'wdb-rail-tab' });
  railTab.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="5" cy="10" r="2"/><circle cx="9" cy="5.5" r="2"/><circle cx="15" cy="5.5" r="2"/><circle cx="19" cy="10" r="2"/><path d="M12 11c-3 0-6 4.5-6 7a2.5 2.5 0 0 0 3.5 2.3c1.6-.7 3.4-.7 5 0A2.5 2.5 0 0 0 18 18c0-2.5-3-7-6-7z"/></svg><span>Buddies</span>';
  const settingsTab = document.querySelector('.rail .tab[data-tab="settings"]');
  if (settingsTab) settingsTab.before(railTab);
  if (location.hash === '#buddies') railTab.classList.add('active');

  // ================================================================ routing and secret ways in
  window.WDExtraViews = Object.assign(window.WDExtraViews || {}, {
    buddies: { id: 'view-buddies', show() { renderPage(); } },
  });
  // Ways in: click the WineDog logo 5 times quickly, or type "woof" anywhere.
  let clicks = [];
  const logo = document.querySelector('.rail-logo');
  const onLogo = () => {
    const now = Date.now();
    clicks = clicks.filter((t) => now - t < 2500).concat(now);
    if (clicks.length >= 5) { clicks = []; location.hash = '#buddies'; }
  };
  logo?.addEventListener('click', onLogo);
  let typed = '';
  const onKey = (e) => {
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key.length !== 1) return;
    typed = (typed + e.key.toLowerCase()).slice(-4);
    if (typed === 'woof') { typed = ''; location.hash = '#buddies'; }
  };
  document.addEventListener('keydown', onKey);

  window.WDBuddy = {
    destroy() {
      cancelAnimationFrame(raf);
      for (const b of [...buddies]) b.remove();
      layer.remove(); view.remove(); railTab.remove(); closeMenu();
      $('wdb-settings')?.remove(); $('wdb-style')?.remove(); $('wdb-page-style')?.remove();
      logo?.removeEventListener('click', onLogo);
      document.removeEventListener('keydown', onKey);
      delete window.WDExtraViews.buddies;
      delete window.WDBuddy;
    },
    sync, renderSettings,
  };

  renderSettings();
  sync();
  if (location.hash === '#buddies') window.dispatchEvent(new HashChangeEvent('hashchange'));
})();
