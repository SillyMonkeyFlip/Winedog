// WineDog Draw: Corkboard. One giant shared board for everyone on WineDog. Pick a pin color, choose a
// spot, and pin it. Everyone gets one pin a minute, so pictures take teamwork. Server: worker/src/wall.js.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const L = W.Live;
  const CB = (W.Cork = {});
  const el = L.el;

  let pane, root = null, ws = null, active = false, retry = 0, retryT = 0, pingT = 0;
  let bw = 0, bh = 0, colors = [], px = null, skew = 0, next = 0, cooldown = 60000, online = 0;
  let bitmap = null, bctx = null, img = null;
  let view = { s: 4, x: 0, y: 0 }, fitted = false;
  let sel = null, hover = null, color = 8, dirty = true, raf = 0;
  let ui = {};
  const feed = [];

  const PIN = '<path d="M9 3h6l-1 6 3 3H7l3-3z"/><path d="M12 12v9"/>';
  const NAMES = ['Bare cork', 'Paper white', 'Fog', 'Slate', 'Charcoal', 'Ink',
    'Merlot', 'Wine', 'Rosé', 'Blush', 'Ember', 'Tangerine',
    'Honey', 'Butter', 'Vine green', 'Lime', 'Teal', 'Lagoon',
    'Navy', 'Sky', 'Ice', 'Grape', 'Lavender', 'Cork brown'];

  // ------------------------------------------------------------------ connection

  function token() { try { return localStorage.getItem('winedog_token') || ''; } catch { return ''; } }
  function now() { return Date.now() + skew; }

  function connect() {
    if (ws && ws.readyState <= 1) return;
    clearTimeout(retryT);
    const base = String(window.WINEDOG_API || '').replace(/^http/, 'ws');
    const s = (ws = new WebSocket(`${base}/api/wall/ws?t=${encodeURIComponent(token())}`));
    setStatus(px ? 'Reconnecting…' : 'Connecting…');
    s.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.now) skew = m.now - Date.now();
      if (m.t === 'hello') onHello(m);
      else if (m.t === 'px') onPixel(m);
      else if (m.t === 'wait') { next = m.next; drawCooldown(); }
      else if (m.t === 'online') { online = m.n; drawOnline(); }
      else if (m.t === 'who') onWho(m);
    };
    s.onopen = () => {
      retry = 0;
      clearInterval(pingT);
      pingT = setInterval(() => { try { s.send('{"t":"ping"}'); } catch {} }, 45000);
    };
    s.onclose = () => {
      clearInterval(pingT);
      if (ws !== s) return;
      ws = null;
      if (!active) return;
      setStatus('Reconnecting…');
      retryT = setTimeout(connect, Math.min(10000, 800 * 2 ** retry++));
    };
  }

  function disconnect() {
    clearTimeout(retryT);
    clearInterval(pingT);
    const s = ws;
    ws = null;
    try { s?.close(1000); } catch {}
  }

  function sendMsg(o) { if (ws?.readyState === 1) { ws.send(JSON.stringify(o)); return true; } return false; }

  // ------------------------------------------------------------------ board data

  function onHello(m) {
    setStatus('');
    bw = m.w; bh = m.h; colors = m.colors; next = m.next; cooldown = m.cooldown; online = m.online;
    const bin = atob(m.px);
    px = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) px[i] = bin.charCodeAt(i);
    if (!bitmap || bitmap.width !== bw || bitmap.height !== bh) {
      bitmap = document.createElement('canvas');
      bitmap.width = bw; bitmap.height = bh;
      bctx = bitmap.getContext('2d');
      img = bctx.createImageData(bw, bh);
    }
    for (let i = 0; i < px.length; i++) paint(i, px[i]);
    bctx.putImageData(img, 0, 0);
    buildPalette();
    drawOnline();
    drawCooldown();
    if (!fitted) fit();
    if (sel) askWho();
    dirty = true;
  }

  const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  // Bare cork gets a little grain so an empty board still looks like cork.
  function paint(i, c) {
    const [r, g, b] = rgb(colors[c] || '#000000');
    const o = i * 4;
    let k = 0;
    if (c === 0) { let h = Math.imul(i ^ (i >>> 7), 0x9e3779b1); h ^= h >>> 13; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 16; k = (h & 15) - 7; }
    img.data[o] = r + k; img.data[o + 1] = g + k; img.data[o + 2] = b + k; img.data[o + 3] = 255;
  }

  function onPixel(m) {
    if (!px) return;
    const i = m.y * bw + m.x;
    px[i] = m.c;
    paint(i, m.c);
    bctx.putImageData(img, 0, 0, m.x, m.y, 1, 1);
    dirty = true;
    feed.unshift({ x: m.x, y: m.y, c: m.c, name: m.name, at: m.at });
    if (feed.length > 14) feed.pop();
    drawFeed();
    if (sel && sel.x === m.x && sel.y === m.y) { sel.who = { name: m.name, at: m.at }; drawSel(); }
  }

  function onWho(m) {
    if (!sel || sel.x !== m.x || sel.y !== m.y) return;
    sel.who = { name: m.name, at: m.at };
    drawSel();
  }

  let whoT = 0;
  function askWho() { clearTimeout(whoT); whoT = setTimeout(() => sel && sendMsg({ t: 'who', x: sel.x, y: sel.y }), 140); }

  function place() {
    if (!sel || !px) return;
    const left = next - now();
    if (left > 0) return L.toast(`Your next pin is ready in ${fmt(left)}.`);
    if (!sendMsg({ t: 'place', x: sel.x, y: sel.y, c: color })) return L.toast('Not connected yet. Try again in a moment.');
    if (cooldown) next = now() + cooldown;
    drawCooldown();
    ui.stage.classList.remove('cb-pop'); void ui.stage.offsetWidth; ui.stage.classList.add('cb-pop');
  }

  // ------------------------------------------------------------------ drawing

  function fit() {
    if (!bw || !ui.stage) return;
    const r = ui.stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const s = Math.max(1, Math.min(r.width, r.height) * 0.9 / Math.max(bw, bh));
    view = { s, x: (r.width - bw * s) / 2, y: (r.height - bh * s) / 2 };
    fitted = true;
    dirty = true;
  }

  function zoomAt(cx, cy, f) {
    const s = Math.max(1, Math.min(48, view.s * f));
    view.x = cx - ((cx - view.x) * s) / view.s;
    view.y = cy - ((cy - view.y) * s) / view.s;
    view.s = s;
    dirty = true;
  }

  function render() {
    dirty = false;
    const cv = ui.canvas;
    const r = ui.stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const x = cv.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, w, h);
    if (!bitmap) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the frame
    const fw = Math.max(6, view.s * 3);
    x.fillStyle = '#6d4426';
    x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = 30; x.shadowOffsetY = 10;
    roundRect(x, view.x - fw, view.y - fw, bw * view.s + fw * 2, bh * view.s + fw * 2, fw * 0.6);
    x.fill();
    x.shadowColor = 'transparent';
    x.strokeStyle = 'rgba(255,220,170,.25)'; x.lineWidth = 1.5;
    x.stroke();
    x.imageSmoothingEnabled = false;
    x.drawImage(bitmap, view.x, view.y, bw * view.s, bh * view.s);
    // grid lines when zoomed in close
    if (view.s >= 14) {
      x.strokeStyle = 'rgba(0,0,0,.08)'; x.lineWidth = 1;
      x.beginPath();
      const x0 = Math.max(0, Math.floor(-view.x / view.s)), x1 = Math.min(bw, Math.ceil((r.width - view.x) / view.s));
      const y0 = Math.max(0, Math.floor(-view.y / view.s)), y1 = Math.min(bh, Math.ceil((r.height - view.y) / view.s));
      for (let i = x0; i <= x1; i++) { const p = Math.round(view.x + i * view.s) + 0.5; x.moveTo(p, view.y + y0 * view.s); x.lineTo(p, view.y + y1 * view.s); }
      for (let j = y0; j <= y1; j++) { const p = Math.round(view.y + j * view.s) + 0.5; x.moveTo(view.x + x0 * view.s, p); x.lineTo(view.x + x1 * view.s, p); }
      x.stroke();
    }
    if (hover && (!sel || hover.x !== sel.x || hover.y !== sel.y)) {
      x.fillStyle = colors[color] + 'aa';
      x.fillRect(view.x + hover.x * view.s, view.y + hover.y * view.s, view.s, view.s);
    }
    if (sel) {
      const sx = view.x + sel.x * view.s, sy = view.y + sel.y * view.s, s = view.s;
      x.fillStyle = colors[color];
      x.fillRect(sx, sy, s, s);
      const pad = Math.max(3, s * 0.25);
      x.lineWidth = 2;
      x.strokeStyle = '#000'; x.strokeRect(sx - pad, sy - pad, s + pad * 2, s + pad * 2);
      x.strokeStyle = '#fff'; x.lineWidth = 1; x.strokeRect(sx - pad - 1.5, sy - pad - 1.5, s + pad * 2 + 3, s + pad * 2 + 3);
    }
  }

  function roundRect(x, a, b, w, h, r) {
    x.beginPath();
    x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r);
    x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath();
  }

  function cellAt(e) {
    const r = ui.stage.getBoundingClientRect();
    const cx = Math.floor((e.clientX - r.left - view.x) / view.s), cy = Math.floor((e.clientY - r.top - view.y) / view.s);
    return cx >= 0 && cy >= 0 && cx < bw && cy < bh ? { x: cx, y: cy } : null;
  }

  function select(c) {
    sel = c ? { x: c.x, y: c.y } : null;
    dirty = true;
    drawSel();
    if (sel) askWho();
  }

  function bindInput() {
    const st = ui.stage;
    const pts = new Map();
    let drag = null, pinch = null;
    st.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = st.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
    }, { passive: false });
    st.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      try { st.setPointerCapture(e.pointerId); } catch {}
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s };
        drag = null;
      } else drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    });
    st.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') { const c = cellAt(e); if (c?.x !== hover?.x || c?.y !== hover?.y) { hover = c; dirty = true; drawCoords(c); } }
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const r = st.getBoundingClientRect();
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, (pinch.s * (d / pinch.d)) / view.s);
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; st.classList.add('cb-panning'); }
      if (drag.moved) { view.x = drag.vx + dx; view.y = drag.vy + dy; dirty = true; }
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      st.classList.remove('cb-panning');
      if (pinch) { if (pts.size < 2) pinch = null; drag = null; return; }
      if (drag && !drag.moved && e.type === 'pointerup') select(cellAt(e));
      drag = null;
    };
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', up);
    st.addEventListener('pointerleave', () => { hover = null; dirty = true; drawCoords(sel); });
    st.addEventListener('dblclick', (e) => { const c = cellAt(e); if (c) { select(c); place(); } });
    new ResizeObserver(() => { if (!fitted) fit(); dirty = true; }).observe(st);
  }

  document.addEventListener('keydown', (e) => {
    if (!active || !root || pane.hidden || W.dialogOpen?.() || e.target.closest?.('input, textarea, select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (mv && sel) { e.preventDefault(); select({ x: Math.max(0, Math.min(bw - 1, sel.x + mv[0])), y: Math.max(0, Math.min(bh - 1, sel.y + mv[1])) }); }
    else if ((e.key === 'Enter' || e.key === ' ') && sel) { e.preventDefault(); place(); }
    else if (e.key === 'Escape') select(null);
    else if (e.key === '+' || e.key === '=') zoomCenter(1.4);
    else if (e.key === '-') zoomCenter(1 / 1.4);
  });

  function zoomCenter(f) { const r = ui.stage.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, f); }

  // ------------------------------------------------------------------ side panel

  function fmt(ms) { const s = Math.ceil(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`; }
  function ago(t) {
    const s = Math.max(0, Math.round((now() - t) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  }

  function setStatus(t) { if (ui.status) { ui.status.textContent = t; ui.status.hidden = !t; } }
  function drawOnline() { if (ui.online) ui.online.textContent = `${online} here now`; }
  function drawCoords(c) { if (ui.coords) ui.coords.textContent = c ? `${c.x}, ${c.y}` : ''; }

  function buildPalette() {
    ui.pins.replaceChildren(...colors.map((c, i) => {
      const b = el('button', { type: 'button', class: 'cb-pin', title: NAMES[i] || c, 'aria-label': NAMES[i] || c, onclick: () => { color = i; markPins(); dirty = true; } });
      b.style.setProperty('--pin', c);
      return b;
    }));
    markPins();
  }
  function markPins() {
    [...ui.pins.children].forEach((b, i) => b.classList.toggle('on', i === color));
    ui.pinName.textContent = NAMES[color] || '';
    ui.pinName.style.setProperty('--pin', colors[color] || '#000');
  }

  function drawSel() {
    if (!sel) {
      ui.sel.replaceChildren(el('p', { class: 'muted', text: 'Tap a spot on the board to choose where your pin goes.' }));
      ui.go.disabled = true;
      drawCoords(null);
      return;
    }
    drawCoords(sel);
    const who = sel.who;
    ui.sel.replaceChildren(
      el('div', { class: 'cb-sel-row' }, el('span', { class: 'cb-swatch', style: `--pin:${colors[px?.[sel.y * bw + sel.x] ?? 0]}` }),
        el('div', {}, el('b', { text: `Spot ${sel.x}, ${sel.y}` }),
          el('small', { class: 'muted', text: !who ? '…' : who.name ? `Pinned by ${who.name} · ${ago(who.at)}` : 'Bare cork. Nobody has pinned here yet.' }))));
    drawCooldown();
  }

  function drawCooldown() {
    if (!ui.go) return;
    clearTimeout(ui.cdT);
    const left = next - now();
    if (left > 0) {
      ui.go.disabled = true;
      ui.go.textContent = `Next pin in ${fmt(left)}`;
      ui.ring.style.setProperty('--p', String(1 - left / (cooldown || 60000)));
      ui.ring.hidden = false;
      ui.cdT = setTimeout(drawCooldown, 250);
    } else {
      ui.go.disabled = !sel || !px;
      ui.go.textContent = sel ? 'Pin it here' : 'Pick a spot first';
      ui.ring.hidden = true;
    }
    ui.ready.textContent = left > 0 ? fmt(left) : 'Ready!';
    ui.ready.classList.toggle('on', left <= 0);
  }

  function drawFeed() {
    if (!ui.feed) return;
    ui.feed.replaceChildren(...(feed.length ? feed.map((f) => el('button', { type: 'button', class: 'cb-feed-row', title: 'Jump there', onclick: () => jump(f) },
      el('span', { class: 'cb-swatch', style: `--pin:${colors[f.c]}` }), el('span', { text: f.name }), el('small', { class: 'muted', text: `${f.x}, ${f.y}` })))
      : [el('p', { class: 'muted small', text: 'New pins from everyone show up here.' })]));
  }

  function jump(c) {
    const r = ui.stage.getBoundingClientRect();
    view.s = Math.max(view.s, 12);
    view.x = r.width / 2 - (c.x + 0.5) * view.s;
    view.y = r.height / 2 - (c.y + 0.5) * view.s;
    select(c);
  }

  function save() {
    if (!bitmap) return;
    const k = 4, c = document.createElement('canvas');
    c.width = bw * k; c.height = bh * k;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.drawImage(bitmap, 0, 0, c.width, c.height);
    c.toBlob((b) => b && W.download(b, 'winedog-corkboard.png'), 'image/png');
  }

  // ------------------------------------------------------------------ page

  function build() {
    ui = {};
    ui.canvas = el('canvas', { class: 'cb-canvas' });
    ui.status = el('span', { class: 'lv-status', hidden: true });
    ui.online = el('span', { class: 'cb-online' });
    ui.coords = el('span', { class: 'cb-coords' });
    ui.ready = el('span', { class: 'cb-ready' });
    const zb = (label, svg, fn) => el('button', { type: 'button', class: 'sc-tool', title: label, 'aria-label': label, html: `<svg class="dw-i" viewBox="0 0 24 24">${svg}</svg>`, onclick: fn });
    ui.zoom = el('div', { class: 'cb-zoom' },
      zb('Zoom in (+)', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6M11 8v6"/>', () => zoomCenter(1.5)),
      zb('Zoom out (-)', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>', () => zoomCenter(1 / 1.5)),
      zb('Fit the whole board', '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', () => { fit(); }));
    ui.stage = el('div', { class: 'cb-stage' }, ui.canvas, ui.zoom);
    ui.pins = el('div', { class: 'cb-pins' });
    ui.pinName = el('span', { class: 'cb-pin-name' });
    ui.sel = el('div', { class: 'cb-sel' });
    ui.ring = el('span', { class: 'cb-ring', hidden: true });
    ui.go = el('button', { type: 'button', class: 'primary lv-big cb-go', onclick: place });
    ui.feed = el('div', { class: 'cb-feed' });
    const head = el('div', { class: 'sc-top lv-top cb-top' },
      el('h2', {}, el('span', { class: 'cb-logo', html: `<svg class="dw-i" viewBox="0 0 24 24">${PIN}</svg>` }), 'Corkboard'),
      el('span', { class: 'cb-tag muted', text: 'One board for everyone. One pin a minute.' }),
      ui.status, el('span', { class: 'lv-grow' }), ui.coords, ui.online,
      el('span', { class: 'cb-ready-wrap', title: 'Your next pin' }, icon(PIN), ui.ready));
    const side = el('aside', { class: 'sc-side cb-side' },
      el('section', { class: 'sc-panel' }, el('h3', {}, 'Pick a pin ', ui.pinName), ui.pins),
      el('section', { class: 'sc-panel' }, el('h3', { text: 'Your spot' }), ui.sel, el('div', { class: 'cb-go-wrap' }, ui.ring, ui.go),
        el('p', { class: 'muted small', text: 'Drag to move around, scroll or pinch to zoom. Arrow keys nudge your spot and Enter pins it. Double-click pins straight away.' })),
      el('section', { class: 'sc-panel cb-feed-panel' }, el('h3', { text: 'Just pinned' }), ui.feed),
      el('section', { class: 'sc-panel' }, el('button', { type: 'button', class: 'small', text: 'Save as picture', onclick: save })));
    root = el('div', { class: 'sc lv cb' }, head, el('div', { class: 'sc-body' }, el('div', { class: 'sc-main' }, ui.stage), side));
    pane.replaceChildren(root);
    bindInput();
    drawSel();
    drawFeed();
    drawOnline();
    if (colors.length) { buildPalette(); fitted = false; fit(); }
    const loop = () => { raf = requestAnimationFrame(loop); if (dirty && active) render(); };
    loop();
  }

  function icon(svg) { return el('span', { html: `<svg class="dw-i" viewBox="0 0 24 24">${svg}</svg>` }).firstChild; }

  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) disconnect();
    else connect();
  });

  CB.show = (p) => {
    pane = p;
    active = true;
    if (!root) build();
    connect();
    dirty = true;
    requestAnimationFrame(() => { if (!fitted) fit(); dirty = true; });
  };
  CB.hide = () => { active = false; disconnect(); };
})();
