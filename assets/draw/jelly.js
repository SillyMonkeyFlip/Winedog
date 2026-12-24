// WineDog Draw: Jelly Maker. Paint the parts of a picture that should be squishy, then pull,
// poke and wobble them like jelly, and save the result as an animated GIF.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const J = (W.Jelly = {});
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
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
  const MAX_SIDE = 720;
  // How each kind of jelly moves: k pulls points home, c ties neighbours together (so a poke ripples
  // across the jelly instead of moving one spot), damp is how fast it calms down.
  const FEELS = {
    jelly: { label: 'Jelly', k: 200, c: 900, damp: 1 },
    bouncy: { label: 'Bouncy', k: 340, c: 450, damp: 0.55 },
    gooey: { label: 'Gooey', k: 70, c: 1300, damp: 1.7 },
    stiff: { label: 'Firm', k: 620, c: 650, damp: 1.3 },
  };
  const st = { img: null, mask: null, mode: 'paint', tool: 'brush', soft: true, size: 70, stretch: 60, wobble: 60, grab: 22, feel: 'jelly', auto: false };
  try { Object.assign(st, JSON.parse(localStorage.getItem('wd_jelly_opts')) || {}); } catch {}
  st.mode = 'paint'; st.auto = false; st.img = null; st.mask = null;
  if (!FEELS[st.feel]) st.feel = 'jelly';
  const saveOpts = () => { try { localStorage.setItem('wd_jelly_opts', JSON.stringify({ tool: st.tool, soft: st.soft, size: st.size, stretch: st.stretch, wobble: st.wobble, grab: st.grab, feel: st.feel })); } catch {} };
  let built = false, pane, ui = {}, raf = 0, active = false;

  // ---------------------------------------------------------------- the built-in sample (an original WineDog blob)
  function sample() {
    const w = 640, h = 520;
    const c = W.newCanvas(w, h), x = c.getContext('2d');
    const bg = x.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#ffe9f1'); bg.addColorStop(1, '#e9e4ff');
    x.fillStyle = bg; x.fillRect(0, 0, w, h);
    x.fillStyle = 'rgba(255,255,255,.7)';
    for (const [sx, sy, r] of [[80, 70, 6], [560, 110, 8], [120, 420, 5], [540, 430, 7], [300, 40, 4]]) { x.beginPath(); x.arc(sx, sy, r, 0, 7); x.fill(); }
    // body
    x.save();
    x.shadowColor = 'rgba(120,60,90,.25)'; x.shadowBlur = 30; x.shadowOffsetY = 14;
    const g = x.createRadialGradient(270, 210, 40, 320, 300, 260);
    g.addColorStop(0, '#fffdfb'); g.addColorStop(1, '#ffe0cf');
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(320, 110);
    x.bezierCurveTo(470, 110, 540, 230, 540, 340);
    x.bezierCurveTo(540, 440, 450, 470, 320, 470);
    x.bezierCurveTo(190, 470, 100, 440, 100, 340);
    x.bezierCurveTo(100, 230, 170, 110, 320, 110);
    x.fill();
    x.restore();
    x.strokeStyle = '#e8b6a2'; x.lineWidth = 3; x.stroke();
    // cheeks
    for (const cx of [205, 435]) {
      const cg = x.createRadialGradient(cx, 345, 4, cx, 345, 58);
      cg.addColorStop(0, 'rgba(255,120,150,.75)'); cg.addColorStop(1, 'rgba(255,120,150,0)');
      x.fillStyle = cg; x.beginPath(); x.arc(cx, 345, 60, 0, 7); x.fill();
    }
    // eyes
    x.fillStyle = '#3b2430';
    for (const ex of [255, 385]) { x.beginPath(); x.ellipse(ex, 290, 13, 17, 0, 0, 7); x.fill(); }
    x.fillStyle = '#fff';
    for (const ex of [250, 380]) { x.beginPath(); x.arc(ex, 283, 5, 0, 7); x.fill(); }
    // mouth
    x.strokeStyle = '#3b2430'; x.lineWidth = 5; x.lineCap = 'round';
    x.beginPath(); x.moveTo(300, 335); x.quadraticCurveTo(310, 350, 320, 336); x.quadraticCurveTo(330, 350, 340, 335); x.stroke();
    // wine-red bow
    x.fillStyle = '#d8456f';
    x.beginPath(); x.moveTo(320, 130); x.lineTo(270, 100); x.lineTo(272, 160); x.closePath(); x.fill();
    x.beginPath(); x.moveTo(320, 130); x.lineTo(370, 100); x.lineTo(368, 160); x.closePath(); x.fill();
    x.beginPath(); x.arc(320, 130, 12, 0, 7); x.fill();
    const m = W.newCanvas(w, h), mx = m.getContext('2d');
    for (const cx of [205, 435]) {
      const mg = mx.createRadialGradient(cx, 345, 10, cx, 345, 95);
      mg.addColorStop(0, '#fff'); mg.addColorStop(0.6, 'rgba(255,255,255,.9)'); mg.addColorStop(1, 'rgba(255,255,255,0)');
      mx.fillStyle = mg; mx.beginPath(); mx.arc(cx, 345, 95, 0, 7); mx.fill();
    }
    return { img: c, mask: m };
  }

  // ---------------------------------------------------------------- loading pictures
  function setPicture(src, mask) {
    const iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    const s = Math.min(1, MAX_SIDE / Math.max(iw, ih));
    const w = Math.max(16, Math.round(iw * s)), h = Math.max(16, Math.round(ih * s));
    st.img = W.newCanvas(w, h);
    const x = st.img.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, w, h);
    st.mask = mask || W.newCanvas(w, h);
    undo.length = 0; redo.length = 0;
    cancelGif();
    setMode('paint');
    layout();
    renderPaint();
    updateUi();
  }
  async function fromFile(f) {
    try { setPicture(await W.loadImageFile(f)); }
    catch { W.toast("Couldn't open that picture."); }
  }
  async function fromDrawing() {
    if (!W.doc.layers.length) await W.loadAutosave?.();
    if (!W.doc.layers.length) return W.toast('Draw something on the Drawing tab first.');
    W.finishTool?.();
    setPicture(W.flatten());
    W.toast('Now paint the parts that should be squishy.');
  }

  // ---------------------------------------------------------------- building the page
  function build() {
    built = true;
    ui.paint = el('canvas', { class: 'jl-canvas' });
    ui.gl = el('canvas', { class: 'jl-canvas', hidden: true });
    ui.wrap = el('div', { class: 'jl-wrap' }, ui.paint, ui.gl);
    ui.empty = el('div', { class: 'jl-empty' },
      el('div', { class: 'jl-empty-art', html: '<svg viewBox="0 0 24 24" class="dw-i"><path d="M4 15.5C4 9.5 7.6 5 12 5s8 4.5 8 10.5c0 2.5-1.6 3.5-3.2 3.5-1.3 0-1.8-1-2.8-1s-1.5 1-2 1-1-1-2-1-1.5 1-2.8 1C5.6 19 4 18 4 15.5z"/></svg>' }),
      el('h2', { text: 'Make any picture squishy' }),
      el('p', { class: 'muted', text: 'Drop a picture here, paste one, or pick one on the right.' }),
      el('div', { class: 'jl-empty-btns' },
        el('button', { type: 'button', class: 'primary small', text: 'Choose a picture', onclick: () => ui.file.click() }),
        el('button', { type: 'button', class: 'small', text: 'Try the sample', onclick: () => { const s = sample(); setPicture(s.img, s.mask); } })));
    ui.hint = el('div', { class: 'jl-hint' });
    ui.rec = el('div', { class: 'jl-rec', hidden: true });
    ui.stage = el('div', { class: 'jl-stage' }, ui.wrap, ui.empty, ui.hint, ui.rec);
    ui.file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    ui.file.addEventListener('change', () => { const f = ui.file.files[0]; ui.file.value = ''; if (f) fromFile(f); });

    const seg = (opts, get, set) => {
      const s = el('div', { class: 'seg' });
      const btns = opts.map(([v, l]) => el('button', { type: 'button', text: l, onclick: () => { set(v); mark(); } }));
      const mark = () => btns.forEach((b, i) => b.classList.toggle('on', opts[i][0] === get()));
      mark();
      s.append(...btns);
      return s;
    };
    const range = (label, min, max, get, set) => {
      const r = el('input', { type: 'range', min, max, value: get() });
      const out = el('output', { text: get() });
      r.addEventListener('input', () => { set(Number(r.value)); out.textContent = r.value; saveOpts(); });
      return el('label', { class: 'jl-range' }, el('span', { text: label }), r, out);
    };

    ui.playBtn = el('button', { type: 'button', class: 'primary jl-play', onclick: () => setMode(st.mode === 'play' ? 'paint' : 'play') });
    ui.autoBtn = el('button', { type: 'button', class: 'small', text: 'Auto wobble', title: 'Pokes the jelly by itself (A)', onclick: () => { st.auto = !st.auto; updateUi(); } });
    ui.calmBtn = el('button', { type: 'button', class: 'small', text: 'Calm down', title: 'Stops all the wobbling (R)', onclick: calm });
    ui.gifBtn = el('button', { type: 'button', class: 'small', text: 'Save GIF', onclick: recordGif });
    ui.undoBtn = el('button', { type: 'button', class: 'small', title: 'Undo (Ctrl+Z)', text: '↶ Undo', onclick: doUndo });
    ui.redoBtn = el('button', { type: 'button', class: 'small', title: 'Redo (Ctrl+Shift+Z)', text: '↷ Redo', onclick: doRedo });
    ui.toolSeg = seg([['brush', 'Brush'], ['eraser', 'Eraser']], () => st.tool, (v) => { st.tool = v; saveOpts(); });
    ui.sizeRange = range('Brush size', 8, 240, () => st.size, (v) => { st.size = v; });
    ui.paintTools = el('div', { class: 'jl-tools' },
      ui.toolSeg,
      seg([['soft', 'Soft edge'], ['sharp', 'Sharp edge']], () => (st.soft ? 'soft' : 'sharp'), (v) => { st.soft = v === 'soft'; saveOpts(); }),
      ui.sizeRange,
      el('div', { class: 'jl-row' }, ui.undoBtn, ui.redoBtn),
      el('div', { class: 'jl-row' },
        el('button', { type: 'button', class: 'small', text: 'Clear', onclick: () => editMask((x, w, h) => x.clearRect(0, 0, w, h)) }),
        el('button', { type: 'button', class: 'small', text: 'Invert', title: 'Swap squishy and still parts', onclick: () => editMask((x, w, h) => { x.globalCompositeOperation = 'xor'; x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }) }),
        el('button', { type: 'button', class: 'small', text: 'All squishy', onclick: () => editMask((x, w, h) => { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }) })),
      el('p', { class: 'muted small jl-keys', html: '<kbd>B</kbd> brush · <kbd>E</kbd> eraser · <kbd>[</kbd> <kbd>]</kbd> size · scroll to resize' }));
    const side = el('aside', { class: 'jl-side' },
      el('div', { class: 'jl-head' }, el('h2', { text: 'Jelly Maker' }), el('p', { class: 'muted', text: 'Paint the parts that should be squishy, then pull, poke and wobble them.' })),
      el('section', { class: 'jl-step' },
        el('h3', {}, el('b', { text: '1' }), 'Pick a picture'),
        el('div', { class: 'jl-row' },
          el('button', { type: 'button', class: 'small', text: 'Choose picture', onclick: () => ui.file.click() }),
          el('button', { type: 'button', class: 'small', text: 'Use my drawing', onclick: fromDrawing }),
          el('button', { type: 'button', class: 'small', text: 'Sample', onclick: () => { const s = sample(); setPicture(s.img, s.mask); } })),
        el('p', { class: 'muted small', text: 'You can also drop or paste a picture.' })),
      ui.step2 = el('section', { class: 'jl-step' }, el('h3', {}, el('b', { text: '2' }), 'Paint the squishy parts'), ui.paintTools),
      el('section', { class: 'jl-step' },
        el('h3', {}, el('b', { text: '3' }), 'Squish it'),
        ui.playBtn,
        el('div', { class: 'jl-feel' }, el('span', { class: 'muted small', text: 'Feels like' }),
          seg(Object.entries(FEELS).map(([k, f]) => [k, f.label]), () => st.feel, (v) => { st.feel = v; saveOpts(); if (st.mode === 'play' && mesh) poke(centre(), 0.8); })),
        range('Stretch', 10, 100, () => st.stretch, (v) => { st.stretch = v; }),
        range('Wobble', 0, 100, () => st.wobble, (v) => { st.wobble = v; }),
        range('Pull area', 8, 50, () => st.grab, (v) => { st.grab = v; }),
        el('div', { class: 'jl-row' }, ui.autoBtn, ui.calmBtn),
        el('p', { class: 'muted small jl-keys', html: '<kbd>Space</kbd> play / paint · <kbd>A</kbd> auto · <kbd>R</kbd> calm' })),
      el('section', { class: 'jl-step' },
        el('h3', {}, el('b', { text: '4' }), 'Save it'),
        el('div', { class: 'jl-row' }, ui.gifBtn,
          el('button', { type: 'button', class: 'small', text: 'Save picture', onclick: savePng })),
        el('p', { class: 'muted small', text: 'Save GIF records 3 seconds. Squish it while it records!' })));
    pane.append(el('div', { class: 'jl' }, ui.stage, side), ui.file);

    wirePointer();
    // Drop and paste.
    ui.stage.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); ui.stage.classList.add('drop'); } });
    ui.stage.addEventListener('dragleave', () => ui.stage.classList.remove('drop'));
    ui.stage.addEventListener('drop', (e) => { e.preventDefault(); ui.stage.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (f) fromFile(f); });
    document.addEventListener('paste', (e) => {
      if (!active || pane.hidden || e.target.closest?.('input, textarea')) return;
      const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
      if (it) { e.preventDefault(); fromFile(it.getAsFile()); }
    });
    document.addEventListener('keydown', onKey);
    ui.stage.addEventListener('wheel', (e) => {
      if (!st.img || st.mode !== 'paint') return;
      e.preventDefault();
      setSize(st.size * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
    }, { passive: false });
    new ResizeObserver(layout).observe(ui.stage);
    updateUi();
  }

  // ---------------------------------------------------------------- keyboard
  function setSize(v) {
    st.size = Math.round(clamp(v, 8, 240));
    const r = ui.sizeRange.querySelector('input'), o = ui.sizeRange.querySelector('output');
    r.value = st.size; o.textContent = st.size;
    saveOpts();
    renderPaint();
  }
  function setTool(t) {
    st.tool = t; saveOpts();
    [...ui.toolSeg.children].forEach((b, i) => b.classList.toggle('on', (i === 0 ? 'brush' : 'eraser') === t));
  }
  function onKey(e) {
    if (!active || !built || pane.hidden || !pane.isConnected || pane.offsetParent === null) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (!st.img) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? doRedo() : doUndo(); }
    if (mod && k === 'y') { e.preventDefault(); return doRedo(); }
    if (mod || e.altKey) return;
    if (k === ' ') { e.preventDefault(); return setMode(st.mode === 'play' ? 'paint' : 'play'); }
    if (st.mode === 'paint') {
      if (k === '[') return setSize(st.size / 1.15);
      if (k === ']') return setSize(st.size * 1.15);
      if (k === 'b') return setTool('brush');
      if (k === 'e') return setTool('eraser');
    } else {
      if (k === 'a') { st.auto = !st.auto; return updateUi(); }
      if (k === 'r') return calm();
    }
  }

  function updateUi() {
    if (!built) return;
    const has = !!st.img;
    ui.empty.hidden = has;
    ui.wrap.hidden = !has;
    ui.playBtn.textContent = st.mode === 'play' ? 'Back to painting' : 'Play!';
    ui.playBtn.disabled = !has;
    ui.gifBtn.disabled = !has;
    ui.autoBtn.disabled = !has || st.mode !== 'play';
    ui.calmBtn.disabled = !has || st.mode !== 'play';
    ui.autoBtn.classList.toggle('on', st.auto);
    ui.undoBtn.disabled = !undo.length;
    ui.redoBtn.disabled = !redo.length;
    ui.step2.classList.toggle('off', st.mode === 'play');
    ui.paint.hidden = st.mode === 'play';
    ui.gl.hidden = st.mode !== 'play';
    ui.hint.textContent = !has ? '' : st.mode === 'play'
      ? 'Drag the squishy parts to pull them, then let go. Tap to poke. Two fingers work too.'
      : 'Paint over the parts that should be squishy, like cheeks. Then press Play!';
  }

  // ---------------------------------------------------------------- layout
  let scale = 1, margin = 0;
  function layout() {
    if (!built || !st.img) return;
    const r = ui.stage.getBoundingClientRect();
    if (!r.width) return;
    const w = st.img.width, h = st.img.height;
    margin = Math.round(Math.min(w, h) * 0.3);
    const fw = w + margin * 2, fh = h + margin * 2;
    scale = Math.min((r.width - 24) / fw, (r.height - 70) / fh, 1.6);
    ui.wrap.style.width = fw * scale + 'px';
    ui.wrap.style.height = fh * scale + 'px';
    ui.paint.width = w; ui.paint.height = h;
    ui.paint.style.cssText = `left:${margin * scale}px;top:${margin * scale}px;width:${w * scale}px;height:${h * scale}px`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ui.gl.width = Math.round(fw * scale * dpr); ui.gl.height = Math.round(fh * scale * dpr);
    ui.gl.style.cssText = `left:0;top:0;width:${fw * scale}px;height:${fh * scale}px`;
    renderPaint();
  }
  // Pointer position in picture pixels.
  function toImg(e) {
    const r = ui.wrap.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale - margin, y: (e.clientY - r.top) / scale - margin };
  }

  // ---------------------------------------------------------------- painting the squishy mask
  let cursor = null;
  const undo = [], redo = [];
  function snapshot() { return st.mask.getContext('2d').getImageData(0, 0, st.mask.width, st.mask.height); }
  function pushUndo() {
    undo.push(snapshot());
    if (undo.length > 40) undo.shift();
    redo.length = 0;
    updateUi();
  }
  function restore(from, to) {
    if (!st.img || !from.length) return;
    if (st.mode !== 'paint') setMode('paint');
    to.push(snapshot());
    st.mask.getContext('2d').putImageData(from.pop(), 0, 0);
    renderPaint();
    updateUi();
  }
  const doUndo = () => restore(undo, redo);
  const doRedo = () => restore(redo, undo);
  // A one-click change to the whole mask (clear, invert, fill), saved for undo.
  function editMask(fn) {
    if (!st.img) return;
    if (st.mode !== 'paint') setMode('paint');
    pushUndo();
    const x = st.mask.getContext('2d');
    x.save(); fn(x, st.mask.width, st.mask.height); x.restore();
    renderPaint();
  }
  function renderPaint() {
    if (!st.img || st.mode !== 'paint') return;
    const x = ui.paint.getContext('2d');
    x.clearRect(0, 0, ui.paint.width, ui.paint.height);
    x.drawImage(st.img, 0, 0);
    const t = W.scratch('jellytint', st.img.width, st.img.height);
    const tx = t.getContext('2d');
    tx.drawImage(st.mask, 0, 0);
    tx.globalCompositeOperation = 'source-in';
    tx.fillStyle = 'rgba(255,70,140,.55)';
    tx.fillRect(0, 0, t.width, t.height);
    tx.globalCompositeOperation = 'source-over';
    x.drawImage(t, 0, 0);
    if (cursor) {
      x.beginPath();
      x.arc(cursor.x, cursor.y, st.size / 2, 0, Math.PI * 2);
      x.lineWidth = 2 / scale; x.strokeStyle = 'rgba(0,0,0,.6)'; x.stroke();
      if (st.tool === 'eraser') x.setLineDash([5 / scale, 4 / scale]);
      x.lineWidth = 1 / scale; x.strokeStyle = '#fff'; x.stroke();
      x.setLineDash([]);
    }
  }
  function dab(p) {
    const x = st.mask.getContext('2d'), r = st.size / 2;
    x.save();
    x.globalCompositeOperation = st.tool === 'eraser' ? 'destination-out' : 'source-over';
    if (st.soft) {
      const g = x.createRadialGradient(p.x, p.y, r * 0.2, p.x, p.y, r);
      g.addColorStop(0, 'rgba(255,255,255,.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g;
    } else x.fillStyle = '#fff';
    x.beginPath(); x.arc(p.x, p.y, r, 0, Math.PI * 2); x.fill();
    x.restore();
  }

  // ---------------------------------------------------------------- the jelly mesh
  let mesh = null;
  function buildMesh() {
    const w = st.img.width, h = st.img.height;
    const cols = clamp(Math.round(w / 12), 12, 60), rows = clamp(Math.round((cols * h) / w), 8, 60);
    const n = (cols + 1) * (rows + 1);
    const rest = new Float32Array(n * 2), uv = new Float32Array(n * 2), wt = new Float32Array(n);
    const blur = W.newCanvas(w, h), bx = blur.getContext('2d');
    bx.filter = `blur(${Math.max(3, Math.round(Math.min(w, h) / 60))}px)`;
    bx.drawImage(st.mask, 0, 0);
    bx.filter = 'none';
    const md = bx.getImageData(0, 0, w, h).data;
    // Opaque pictures keep their outline still, so pulling never tears a see-through hole at the
    // edge or slides the picture out of its frame. Stickers with see-through edges can move freely.
    let edgeOpaque = 0, edgeCount = 0;
    const id = W.scratch('jellyedge', w, h).getContext('2d');
    id.drawImage(st.img, 0, 0);
    const pd = id.getImageData(0, 0, w, h).data;
    for (let k = 0; k <= cols; k++) for (const py of [0, h - 1]) { edgeCount++; if (pd[(py * w + Math.min(w - 1, Math.round((k / cols) * w))) * 4 + 3] > 200) edgeOpaque++; }
    for (let j = 0; j <= rows; j++) for (const px of [0, w - 1]) { edgeCount++; if (pd[(Math.min(h - 1, Math.round((j / rows) * h)) * w + px) * 4 + 3] > 200) edgeOpaque++; }
    const pin = edgeOpaque / edgeCount > 0.5;
    for (let j = 0, i = 0; j <= rows; j++) for (let k = 0; k <= cols; k++, i++) {
      const x = (k / cols) * w, y = (j / rows) * h;
      rest[i * 2] = x; rest[i * 2 + 1] = y;
      uv[i * 2] = k / cols; uv[i * 2 + 1] = j / rows;
      const px = Math.min(w - 1, Math.round(x)), py = Math.min(h - 1, Math.round(y));
      wt[i] = md[(py * w + px) * 4 + 3] / 255;
      if (pin) {
        const ring = Math.min(k, j, cols - k, rows - j);
        wt[i] *= ring === 0 ? 0 : ring === 1 ? 0.35 : ring === 2 ? 0.75 : 1;
      }
    }
    const idx = new Uint16Array(cols * rows * 6);
    for (let j = 0, t = 0; j < rows; j++) for (let k = 0; k < cols; k++) {
      const a = j * (cols + 1) + k, b = a + 1, c = a + cols + 1, d = c + 1;
      idx.set([a, b, c, b, d, c], t); t += 6;
    }
    let total = 0, cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { total += wt[i]; cx += rest[i * 2] * wt[i]; cy += rest[i * 2 + 1] * wt[i]; }
    mesh = {
      cols, rows, n, rest, uv, wt, idx, empty: total < 0.5,
      d: new Float32Array(n * 2), v: new Float32Array(n * 2), pos: new Float32Array(n * 2), tg: new Float32Array(n * 2),
      centre: total ? { x: cx / total, y: cy / total } : { x: w / 2, y: h / 2 },
    };
  }
  const centre = () => mesh?.centre || { x: st.img.width / 2, y: st.img.height / 2 };
  function calm() {
    if (!mesh) return;
    grabs.clear(); st.auto = false;
    mesh.d.fill(0); mesh.v.fill(0);
    updateUi();
  }
  // How squishy the picture is under a point (0 = still), from the nearest mesh point.
  function squishAt(p) {
    if (!mesh) return 0;
    const k = Math.round((p.x / st.img.width) * mesh.cols), j = Math.round((p.y / st.img.height) * mesh.rows);
    if (k < 0 || j < 0 || k > mesh.cols || j > mesh.rows) return 0;
    return mesh.wt[j * (mesh.cols + 1) + k];
  }
  const grabs = new Map();
  function sigma() { return Math.min(st.img.width, st.img.height) * (st.grab / 100); }
  function influence(i, g) {
    const dx = mesh.rest[i * 2] - g.x, dy = mesh.rest[i * 2 + 1] - g.y, s = sigma();
    return mesh.wt[i] * Math.exp(-(dx * dx + dy * dy) / (2 * s * s));
  }
  function poke(g, power = 1) {
    for (let i = 0; i < mesh.n; i++) {
      const f = influence(i, g);
      if (f < 0.01) continue;
      const dx = mesh.rest[i * 2] - g.x, dy = mesh.rest[i * 2 + 1] - g.y, d = Math.hypot(dx, dy) || 1;
      // Push outward from the tap like a finger pressing in, plus a little squash downward.
      const near = Math.min(1, d / (sigma() * 0.6));
      mesh.v[i * 2] += (dx / d) * 420 * near * f * power;
      mesh.v[i * 2 + 1] += ((dy / d) * 420 * near + 160) * f * power;
    }
  }
  function step(dt) {
    const feel = FEELS[st.feel] || FEELS.jelly;
    const k = feel.k, c = feel.c, damp = (1.5 + (1 - st.wobble / 100) * 20) * feel.damp;
    const maxPull = Math.min(st.img.width, st.img.height) * (0.2 + st.stretch / 100);
    const tg = mesh.tg;
    tg.fill(0);
    for (const g of grabs.values()) {
      let dx = (g.p.x - g.g.x) * (0.5 + st.stretch / 100), dy = (g.p.y - g.g.y) * (0.5 + st.stretch / 100);
      const len = Math.hypot(dx, dy);
      if (len > maxPull) { dx *= maxPull / len; dy *= maxPull / len; }
      for (let i = 0; i < mesh.n; i++) {
        const f = g.inf[i];
        if (f < 0.002) continue;
        tg[i * 2] += dx * f; tg[i * 2 + 1] += dy * f;
      }
    }
    const { d, v, wt, cols, rows } = mesh, W1 = cols + 1;
    // Velocities first (from the current shape), then move every point, so the ripple stays even.
    for (let j = 0, i = 0; j <= rows; j++) for (let q = 0; q <= cols; q++, i++) {
      if (wt[i] < 0.002) { v[i * 2] = v[i * 2 + 1] = 0; continue; }
      // Neighbours: points off the picture count as still, like the jelly's dish.
      const l = q > 0 ? i - 1 : -1, r = q < cols ? i + 1 : -1, u = j > 0 ? i - W1 : -1, b = j < rows ? i + W1 : -1;
      for (let a = 0; a < 2; a++) {
        const ix = i * 2 + a;
        const nb = ((l >= 0 ? d[l * 2 + a] : 0) + (r >= 0 ? d[r * 2 + a] : 0) + (u >= 0 ? d[u * 2 + a] : 0) + (b >= 0 ? d[b * 2 + a] : 0)) / 4;
        const acc = k * (tg[ix] - d[ix]) + c * wt[i] * (nb - d[ix]) - damp * v[ix];
        v[ix] += acc * dt;
      }
    }
    for (let i = 0; i < mesh.n; i++) {
      if (wt[i] < 0.002) { d[i * 2] = d[i * 2 + 1] = 0; continue; }
      d[i * 2] += v[i * 2] * dt; d[i * 2 + 1] += v[i * 2 + 1] * dt;
    }
  }

  // ---------------------------------------------------------------- drawing the jelly (WebGL, with a 2D fallback)
  let gl = null, glProg = null, glBufs = null, glTex = null, glFailed = false;
  function initGl() {
    if (gl || glFailed) return !!gl;
    gl = ui.gl.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true });
    if (!gl) { glFailed = true; return false; }
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    glProg = gl.createProgram();
    gl.attachShader(glProg, sh(gl.VERTEX_SHADER, 'attribute vec2 p;attribute vec2 t;uniform vec2 s;varying vec2 v;void main(){vec2 c=p/s*2.0-1.0;gl_Position=vec4(c.x,-c.y,0.0,1.0);v=t;}'));
    gl.attachShader(glProg, sh(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D x;varying vec2 v;void main(){gl_FragColor=texture2D(x,v);}'));
    gl.linkProgram(glProg);
    if (!gl.getProgramParameter(glProg, gl.LINK_STATUS)) { gl = null; glFailed = true; return false; }
    glBufs = { pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer() };
    glTex = gl.createTexture();
    return true;
  }
  function uploadGl() {
    if (!initGl()) return;
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, st.img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindBuffer(gl.ARRAY_BUFFER, glBufs.uv);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.uv, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glBufs.idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
  }
  function drawJelly() {
    const { pos, rest, d, n } = mesh;
    for (let i = 0; i < n * 2; i++) pos[i] = rest[i] + d[i] + margin;
    const fw = st.img.width + margin * 2, fh = st.img.height + margin * 2;
    if (gl) {
      gl.viewport(0, 0, ui.gl.width, ui.gl.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(glProg);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(gl.getUniformLocation(glProg, 's'), fw, fh);
      const pl = gl.getAttribLocation(glProg, 'p'), tl = gl.getAttribLocation(glProg, 't');
      gl.bindBuffer(gl.ARRAY_BUFFER, glBufs.pos);
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(pl);
      gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, glBufs.uv);
      gl.enableVertexAttribArray(tl);
      gl.vertexAttribPointer(tl, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glBufs.idx);
      gl.bindTexture(gl.TEXTURE_2D, glTex);
      gl.drawElements(gl.TRIANGLES, mesh.idx.length, gl.UNSIGNED_SHORT, 0);
      return;
    }
    // 2D fallback: draw each triangle with an affine transform.
    const x = ui.gl.getContext('2d');
    const s = ui.gl.width / fw;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, ui.gl.width, ui.gl.height);
    const iw = st.img.width, ih = st.img.height, idx = mesh.idx, uv = mesh.uv;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      const x0 = pos[a * 2] * s, y0 = pos[a * 2 + 1] * s, x1 = pos[b * 2] * s, y1 = pos[b * 2 + 1] * s, x2 = pos[c * 2] * s, y2 = pos[c * 2 + 1] * s;
      const u0 = uv[a * 2] * iw, v0 = uv[a * 2 + 1] * ih, u1 = uv[b * 2] * iw, v1 = uv[b * 2 + 1] * ih, u2 = uv[c * 2] * iw, v2 = uv[c * 2 + 1] * ih;
      const den = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
      if (!den) continue;
      const m11 = (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) / den, m12 = (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) / den;
      const m21 = (x0 * (u2 - u1) + x1 * (u0 - u2) + x2 * (u1 - u0)) / den, m22 = (y0 * (u2 - u1) + y1 * (u0 - u2) + y2 * (u1 - u0)) / den;
      const dx = (x0 * (u1 * v2 - u2 * v1) + x1 * (u2 * v0 - u0 * v2) + x2 * (u0 * v1 - u1 * v0)) / den;
      const dy = (y0 * (u1 * v2 - u2 * v1) + y1 * (u2 * v0 - u0 * v2) + y2 * (u0 * v1 - u1 * v0)) / den;
      x.save();
      x.beginPath();
      const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3, grow = 0.6;
      const g = (px, py) => [px + Math.sign(px - cx) * grow, py + Math.sign(py - cy) * grow];
      x.moveTo(...g(x0, y0)); x.lineTo(...g(x1, y1)); x.lineTo(...g(x2, y2));
      x.closePath();
      x.clip();
      x.setTransform(m11, m12, m21, m22, dx, dy);
      x.drawImage(st.img, 0, 0);
      x.restore();
    }
  }

  // ---------------------------------------------------------------- play loop
  let last = 0, autoTimer = 0, recording = null;
  function loop(t) {
    raf = 0;
    if (!active || st.mode !== 'play' || !mesh) return;
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 1 / 60);
    last = t;
    if (st.auto && t - autoTimer > 520) {
      autoTimer = t;
      const pick = [];
      for (let i = 0; i < mesh.n; i++) if (mesh.wt[i] > 0.4) pick.push(i);
      if (pick.length) { const i = pick[(Math.random() * pick.length) | 0]; poke({ x: mesh.rest[i * 2], y: mesh.rest[i * 2 + 1] }, 0.7 + Math.random() * 0.6); }
    }
    const sub = 4;
    for (let s = 0; s < sub; s++) step(dt / sub);
    drawJelly();
    if (recording) captureFrame(t);
    raf = requestAnimationFrame(loop);
  }
  function startLoop() { if (!raf) { last = 0; raf = requestAnimationFrame(loop); } }

  function setMode(m) {
    if (m === 'play' && !st.img) return;
    st.mode = m;
    if (m === 'play') {
      buildMesh();
      if (mesh.empty) {
        st.mode = 'paint';
        updateUi();
        return W.toast('Paint the squishy parts first (step 2), or press "Make it all squishy".');
      }
      layout();
      ui.gl.hidden = false;
      if (!initGl()) ui.gl.getContext('2d');
      uploadGl();
      poke(centre(), 0.6);
      startLoop();
    } else {
      cancelGif();
      grabs.clear();
      st.auto = false;
      ui.gl.style.cursor = '';
      renderPaint();
    }
    updateUi();
  }

  // ---------------------------------------------------------------- pointer input
  function wirePointer() {
    let painting = null;
    ui.wrap.addEventListener('pointerdown', (e) => {
      if (!st.img || e.button > 0) return;
      e.preventDefault();
      try { ui.wrap.setPointerCapture(e.pointerId); } catch {}
      const p = toImg(e);
      if (st.mode === 'paint') {
        pushUndo();
        painting = { last: p };
        dab(p);
        renderPaint();
        return;
      }
      ui.gl.style.cursor = 'grabbing';
      const g = { g: p, p, t: performance.now(), inf: new Float32Array(mesh.n) };
      for (let i = 0; i < mesh.n; i++) g.inf[i] = influence(i, p);
      grabs.set(e.pointerId, g);
    });
    ui.wrap.addEventListener('pointermove', (e) => {
      if (!st.img) return;
      const p = toImg(e);
      if (st.mode === 'paint') {
        cursor = p;
        if (painting) {
          const a = painting.last, dist = Math.hypot(p.x - a.x, p.y - a.y), stepLen = Math.max(2, st.size * 0.18);
          for (let s = stepLen; s <= dist; s += stepLen) dab({ x: a.x + ((p.x - a.x) * s) / dist, y: a.y + ((p.y - a.y) * s) / dist });
          if (dist >= stepLen) painting.last = p;
        }
        renderPaint();
        return;
      }
      const g = grabs.get(e.pointerId);
      if (g) g.p = p;
      else if (e.pointerType === 'mouse') ui.gl.style.cursor = squishAt(p) > 0.05 ? 'grab' : 'default';
    });
    const end = (e) => {
      if (st.mode === 'paint') { painting = null; return; }
      const g = grabs.get(e.pointerId);
      if (!g) return;
      grabs.delete(e.pointerId);
      if (!grabs.size) ui.gl.style.cursor = squishAt(g.p) > 0.05 ? 'grab' : 'default';
      if (Math.hypot(g.p.x - g.g.x, g.p.y - g.g.y) < 4 && performance.now() - g.t < 300) poke(g.g);
    };
    ui.wrap.addEventListener('pointerup', end);
    ui.wrap.addEventListener('pointercancel', end);
    ui.wrap.addEventListener('pointerleave', () => { cursor = null; if (st.mode === 'paint') renderPaint(); });
  }

  // ---------------------------------------------------------------- saving
  function frameCanvas(maxSide) {
    const w = st.img.width, h = st.img.height, s = Math.min(1, maxSide / Math.max(w, h));
    const c = W.newCanvas(Math.round(w * s), Math.round(h * s)), x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    const k = ui.gl.width / (w + margin * 2);
    x.imageSmoothingQuality = 'high';
    x.drawImage(ui.gl, margin * k, margin * k, w * k, h * k, 0, 0, c.width, c.height);
    return c;
  }
  function savePng() {
    if (!st.img) return;
    let c;
    if (st.mode === 'play') {
      const w = st.img.width, h = st.img.height, k = ui.gl.width / (w + margin * 2);
      c = W.newCanvas(Math.round(w * k), Math.round(h * k));
      c.getContext('2d').drawImage(ui.gl, margin * k, margin * k, w * k, h * k, 0, 0, c.width, c.height);
    } else c = st.img;
    c.toBlob((b) => b && W.download(b, 'jelly.png'), 'image/png');
  }
  function captureFrame(t) {
    const r = recording;
    if (t - r.lastT < 66) return;
    r.lastT = t;
    const c = frameCanvas(360);
    r.frames.push(c.getContext('2d').getImageData(0, 0, c.width, c.height));
    const left = Math.max(0, Math.ceil((r.until - t) / 1000));
    ui.rec.textContent = `● Recording ${left}s, squish it now!`;
    if (t >= r.until) finishGif();
  }
  function recordGif() {
    if (!st.img || recording) return;
    if (st.mode !== 'play') setMode('play');
    if (st.mode !== 'play') return;
    const now = performance.now();
    recording = { frames: [], lastT: 0, until: now + 3000 };
    ui.rec.hidden = false;
    ui.gifBtn.disabled = true;
    // If nobody touches it, give it a wobble so the GIF isn't still.
    setTimeout(() => { if (recording && !grabs.size) poke(centre(), 1.2); }, 400);
  }
  function cancelGif() {
    if (!recording) return;
    recording = null;
    if (built) { ui.rec.hidden = true; ui.gifBtn.disabled = !st.img; }
  }
  function finishGif() {
    const r = recording;
    recording = null;
    ui.rec.textContent = 'Making your GIF…';
    setTimeout(() => {
      try {
        const blob = W.encodeGIF(r.frames, 66);
        W.download(blob, 'jelly.gif');
        W.toast('GIF saved to your downloads.');
      } catch (e) { console.error(e); W.toast("Couldn't make the GIF."); }
      ui.rec.hidden = true;
      ui.gifBtn.disabled = false;
    }, 30);
  }

  // ---------------------------------------------------------------- entry
  J.show = (p) => {
    pane = p;
    active = true;
    if (!built) build();
    layout();
    if (st.mode === 'play') startLoop();
  };
  J.hide = () => {
    active = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    grabs.clear();
    cancelGif();
  };
  J._state = st;
  J._sample = () => { const s = sample(); setPicture(s.img, s.mask); };
  J._setMode = setMode;
  J._mesh = () => mesh;
})();
