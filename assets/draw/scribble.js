// WineDog Draw: Scribble Challenge. Get a random scribble (or draw one for a friend), turn it into
// a real drawing, then reveal the before and after.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const S = (W.Scribble = {});
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k);
    return e;
  };
  const CW = 1000, CH = 700;
  const COLORS = ['#111111', '#ffffff', '#e5484d', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#d8456f', '#8b5a2b', '#f5d0a9', '#9ca3af', '#4b5563'];
  const SCRIBBLE_COLORS = { black: '#141414', red: '#e5484d', blue: '#2563eb' };
  const IDEAS = ['an animal', 'a monster', 'a dog', 'a food', 'a person', 'a vehicle', 'a plant', 'a fish', 'a building', 'a bird', 'a robot', 'a cat'];
  const st = { phase: 'scribble', tool: 'pen', color: '#111111', size: 8, scribColor: 'black', wild: false, onTop: true, timer: 0, ownScribble: false };
  let built = false, pane, ui = {}, active = false;
  const scrib = W.newCanvas(CW, CH), art = W.newCanvas(CW, CH);
  const undo = [], redo = [];
  let timerEnd = 0, timerId = 0, revealRaf = 0;

  // ---------------------------------------------------------------- random scribbles
  function randomScribble() {
    const x = scrib.getContext('2d');
    x.clearRect(0, 0, CW, CH);
    const n = st.wild ? 12 + ((Math.random() * 8) | 0) : 5 + ((Math.random() * 4) | 0);
    const pts = [];
    let px = 320 + Math.random() * 360, py = 230 + Math.random() * 240, ang = Math.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      pts.push([px, py]);
      if (Math.random() < (st.wild ? 0.35 : 0.2)) {
        // a little loop
        const r = 30 + Math.random() * 50, a0 = ang + Math.PI / 2;
        for (let k = 1; k <= 3; k++) { const a = a0 + (k * Math.PI * 2) / 4 * (Math.random() < 0.5 ? 1 : -1); pts.push([px + Math.cos(a) * r, py + Math.sin(a) * r]); }
      }
      ang += (Math.random() - 0.5) * 2.6;
      const len = 90 + Math.random() * (st.wild ? 200 : 260);
      px = Math.min(CW - 110, Math.max(110, px + Math.cos(ang) * len));
      py = Math.min(CH - 110, Math.max(110, py + Math.sin(ang) * len));
    }
    x.strokeStyle = SCRIBBLE_COLORS[st.scribColor];
    x.lineWidth = 7;
    x.lineCap = 'round';
    x.lineJoin = 'round';
    x.beginPath();
    x.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      x.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    x.stroke();
    st.ownScribble = false;
    render();
  }
  function recolorScribble() {
    const x = scrib.getContext('2d');
    x.save();
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = SCRIBBLE_COLORS[st.scribColor];
    x.fillRect(0, 0, CW, CH);
    x.restore();
    render();
  }

  // ---------------------------------------------------------------- rendering
  function compose(ctx, withArt = true, withScrib = true) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, CW, CH);
    if (withArt && !st.onTop) ctx.drawImage(art, 0, 0);
    if (withScrib) ctx.drawImage(scrib, 0, 0);
    if (withArt && st.onTop) ctx.drawImage(art, 0, 0);
  }
  function render() {
    if (!built || revealRaf) return;
    const x = ui.canvas.getContext('2d');
    compose(x);
    if (cursor && st.phase !== 'reveal' && st.tool !== 'fill') {
      x.beginPath();
      x.arc(cursor.x, cursor.y, Math.max(1.5, curSize() / 2), 0, Math.PI * 2);
      x.lineWidth = 1.5; x.strokeStyle = 'rgba(0,0,0,.45)'; x.stroke();
    }
  }
  const curSize = () => (st.tool === 'marker' ? st.size * 3 : st.tool === 'eraser' ? st.size * 3 : st.size);

  // ---------------------------------------------------------------- drawing
  const target = () => (st.phase === 'scribble' ? scrib : art);
  function snapshot() {
    undo.push({ which: st.phase === 'scribble' ? 'scrib' : 'art', c: W.cloneCanvas(target()) });
    if (undo.length > 30) undo.shift();
    redo.length = 0;
    updateUi();
  }
  function restoreFrom(stack, other) {
    const s = stack.pop();
    if (!s) return;
    const cv = s.which === 'scrib' ? scrib : art;
    other.push({ which: s.which, c: W.cloneCanvas(cv) });
    const x = cv.getContext('2d');
    x.clearRect(0, 0, CW, CH);
    x.drawImage(s.c, 0, 0);
    render();
    updateUi();
  }
  let cursor = null, stroke = null;
  function toCanvas(e) {
    const r = ui.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * CW, y: ((e.clientY - r.top) / r.height) * CH };
  }
  function strokeStyle(x) {
    x.lineCap = 'round';
    x.lineJoin = 'round';
    x.globalCompositeOperation = st.tool === 'eraser' ? 'destination-out' : 'source-over';
    x.strokeStyle = st.phase === 'scribble' ? SCRIBBLE_COLORS[st.scribColor] : st.color;
    x.globalAlpha = st.tool === 'marker' ? 0.55 : 1;
    x.lineWidth = st.phase === 'scribble' ? 7 : curSize();
  }
  function fillAt(p) {
    const tmp = W.newCanvas(CW, CH), tx = tmp.getContext('2d');
    compose(tx);
    const data = tx.getImageData(0, 0, CW, CH).data;
    const x0 = Math.floor(p.x), y0 = Math.floor(p.y);
    if (x0 < 0 || y0 < 0 || x0 >= CW || y0 >= CH) return;
    const i0 = (y0 * CW + x0) * 4, r0 = data[i0], g0 = data[i0 + 1], b0 = data[i0 + 2];
    const near = (i) => { const k = i * 4; return Math.abs(data[k] - r0) + Math.abs(data[k + 1] - g0) + Math.abs(data[k + 2] - b0) < 90; };
    const region = new Uint8Array(CW * CH), stack = [x0, y0];
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      let l = x, r = x;
      while (l >= 0 && !region[y * CW + l] && near(y * CW + l)) l--;
      while (r < CW && !region[y * CW + r] && near(y * CW + r)) r++;
      l++; r--;
      if (r < l) continue;
      for (let i = l; i <= r; i++) region[y * CW + i] = 1;
      for (const ny of [y - 1, y + 1]) {
        if (ny < 0 || ny >= CH) continue;
        let run = false;
        for (let i = l; i <= r; i++) { const ok = !region[ny * CW + i] && near(ny * CW + i); if (ok && !run) { stack.push(i, ny); run = true; } else if (!ok) run = false; }
      }
    }
    snapshot();
    const out = tx.createImageData(CW, CH), d = out.data;
    const c = [1, 3, 5].map((i) => parseInt(st.color.slice(i, i + 2), 16));
    // Grow the fill by 2 pixels so it tucks under soft line edges.
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      let on = region[y * CW + x];
      if (!on) for (let dy = -2; dy <= 2 && !on; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < CW && yy < CH && region[yy * CW + xx]) { on = 1; break; } }
      if (on) { const k = (y * CW + x) * 4; d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255; }
    }
    const fc = W.newCanvas(CW, CH);
    fc.getContext('2d').putImageData(out, 0, 0);
    const ax = art.getContext('2d');
    if (st.onTop) {
      // Keep fills under what was already drawn on top.
      const keep = W.cloneCanvas(art);
      ax.drawImage(fc, 0, 0);
      ax.drawImage(keep, 0, 0);
    } else ax.drawImage(fc, 0, 0);
    render();
  }

  // ---------------------------------------------------------------- phases
  function setPhase(p) {
    st.phase = p;
    if (p !== 'draw') stopTimer();
    if (p === 'reveal') playReveal();
    else { cancelAnimationFrame(revealRaf); revealRaf = 0; }
    if (p === 'scribble' && st.tool === 'fill') st.tool = 'pen';
    updateUi();
    render();
  }
  function isEmpty(c) {
    const d = c.getContext('2d').getImageData(0, 0, CW, CH).data;
    for (let i = 3; i < d.length; i += 16) if (d[i]) return false;
    return true;
  }
  function startDrawing() {
    if (isEmpty(scrib)) return W.toast('Get a scribble first: press "Random scribble" or draw one.');
    art.getContext('2d').clearRect(0, 0, CW, CH);
    undo.length = 0; redo.length = 0;
    ui.idea.textContent = `Idea: what if it's ${IDEAS[(Math.random() * IDEAS.length) | 0]}?`;
    setPhase('draw');
    if (st.timer) startTimer();
  }
  function startTimer() {
    stopTimer();
    if (!st.timer) return;
    timerEnd = Date.now() + st.timer * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((timerEnd - Date.now()) / 1000));
      ui.clock.hidden = false;
      ui.clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      ui.clock.classList.toggle('low', left <= 10);
      if (left <= 0) { stopTimer(); W.toast("Time's up! Here's your reveal."); setPhase('reveal'); }
    };
    tick();
    timerId = setInterval(tick, 250);
  }
  function stopTimer() { clearInterval(timerId); timerId = 0; if (ui.clock) ui.clock.hidden = true; }

  // Before → after wipe with a sparkle line.
  function playReveal() {
    cancelAnimationFrame(revealRaf);
    const before = W.newCanvas(CW, CH), after = W.newCanvas(CW, CH);
    compose(before.getContext('2d'), false, true);
    compose(after.getContext('2d'));
    const x = ui.canvas.getContext('2d');
    const t0 = performance.now();
    const label = (text) => {
      x.font = '600 30px ui-sans-serif, system-ui, sans-serif';
      const w = x.measureText(text).width + 36;
      x.fillStyle = 'rgba(17,17,17,.78)';
      x.beginPath(); x.roundRect ? x.roundRect(24, 24, w, 52, 26) : x.rect(24, 24, w, 52); x.fill();
      x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText(text, 42, 51);
    };
    const frame = (t) => {
      const e = (t - t0) / 1000;
      x.drawImage(before, 0, 0);
      if (e < 1.1) { label('The scribble'); }
      else {
        const k = Math.min(1, (e - 1.1) / 1.3), ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2, wx = ease * CW;
        x.save(); x.beginPath(); x.rect(0, 0, wx, CH); x.clip(); x.drawImage(after, 0, 0); x.restore();
        if (k < 1) {
          const g = x.createLinearGradient(wx - 30, 0, wx + 30, 0);
          g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,230,150,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          x.fillStyle = g; x.fillRect(wx - 30, 0, 60, CH);
          x.fillStyle = '#fff';
          for (let i = 0; i < 8; i++) { const sy = ((i * 97 + t / 3) % CH), sx = wx + Math.sin(i * 7 + t / 90) * 18; x.beginPath(); x.arc(sx, sy, 2.5 + (i % 3), 0, 7); x.fill(); }
          label('The scribble');
        } else label('The drawing!');
      }
      if (e < 3.2) revealRaf = requestAnimationFrame(frame);
      else { revealRaf = 0; saveToGallery(before, after); }
    };
    revealRaf = requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- saving and gallery
  function pairCanvas(scale = 1) {
    const pad = 40 * scale, head = 70 * scale, w = Math.round(CW * scale), h = Math.round(CH * scale);
    const c = W.newCanvas(w * 2 + pad * 3, h + head + pad), x = c.getContext('2d');
    x.fillStyle = '#f4f1f6';
    x.fillRect(0, 0, c.width, c.height);
    const b = W.newCanvas(CW, CH), a = W.newCanvas(CW, CH);
    compose(b.getContext('2d'), false, true);
    compose(a.getContext('2d'));
    x.fillStyle = '#1c1520';
    x.font = `600 ${Math.round(30 * scale)}px ui-sans-serif, system-ui, sans-serif`;
    x.textBaseline = 'middle';
    x.fillText('Before', pad, head / 2 + pad / 4);
    x.fillText('After', pad * 2 + w, head / 2 + pad / 4);
    for (const [img, ox] of [[b, pad], [a, pad * 2 + w]]) {
      x.save(); x.shadowColor = 'rgba(0,0,0,.18)'; x.shadowBlur = 18 * scale; x.fillStyle = '#fff'; x.fillRect(ox, head, w, h); x.restore();
      x.drawImage(img, ox, head, w, h);
    }
    return c;
  }
  function gallery() { try { return JSON.parse(localStorage.getItem('wd_scribbles')) || []; } catch { return []; } }
  function saveToGallery() {
    const c = pairCanvas(0.3);
    const list = [{ img: c.toDataURL('image/jpeg', 0.82), t: Date.now() }, ...gallery()].slice(0, 8);
    try { localStorage.setItem('wd_scribbles', JSON.stringify(list)); } catch {}
    renderGallery();
  }
  function renderGallery() {
    const list = gallery();
    ui.gallery.innerHTML = '';
    ui.galleryWrap.hidden = !list.length;
    list.forEach((g) => {
      const b = el('button', { type: 'button', class: 'sc-thumb', title: 'Open' }, el('img', { src: g.img, alt: 'Scribble before and after' }));
      b.addEventListener('click', () => W.dialog({ title: 'Scribble before and after', wide: true, buttons: [['ok', 'Close', true]], fields: [{ type: 'html', html: `<img src="${g.img}" style="width:100%;border-radius:10px">` }] }));
      ui.gallery.append(b);
    });
  }
  function download(c, name) { c.toBlob((b) => b && W.download(b, name), 'image/png'); }
  async function openInEditor() {
    if (W.doc.saved === false && W.history.list.length > 1 && !(await W.confirm('Replace your drawing?', 'This opens the scribble as a new picture in the Drawing tab, replacing what is there now.', 'Replace it'))) return;
    W.openTab('draw');
    await W.showEditor();
    const bg = W.newCanvas(CW, CH), bx = bg.getContext('2d');
    bx.fillStyle = '#fff'; bx.fillRect(0, 0, CW, CH);
    const layers = [W.makeLayer('Paper', bg)];
    const s = W.makeLayer('Scribble', W.cloneCanvas(scrib)), a = W.makeLayer('My drawing', W.cloneCanvas(art));
    if (st.onTop) layers.push(s, a); else layers.push(a, s);
    W.doc.w = CW; W.doc.h = CH;
    W.loadDoc({ w: CW, h: CH, layers, name: 'Scribble', active: layers.length - 1, historyName: 'From Scribble Challenge' });
  }

  // ---------------------------------------------------------------- page
  function build() {
    built = true;
    ui.canvas = el('canvas', { class: 'sc-canvas', width: CW, height: CH });
    ui.clock = el('div', { class: 'sc-clock', hidden: true });
    ui.stage = el('div', { class: 'sc-stage' }, el('div', { class: 'sc-paper' }, ui.canvas), ui.clock);

    const toolBtn = (id, label, svg) => el('button', { type: 'button', class: 'sc-tool', 'data-tool': id, title: label, html: `<svg class="dw-i" viewBox="0 0 24 24">${svg}</svg>`, onclick: () => { st.tool = id; updateUi(); } });
    ui.tools = el('div', { class: 'sc-tools' },
      toolBtn('pen', 'Pen', '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4.5 1.5L5 15z"/>'),
      toolBtn('marker', 'Marker (see-through)', '<path d="m9 15 6.5-9.5a2 2 0 0 1 3 2.5L11 17z"/><path d="M9 15 7 19h4l0-2M4 21h16"/>'),
      toolBtn('fill', 'Fill', '<path d="m18.5 11-7.5-7.5-8 8a2 2 0 0 0 0 2.8l4.7 4.7a2 2 0 0 0 2.8 0z"/><path d="M3.2 12.8h15.3M21.8 19.5a1.8 1.8 0 1 1-3.6 0c0-1.5 1.8-3.8 1.8-3.8s1.8 2.3 1.8 3.8z"/>'),
      toolBtn('eraser', 'Eraser', '<path d="m7.5 20.5-4-4a2 2 0 0 1 0-2.8l9.9-9.9a2 2 0 0 1 2.8 0l4.1 4.1a2 2 0 0 1 0 2.8L11.5 19.5"/><path d="M21 20.5H7.5"/>'),
      el('span', { class: 'sc-sep' }),
      ui.undo = el('button', { type: 'button', class: 'sc-tool', title: 'Undo (Ctrl+Z)', html: '<svg class="dw-i" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>', onclick: () => restoreFrom(undo, redo) }),
      ui.redo = el('button', { type: 'button', class: 'sc-tool', title: 'Redo (Ctrl+Y)', html: '<svg class="dw-i" viewBox="0 0 24 24"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>', onclick: () => restoreFrom(redo, undo) }));
    ui.sizes = el('div', { class: 'sc-sizes' });
    for (const s of [3, 8, 16, 32]) ui.sizes.append(el('button', { type: 'button', 'data-s': s, title: `Size ${s}`, html: `<i style="width:${Math.max(4, s / 1.4)}px;height:${Math.max(4, s / 1.4)}px"></i>`, onclick: () => { st.size = s; updateUi(); } }));
    ui.colors = el('div', { class: 'sc-colors' });
    for (const c of COLORS) {
      const b = el('button', { type: 'button', 'data-c': c, title: c, onclick: () => { st.color = c; updateUi(); } });
      b.style.background = c;
      ui.colors.append(b);
    }
    ui.custom = el('input', { type: 'color', value: '#d8456f', title: 'Any color' });
    ui.custom.addEventListener('input', () => { st.color = ui.custom.value; updateUi(); });
    ui.colors.append(el('label', { class: 'sc-custom', title: 'Pick any color' }, ui.custom));

    const seg = (opts, get, set) => {
      const s = el('div', { class: 'seg' });
      const btns = opts.map(([v, l]) => el('button', { type: 'button', text: l, onclick: () => { set(v); mark(); } }));
      const mark = () => btns.forEach((b, i) => b.classList.toggle('on', opts[i][0] === get()));
      mark();
      s.append(...btns);
      s.mark = mark;
      return s;
    };
    ui.steps = el('div', { class: 'sc-steps' },
      el('span', { 'data-p': 'scribble' }, el('b', { text: '1' }), 'Scribble'),
      el('i', { text: '→' }),
      el('span', { 'data-p': 'draw' }, el('b', { text: '2' }), 'Make it a drawing'),
      el('i', { text: '→' }),
      el('span', { 'data-p': 'reveal' }, el('b', { text: '3' }), 'Reveal'));

    ui.pScribble = el('section', { class: 'sc-panel' },
      el('h3', { text: 'Get a scribble' }),
      el('p', { class: 'muted', text: 'Get a random scribble, or draw a messy one yourself and pass the device to a friend.' }),
      el('button', { type: 'button', class: 'primary', text: 'Random scribble', onclick: randomScribble }),
      el('button', { type: 'button', class: 'small', text: 'Draw my own scribble', onclick: () => { scrib.getContext('2d').clearRect(0, 0, CW, CH); st.ownScribble = true; st.tool = 'pen'; render(); updateUi(); W.toast('Scribble anything on the paper.'); } }),
      el('label', {}, 'Scribble'),
      seg([['simple', 'Simple'], ['wild', 'Wild']], () => (st.wild ? 'wild' : 'simple'), (v) => { st.wild = v === 'wild'; }),
      el('label', {}, 'Scribble color'),
      seg([['black', 'Black'], ['red', 'Red'], ['blue', 'Blue']], () => st.scribColor, (v) => { st.scribColor = v; recolorScribble(); }),
      el('label', {}, 'Timer'),
      seg([[0, 'None'], [60, '1 min'], [180, '3 min'], [300, '5 min']], () => st.timer, (v) => { st.timer = v; }),
      el('button', { type: 'button', class: 'primary', text: 'Start drawing →', onclick: startDrawing }));
    ui.idea = el('p', { class: 'sc-idea' });
    ui.pDraw = el('section', { class: 'sc-panel' },
      el('h3', { text: 'Turn it into something' }),
      el('p', { class: 'muted', text: 'Use the scribble as part of your drawing. Color it in, add faces, legs, anything.' }),
      ui.idea,
      el('label', { class: 'check' }, ui.onTop = el('input', { type: 'checkbox' }), ' Draw over the scribble'),
      el('p', { class: 'muted small', text: 'Turn this off to color underneath the scribble lines, like a coloring book.' }),
      el('button', { type: 'button', class: 'primary', text: 'Reveal ✨', onclick: () => setPhase('reveal') }),
      el('button', { type: 'button', class: 'small', text: '← Back to the scribble', onclick: () => setPhase('scribble') }));
    ui.onTop.checked = st.onTop;
    ui.onTop.addEventListener('change', () => { st.onTop = ui.onTop.checked; render(); });
    ui.pReveal = el('section', { class: 'sc-panel' },
      el('h3', { text: 'Ta-da!' }),
      el('p', { class: 'muted', text: 'Save it, share it, or keep going in the Drawing tab.' }),
      el('button', { type: 'button', class: 'small', text: 'Play the reveal again', onclick: playReveal }),
      el('button', { type: 'button', class: 'primary', text: 'Save before and after', onclick: () => download(pairCanvas(1), 'scribble-before-after.png') }),
      el('button', { type: 'button', class: 'small', text: 'Save just the drawing', onclick: () => { const c = W.newCanvas(CW, CH); compose(c.getContext('2d')); download(c, 'scribble-drawing.png'); } }),
      el('button', { type: 'button', class: 'small', text: 'Keep editing in the Drawing tab', onclick: openInEditor }),
      el('button', { type: 'button', class: 'small', text: 'Keep drawing on it', onclick: () => setPhase('draw') }),
      el('button', { type: 'button', class: 'small', text: 'New scribble', onclick: () => { art.getContext('2d').clearRect(0, 0, CW, CH); randomScribble(); setPhase('scribble'); } }));
    ui.gallery = el('div', { class: 'sc-gallery' });
    ui.galleryWrap = el('section', { class: 'sc-panel sc-gal' }, el('h3', { text: 'Your scribbles' }), ui.gallery);
    const side = el('aside', { class: 'sc-side' }, ui.pScribble, ui.pDraw, ui.pReveal, ui.galleryWrap);
    const top = el('div', { class: 'sc-top' }, el('h2', { text: 'Scribble Challenge' }), ui.steps);
    const bar = el('div', { class: 'sc-bar' }, ui.tools, ui.sizes, ui.colors);
    pane.append(el('div', { class: 'sc' }, top, el('div', { class: 'sc-body' }, el('div', { class: 'sc-main' }, bar, ui.stage), side)));

    // Pointer input.
    const cv = ui.canvas;
    cv.addEventListener('pointerdown', (e) => {
      if (st.phase === 'reveal' || e.button > 0) return;
      if (st.phase === 'scribble' && !st.ownScribble) { W.toast('Press "Draw my own scribble" to draw one, or "Start drawing" to use this one.'); return; }
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch {}
      const p = toCanvas(e);
      if (st.tool === 'fill' && st.phase === 'draw') { fillAt(p); return; }
      snapshot();
      stroke = { pts: [p], base: W.cloneCanvas(target()) };
      drawStroke();
    });
    cv.addEventListener('pointermove', (e) => {
      cursor = toCanvas(e);
      if (stroke) {
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ce of evs.length ? evs : [e]) stroke.pts.push(toCanvas(ce));
        drawStroke();
      } else render();
    });
    const end = () => { stroke = null; render(); };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { cursor = null; render(); });
    document.addEventListener('keydown', (e) => {
      if (!active || pane.hidden || W.dialogOpen?.() || e.target.closest?.('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); restoreFrom(undo, redo); }
      else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); restoreFrom(redo, undo); }
    });
    randomScribble();
    renderGallery();
  }
  // Whole stroke is redrawn from its starting copy, so the see-through marker doesn't build up.
  function drawStroke() {
    const c = target(), x = c.getContext('2d'), pts = stroke.pts;
    x.save();
    x.globalCompositeOperation = 'copy';
    x.drawImage(stroke.base, 0, 0);
    x.restore();
    x.save();
    strokeStyle(x);
    x.beginPath();
    x.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) x.lineTo(pts[0].x + 0.1, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
      x.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    if (pts.length > 1) x.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    x.stroke();
    x.restore();
    render();
  }

  function updateUi() {
    if (!built) return;
    ui.pScribble.hidden = st.phase !== 'scribble';
    ui.pDraw.hidden = st.phase !== 'draw';
    ui.pReveal.hidden = st.phase !== 'reveal';
    ui.steps.querySelectorAll('span').forEach((s) => {
      const order = ['scribble', 'draw', 'reveal'];
      s.classList.toggle('on', s.dataset.p === st.phase);
      s.classList.toggle('done', order.indexOf(s.dataset.p) < order.indexOf(st.phase));
    });
    const drawing = st.phase === 'draw' || (st.phase === 'scribble' && st.ownScribble);
    ui.tools.parentElement.classList.toggle('off', !drawing);
    ui.tools.querySelectorAll('[data-tool]').forEach((b) => {
      b.classList.toggle('on', b.dataset.tool === st.tool);
      b.disabled = st.phase === 'scribble' && (b.dataset.tool === 'fill' || b.dataset.tool === 'marker');
    });
    ui.sizes.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.s) === st.size));
    ui.colors.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === st.color));
    ui.colors.classList.toggle('off', st.phase === 'scribble');
    ui.undo.disabled = !undo.length;
    ui.redo.disabled = !redo.length;
    ui.canvas.style.cursor = !drawing ? 'default' : st.tool === 'fill' ? 'cell' : 'none';
  }

  S.show = (p) => {
    pane = p;
    active = true;
    if (!built) build();
    updateUi();
    render();
  };
  S.hide = () => { active = false; };
  S._state = st;
  S._fill = (x, y) => fillAt({ x, y });
  S._start = startDrawing;
  S._phase = setPhase;
})();
