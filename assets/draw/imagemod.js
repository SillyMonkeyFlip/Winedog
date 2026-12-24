// WineDog Draw: Image Modifier. An easy photo editor: adjust the light and colour, add a filter,
// crop and straighten, liquify (push, grow, shrink and twirl parts of a face), draw, blur or
// pixelate bits, and add text or stickers. Everything runs in the browser. Nothing is uploaded.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const M = (W.ImageMod = {});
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
  const NC = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  };
  const toast = (m) => (W.toast ? W.toast(m) : console.log(m));
  const MAX_SIDE = 1600; // keeps liquify and the sliders smooth on phones
  const UNDO_MAX = 20;

  // ---------------------------------------------------------------- state
  const ADJ = [
    // key, label, min, max
    ['bri', 'Brightness', -100, 100], ['con', 'Contrast', -100, 100], ['sat', 'Saturation', -100, 100],
    ['warm', 'Warmth', -100, 100], ['tint', 'Tint', -100, 100], ['hi', 'Highlights', -100, 100],
    ['sh', 'Shadows', -100, 100], ['hue', 'Hue', -180, 180], ['fade', 'Fade', 0, 100],
    ['vig', 'Vignette', 0, 100], ['sharp', 'Sharpen', 0, 100], ['blur', 'Blur', 0, 100], ['grain', 'Grain', 0, 100],
  ];
  const FILTERS = [
    ['none', 'Original', {}],
    ['vivid', 'Vivid', { sat: 35, con: 15 }],
    ['pop', 'Pop', { sat: 60, con: 25, bri: 4 }],
    ['warm', 'Golden', { warm: 40, sat: 10, hi: 10 }],
    ['cool', 'Chill', { warm: -40, tint: -8 }],
    ['sunset', 'Sunset', { warm: 50, tint: 20, sat: 15, vig: 25 }],
    ['mint', 'Mint', { warm: -18, tint: -28, fade: 15 }],
    ['fade', 'Faded', { fade: 60, sat: -25, con: -10 }],
    ['vintage', 'Vintage', { sepia: 40, fade: 45, con: -10, vig: 40, warm: 15 }],
    ['drama', 'Drama', { con: 45, sat: -15, vig: 45, sh: -15 }],
    ['dreamy', 'Dreamy', { bri: 8, fade: 30, blur: 12, sat: 10, hi: 20 }],
    ['bw', 'B&W', { gray: 100, con: 15 }],
    ['noir', 'Noir', { gray: 100, con: 55, bri: -6, vig: 55, grain: 25 }],
    ['sepia', 'Sepia', { sepia: 90, con: 5 }],
  ];
  const TOOLS = [
    ['adjust', 'Adjust', '<circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'],
    ['filter', 'Filters', '<circle cx="9" cy="9" r="5"/><circle cx="15" cy="9" r="5"/><circle cx="12" cy="15" r="5"/>'],
    ['crop', 'Crop', '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>'],
    ['liquify', 'Liquify', '<path d="M4 12c2.5-5 5.5-5 8 0s5.5 5 8 0"/><path d="M4 18c2.5-5 5.5-5 8 0s5.5 5 8 0" opacity=".5"/><path d="M4 6c2.5-5 5.5-5 8 0s5.5 5 8 0" opacity=".5"/>'],
    ['draw', 'Draw', '<path d="M19.5 3.2a1.9 1.9 0 0 1 2.7 2.7L13 15l-2.7-2.7z"/><path d="M9.5 13.5c-2.3-.2-4.2 1.2-4.5 3.6-.2 1.6-1 2.6-2.2 3.2 3.4 1.2 8.6.5 9.2-3.8z"/>'],
    ['text', 'Text', '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'],
  ];
  const LIQ = [
    ['push', 'Push', 'Drag to push parts of the picture around.'],
    ['bloat', 'Grow', 'Hold to make things bigger, like eyes.'],
    ['pinch', 'Shrink', 'Hold to make things smaller, like a nose.'],
    ['twirl', 'Twirl', 'Hold to swirl things around.'],
    ['restore', 'Undo brush', 'Paint over a spot to put it back how it was.'],
  ];
  const DRAWM = [['pen', 'Pen'], ['marker', 'Marker'], ['blur', 'Blur'], ['pixel', 'Pixelate']];
  const FONTS = [
    ['sans', 'Clean', '700 {s}px system-ui, "Segoe UI", Roboto, Arial, sans-serif'],
    ['meme', 'Meme', '900 {s}px Impact, Haettenschweiler, "Arial Narrow Bold", "Arial Black", sans-serif'],
    ['serif', 'Fancy', 'italic 700 {s}px Georgia, "Times New Roman", serif'],
    ['hand', 'Handwritten', '700 {s}px "Comic Sans MS", "Chalkboard SE", "Comic Neue", cursive'],
    ['mono', 'Typewriter', '700 {s}px "Courier New", ui-monospace, monospace'],
  ];
  const STICKERS = ['😂', '😎', '❤️', '🔥', '✨', '👑', '🐶', '🍷', '💀', '👀', '🥺', '💯'];
  const SWATCHES = ['#ffffff', '#111111', '#e5484d', '#f76b15', '#ffc53d', '#46a758', '#0090ff', '#8e4ec6', '#e93d82'];

  const zeroAdj = () => Object.fromEntries(ADJ.map(([k]) => [k, 0]));
  const st = {
    name: 'photo', orig: null, base: null, tool: 'adjust',
    adj: zeroAdj(), filter: 'none', filterAmt: 100,
    crop: null, angle: 0, aspect: 'free',
    liqMode: 'push', liqSize: 140, liqStrength: 50,
    drawMode: 'pen', drawColor: '#e5484d', drawSize: 18,
    text: null, textFont: 'meme', textColor: '#ffffff', textSize: 12, textOutline: true, textBox: false,
  };
  try {
    const o = JSON.parse(localStorage.getItem('wd_imagemod_opts')) || {};
    for (const k of ['liqMode', 'liqSize', 'liqStrength', 'drawMode', 'drawColor', 'drawSize', 'textFont', 'textColor', 'textSize', 'textOutline', 'textBox']) if (k in o) st[k] = o[k];
  } catch {}
  const saveOpts = () => {
    const o = {};
    for (const k of ['liqMode', 'liqSize', 'liqStrength', 'drawMode', 'drawColor', 'drawSize', 'textFont', 'textColor', 'textSize', 'textOutline', 'textBox']) o[k] = st[k];
    try { localStorage.setItem('wd_imagemod_opts', JSON.stringify(o)); } catch {}
  };
  let undo = [], redo = [];
  let built = false, pane = null, active = false, ui = {};
  let comparing = false;

  // ---------------------------------------------------------------- the built-in sample (an original cartoon face)
  function sample() {
    const w = 900, h = 1000;
    const c = NC(w, h), x = c.getContext('2d');
    const bg = x.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#9ad0ff'); bg.addColorStop(1, '#f4b8e4');
    x.fillStyle = bg; x.fillRect(0, 0, w, h);
    // shoulders
    x.fillStyle = '#7b2d4b';
    x.beginPath(); x.moveTo(140, h); x.bezierCurveTo(160, 800, 300, 760, 450, 760); x.bezierCurveTo(600, 760, 740, 800, 760, h); x.fill();
    // neck
    x.fillStyle = '#e9b48f'; x.fillRect(395, 640, 110, 150);
    // hair back
    x.fillStyle = '#3a2418';
    x.beginPath(); x.ellipse(450, 420, 250, 290, 0, 0, Math.PI * 2); x.fill();
    // face
    const fg = x.createRadialGradient(420, 400, 40, 450, 470, 260);
    fg.addColorStop(0, '#ffd9bd'); fg.addColorStop(1, '#eeb38e');
    x.fillStyle = fg;
    x.beginPath(); x.ellipse(450, 470, 200, 245, 0, 0, Math.PI * 2); x.fill();
    // ears
    x.beginPath(); x.ellipse(252, 480, 30, 50, 0, 0, Math.PI * 2); x.ellipse(648, 480, 30, 50, 0, 0, Math.PI * 2); x.fill();
    // fringe
    x.fillStyle = '#3a2418';
    x.beginPath(); x.moveTo(240, 400); x.bezierCurveTo(260, 200, 640, 180, 665, 400); x.bezierCurveTo(600, 300, 480, 280, 430, 330); x.bezierCurveTo(380, 280, 300, 310, 240, 400); x.fill();
    // brows
    x.strokeStyle = '#3a2418'; x.lineWidth = 12; x.lineCap = 'round';
    x.beginPath(); x.moveTo(330, 395); x.quadraticCurveTo(370, 375, 410, 392); x.stroke();
    x.beginPath(); x.moveTo(490, 392); x.quadraticCurveTo(530, 375, 570, 395); x.stroke();
    // eyes
    for (const ex of [370, 530]) {
      x.fillStyle = '#fff'; x.beginPath(); x.ellipse(ex, 450, 38, 26, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#3d6b3a'; x.beginPath(); x.arc(ex, 452, 19, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#111'; x.beginPath(); x.arc(ex, 452, 9, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(ex - 6, 445, 5, 0, Math.PI * 2); x.fill();
    }
    // nose
    x.strokeStyle = '#c98466'; x.lineWidth = 7;
    x.beginPath(); x.moveTo(452, 470); x.quadraticCurveTo(440, 540, 425, 548); x.quadraticCurveTo(450, 562, 475, 548); x.stroke();
    // cheeks
    for (const cx of [330, 570]) {
      const g = x.createRadialGradient(cx, 545, 4, cx, 545, 55);
      g.addColorStop(0, 'rgba(255,110,130,.45)'); g.addColorStop(1, 'rgba(255,110,130,0)');
      x.fillStyle = g; x.beginPath(); x.arc(cx, 545, 56, 0, Math.PI * 2); x.fill();
    }
    // smile
    x.fillStyle = '#a3324b';
    x.beginPath(); x.moveTo(380, 600); x.quadraticCurveTo(450, 680, 520, 600); x.quadraticCurveTo(450, 625, 380, 600); x.fill();
    return c;
  }

  // ---------------------------------------------------------------- loading pictures
  function setPicture(src, name) {
    const iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    if (!iw || !ih) return toast("Couldn't open that picture.");
    const s = Math.min(1, MAX_SIDE / Math.max(iw, ih));
    const c = NC(iw * s, ih * s), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    st.name = W.baseName ? W.baseName(name || 'photo') : 'photo';
    lq = null;
    st.orig = c;
    st.base = c;
    thumbsDirty = true;
    undo = []; redo = [];
    resetPending();
    enterTool(st.tool);
    updateUi();
    layout();
    if (s < 1) toast(`Made smaller to ${c.width}×${c.height} so editing stays smooth.`);
  }
  async function fromFile(f) {
    if (!f) return;
    try {
      const img = W.loadImageFile ? await W.loadImageFile(f) : await new Promise((res, rej) => {
        const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f);
      });
      setPicture(img, f.name);
    } catch { toast("Couldn't open that picture."); }
  }
  async function fromDrawing() {
    if (!W.doc?.layers?.length) await W.loadAutosave?.();
    if (!W.doc?.layers?.length) return toast('Draw something on the Drawing tab first.');
    W.finishTool?.();
    setPicture(W.flatten(), W.doc.name || 'drawing');
  }

  // ---------------------------------------------------------------- undo
  // The base picture is never changed in place: every edit makes a new canvas,
  // so the undo list can just keep the old ones.
  function setBase(c) {
    undo.push({ c: st.base });
    if (undo.length > UNDO_MAX) undo.shift();
    redo = [];
    st.base = c;
    thumbsDirty = true;
  }
  function doUndo() {
    if (!st.base) return;
    if (discardPending()) { render(); updateUi(); return; }
    const top = undo[undo.length - 1];
    if (!top) return;
    if (top.liq) { if (liqUndo(top)) { undo.pop(); redo.push(top); } updateUi(); return; }
    endLiquify(false);
    undo.pop();
    redo.push({ c: st.base });
    st.base = top.c;
    thumbsDirty = true;
    resetPending();
    enterTool(st.tool);
    layout();
    updateUi();
  }
  function doRedo() {
    const top = redo[redo.length - 1];
    if (!top || !st.base) return;
    if (top.liq) { if (liqRedo(top)) { redo.pop(); undo.push(top); } updateUi(); return; }
    endLiquify(false);
    redo.pop();
    undo.push({ c: st.base });
    st.base = top.c;
    thumbsDirty = true;
    resetPending();
    enterTool(st.tool);
    layout();
    updateUi();
  }
  function resetAll() {
    if (!st.orig) return;
    endLiquify(false);
    resetPending();
    if (st.base !== st.orig) setBase(st.orig);
    enterTool(st.tool);
    layout();
    updateUi();
    toast('Back to the original. Undo brings your edits back.');
  }

  // ---------------------------------------------------------------- pending (not yet applied) edits
  const lookActive = () => st.filter !== 'none' || ADJ.some(([k]) => st.adj[k]);
  const cropActive = () => st.crop && st.base && (st.angle || st.crop.x > 0.5 || st.crop.y > 0.5 ||
    Math.abs(st.crop.w - st.base.width) > 0.5 || Math.abs(st.crop.h - st.base.height) > 0.5);
  function resetPending() {
    st.adj = zeroAdj(); st.filter = 'none'; st.filterAmt = 100;
    st.angle = 0; st.aspect = 'free';
    st.crop = st.base ? { x: 0, y: 0, w: st.base.width, h: st.base.height } : null;
    st.text = null;
    syncControls();
  }
  // Undo first throws away edits that haven't been applied yet.
  function discardPending() {
    if ((st.tool === 'adjust' || st.tool === 'filter') && lookActive()) { st.adj = zeroAdj(); st.filter = 'none'; st.filterAmt = 100; syncControls(); return true; }
    if (st.tool === 'crop' && cropActive()) { st.angle = 0; st.aspect = 'free'; st.crop = { x: 0, y: 0, w: st.base.width, h: st.base.height }; syncControls(); return true; }
    if (st.tool === 'text' && st.text) { st.text = null; syncControls(); return true; }
    return false;
  }
  function commitPending() {
    if (!st.base) return;
    if (lookActive()) {
      setBase(applyLook(st.base, lookParams(), false));
      st.adj = zeroAdj(); st.filter = 'none'; st.filterAmt = 100;
    }
    if (cropActive()) {
      const r = rotatedCover(st.base, st.angle);
      const cr = st.crop;
      const c = NC(cr.w, cr.h);
      c.getContext('2d').drawImage(r, -Math.round(cr.x), -Math.round(cr.y));
      setBase(c);
    }
    st.angle = 0; st.aspect = 'free';
    st.crop = { x: 0, y: 0, w: st.base.width, h: st.base.height };
    if (st.text) {
      const c = NC(st.base.width, st.base.height), x = c.getContext('2d');
      x.drawImage(st.base, 0, 0);
      drawText(x, st.text);
      st.text = null;
      setBase(c);
    }
    endLiquify(true);
    syncControls();
  }

  // ---------------------------------------------------------------- adjust + filters
  function lookParams() {
    const f = (FILTERS.find((x) => x[0] === st.filter) || FILTERS[0])[2];
    const a = st.filterAmt / 100;
    const p = {};
    for (const [k] of ADJ) p[k] = (st.adj[k] || 0) + (f[k] || 0) * a;
    p.gray = (f.gray || 0) * a;
    p.sepia = (f.sepia || 0) * a;
    return p;
  }
  // Blurs by shrinking and growing again in steps: fast everywhere, including Safari.
  function softBlur(src, amount) {
    const w = src.width, h = src.height;
    const k = 1 + amount;
    let cur = src, cw = w, ch = h;
    const steps = [];
    while (cw / 2 > w / k && ch / 2 > 2) { cw /= 2; ch /= 2; steps.push([cw, ch]); }
    const tw = Math.max(2, w / k), th = Math.max(2, h / k);
    steps.push([tw, th]);
    for (const [sw, sh] of steps) {
      const c = NC(sw, sh), x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(cur, 0, 0, c.width, c.height);
      cur = c;
    }
    const out = NC(w, h), ox = out.getContext('2d');
    ox.imageSmoothingQuality = 'high';
    ox.drawImage(cur, 0, 0, w, h);
    return out;
  }
  function hueMatrix(deg) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [
      0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
    ];
  }
  // Returns a new canvas with the look applied. Never changes src.
  function applyLook(src, p, small) {
    const w = src.width, h = src.height;
    let base = src;
    if (p.blur > 0) base = softBlur(src, (p.blur / 100) * (small ? 4 : 14));
    const out = NC(w, h), ox = out.getContext('2d', { willReadFrequently: true });
    ox.drawImage(base, 0, 0);
    const img = ox.getImageData(0, 0, w, h), d = img.data;
    let bl = null;
    const sharp = (p.sharp || 0) / 100 * 1.6;
    if (sharp > 0) bl = softBlur(base, small ? 0.6 : 1.4).getContext('2d').getImageData(0, 0, w, h).data;
    const bri = p.bri / 100 * 60, cf = p.con >= 0 ? 1 + p.con / 100 * 1.1 : 1 + p.con / 100 * 0.85;
    const sf = 1 + p.sat / 100, warm = p.warm / 100 * 28, tint = p.tint / 100 * 24;
    const fade = p.fade / 100, hi = p.hi / 100 * 70, sh = p.sh / 100 * 70;
    const gray = p.gray / 100, sepia = p.sepia / 100, grain = p.grain / 100 * 46, vig = p.vig / 100 * 0.85;
    const hm = p.hue ? hueMatrix(p.hue) : null;
    const cx = w / 2, cy = h / 2, inv = 1 / Math.hypot(cx, cy);
    let i = 0;
    for (let y = 0; y < h; y++) {
      const dy2 = (y - cy) * (y - cy);
      for (let x = 0; x < w; x++, i += 4) {
        let r = d[i], g = d[i + 1], b = d[i + 2];
        if (bl) { r += (r - bl[i]) * sharp; g += (g - bl[i + 1]) * sharp; b += (b - bl[i + 2]) * sharp; }
        if (hm) { const R = r, G = g, B = b; r = R * hm[0] + G * hm[1] + B * hm[2]; g = R * hm[3] + G * hm[4] + B * hm[5]; b = R * hm[6] + G * hm[7] + B * hm[8]; }
        if (gray) { const l = 0.299 * r + 0.587 * g + 0.114 * b; r += (l - r) * gray; g += (l - g) * gray; b += (l - b) * gray; }
        if (sepia) {
          const sr = 0.393 * r + 0.769 * g + 0.189 * b, sg = 0.349 * r + 0.686 * g + 0.168 * b, sb = 0.272 * r + 0.534 * g + 0.131 * b;
          r += (sr - r) * sepia; g += (sg - g) * sepia; b += (sb - b) * sepia;
        }
        if (hi || sh) {
          const l = clamp((0.299 * r + 0.587 * g + 0.114 * b) / 255, 0, 1);
          const k = hi * l * l + sh * (1 - l) * (1 - l);
          r += k; g += k; b += k;
        }
        r += bri; g += bri; b += bri;
        if (cf !== 1) { r = (r - 128) * cf + 128; g = (g - 128) * cf + 128; b = (b - 128) * cf + 128; }
        if (sf !== 1) { const l = 0.299 * r + 0.587 * g + 0.114 * b; r = l + (r - l) * sf; g = l + (g - l) * sf; b = l + (b - l) * sf; }
        if (warm) { r += warm; b -= warm; }
        if (tint) { g -= tint; r += tint * 0.35; b += tint * 0.35; }
        if (fade) { r = r * (1 - fade * 0.28) + fade * 42; g = g * (1 - fade * 0.28) + fade * 40; b = b * (1 - fade * 0.28) + fade * 44; }
        if (vig) {
          r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
          const t = clamp((Math.sqrt((x - cx) * (x - cx) + dy2) * inv - 0.4) / 0.6, 0, 1);
          const v = 1 - vig * t * t * (3 - 2 * t);
          r *= v; g *= v; b *= v;
        }
        if (grain) { const n = (Math.random() - 0.5) * grain; r += n; g += n; b += n; }
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
    }
    ox.putImageData(img, 0, 0);
    return out;
  }
  let thumbsDirty = true;
  function buildThumbs() {
    if (!st.base || !ui.filters) return;
    thumbsDirty = false;
    const s = 84 / Math.max(st.base.width, st.base.height);
    const t = NC(st.base.width * s, st.base.height * s);
    const tx = t.getContext('2d');
    tx.imageSmoothingQuality = 'high';
    tx.drawImage(st.base, 0, 0, t.width, t.height);
    for (const [id, , f] of FILTERS) {
      const p = {};
      for (const [k] of ADJ) p[k] = f[k] || 0;
      p.gray = f.gray || 0; p.sepia = f.sepia || 0;
      const c = applyLook(t, p, true);
      const view = ui.filters.querySelector(`[data-f="${id}"] canvas`);
      if (!view) continue;
      view.width = c.width; view.height = c.height;
      view.getContext('2d').drawImage(c, 0, 0);
    }
  }

  // ---------------------------------------------------------------- crop + straighten
  // The picture turned by `deg`, zoomed in just enough that no empty corners show.
  function rotatedCover(src, deg) {
    if (!deg) return src;
    const w = src.width, h = src.height, a = Math.abs((deg * Math.PI) / 180);
    const s = Math.max((w * Math.cos(a) + h * Math.sin(a)) / w, (w * Math.sin(a) + h * Math.cos(a)) / h);
    const c = NC(w, h), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.translate(w / 2, h / 2);
    x.rotate((deg * Math.PI) / 180);
    x.scale(s, s);
    x.drawImage(src, -w / 2, -h / 2);
    return c;
  }
  function aspectValue(a) {
    if (a === 'free') return 0;
    if (a === 'orig') return st.orig.width / st.orig.height;
    const [p, q] = a.split(':').map(Number);
    return p / q;
  }
  function setAspect(a) {
    st.aspect = a;
    const r = aspectValue(a);
    const w = st.base.width, h = st.base.height;
    if (!r) st.crop = { x: 0, y: 0, w, h };
    else {
      let cw = w, ch = w / r;
      if (ch > h) { ch = h; cw = h * r; }
      st.crop = { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
    }
    render();
  }
  function transformBase(kind) {
    commitPending();
    const b = st.base, turn = kind === 'left' || kind === 'right';
    const c = NC(turn ? b.height : b.width, turn ? b.width : b.height), x = c.getContext('2d');
    if (kind === 'left') { x.translate(0, c.height); x.rotate(-Math.PI / 2); }
    else if (kind === 'right') { x.translate(c.width, 0); x.rotate(Math.PI / 2); }
    else if (kind === 'flipx') { x.translate(c.width, 0); x.scale(-1, 1); }
    else if (kind === 'flipy') { x.translate(0, c.height); x.scale(1, -1); }
    x.drawImage(b, 0, 0);
    setBase(c);
    st.crop = { x: 0, y: 0, w: c.width, h: c.height };
    layout();
    updateUi();
  }

  // ---------------------------------------------------------------- liquify
  // A displacement map: each output pixel shows the source pixel at (x + dx, y + dy).
  // Keeping the map (instead of warping the picture again and again) keeps it sharp.
  let lq = null;
  function startLiquify() {
    if (lq || !st.base) return;
    const w = st.base.width, h = st.base.height, n = w * h;
    const c = NC(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(st.base, 0, 0);
    const src = x.getImageData(0, 0, w, h);
    lq = {
      w, h, startBase: st.base, src, out: new ImageData(new Uint8ClampedArray(src.data), w, h),
      dx: new Float32Array(n), dy: new Float32Array(n), tx: new Float32Array(n), ty: new Float32Array(n),
      px: new Float32Array(n), py: new Float32Array(n), dirty: false, box: null,
    };
  }
  // Leaving liquify: turn the warped picture into the new base (one undo step).
  function endLiquify(keep) {
    if (!lq) return;
    const L = lq;
    lq = null;
    undo = undo.filter((u) => !u.liq);
    redo = redo.filter((u) => !u.liq);
    if (keep && L.dirty) {
      const c = NC(L.w, L.h);
      c.getContext('2d').putImageData(L.out, 0, 0);
      st.base = L.startBase;
      setBase(c);
    }
  }
  function sampleField(a, w, h, x, y) {
    x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
    const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const i00 = y0 * w + x0, i10 = y0 * w + x1, i01 = y1 * w + x0, i11 = y1 * w + x1;
    return (a[i00] * (1 - fx) + a[i10] * fx) * (1 - fy) + (a[i01] * (1 - fx) + a[i11] * fx) * fy;
  }
  function renderLiqBox(x0, y0, x1, y1) {
    const { w, h, dx, dy, src, out } = lq, s = src.data, o = out.data;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        const sx = clamp(x + dx[i], 0, w - 1.001), sy = clamp(y + dy[i], 0, h - 1.001);
        const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy;
        const a = (iy * w + ix) * 4, b = a + 4, c = a + w * 4, e = c + 4, j = i * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        o[j] = s[a] * w00 + s[b] * w10 + s[c] * w01 + s[e] * w11;
        o[j + 1] = s[a + 1] * w00 + s[b + 1] * w10 + s[c + 1] * w01 + s[e + 1] * w11;
        o[j + 2] = s[a + 2] * w00 + s[b + 2] * w10 + s[c + 2] * w01 + s[e + 2] * w11;
        o[j + 3] = s[a + 3] * w00 + s[b + 3] * w10 + s[c + 3] * w01 + s[e + 3] * w11;
      }
    }
    ui.view.getContext('2d').putImageData(out, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }
  function liqDab(cx, cy, vx, vy) {
    const L = lq, { w, h, dx, dy, tx, ty } = L;
    const R = brushR();
    const k = st.liqStrength / 100;
    const m = Math.ceil(Math.hypot(vx, vy)) + 2;
    const x0 = clamp(Math.floor(cx - R), 0, w - 1), x1 = clamp(Math.ceil(cx + R), 0, w - 1);
    const y0 = clamp(Math.floor(cy - R), 0, h - 1), y1 = clamp(Math.ceil(cy + R), 0, h - 1);
    // Copy the old map around the brush, so the new values are worked out from it.
    const cx0 = clamp(x0 - m, 0, w - 1), cx1 = clamp(x1 + m, 0, w - 1), cy0 = clamp(y0 - m, 0, h - 1), cy1 = clamp(y1 + m, 0, h - 1);
    for (let y = cy0; y <= cy1; y++) {
      const a = y * w + cx0, b = y * w + cx1 + 1;
      tx.set(dx.subarray(a, b), a); ty.set(dy.subarray(a, b), a);
    }
    const mode = st.liqMode, R2 = R * R;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const ox = x - cx, oy = y - cy, d2 = ox * ox + oy * oy;
        if (d2 >= R2) continue;
        const t = 1 - d2 / R2, f = t * t;
        const i = y * w + x;
        if (mode === 'restore') { const q = 1 - 0.18 * k * f; dx[i] *= q; dy[i] *= q; continue; }
        let sx, sy;
        if (mode === 'push') { sx = x - vx * f * (0.35 + k * 0.65); sy = y - vy * f * (0.35 + k * 0.65); }
        else if (mode === 'bloat' || mode === 'pinch') {
          const q = (mode === 'bloat' ? 1 : -1) * 0.07 * k * f;
          sx = x - ox * q; sy = y - oy * q;
        } else {
          const a = 0.09 * k * f, c = Math.cos(a), s = Math.sin(a);
          sx = cx + ox * c - oy * s; sy = cy + ox * s + oy * c;
        }
        dx[i] = sampleField(tx, w, h, sx, sy) + (sx - x);
        dy[i] = sampleField(ty, w, h, sx, sy) + (sy - y);
      }
    }
    L.dirty = true;
    const b = L.box;
    if (!b) L.box = [x0, y0, x1, y1];
    else { b[0] = Math.min(b[0], x0); b[1] = Math.min(b[1], y0); b[2] = Math.max(b[2], x1); b[3] = Math.max(b[3], y1); }
    renderLiqBox(x0, y0, x1, y1);
  }
  // Each stroke saves only the part of the map it changed, for undo.
  function liqStrokeEnd() {
    const L = lq;
    if (!L || !L.box) return;
    const [x0, y0, x1, y1] = L.box;
    L.box = null;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const e = { liq: true, x0, y0, bw, bh, ox: new Float32Array(bw * bh), oy: new Float32Array(bw * bh), nx: new Float32Array(bw * bh), ny: new Float32Array(bw * bh) };
    for (let y = 0; y < bh; y++) {
      const a = (y + y0) * L.w + x0;
      e.ox.set(L.px.subarray(a, a + bw), y * bw); e.oy.set(L.py.subarray(a, a + bw), y * bw);
      e.nx.set(L.dx.subarray(a, a + bw), y * bw); e.ny.set(L.dy.subarray(a, a + bw), y * bw);
      L.px.set(L.dx.subarray(a, a + bw), a); L.py.set(L.dy.subarray(a, a + bw), a);
    }
    undo.push(e);
    if (undo.length > UNDO_MAX * 3) undo.splice(undo.findIndex((u) => u.liq), 1);
    redo = [];
    updateUi();
  }
  function liqApply(e, xs, ys) {
    const L = lq;
    if (!L) return false;
    for (let y = 0; y < e.bh; y++) {
      const a = (y + e.y0) * L.w + e.x0;
      const sx = xs.subarray(y * e.bw, (y + 1) * e.bw), sy = ys.subarray(y * e.bw, (y + 1) * e.bw);
      L.dx.set(sx, a); L.dy.set(sy, a); L.px.set(sx, a); L.py.set(sy, a);
    }
    renderLiqBox(e.x0, e.y0, e.x0 + e.bw - 1, e.y0 + e.bh - 1);
    return true;
  }
  const liqUndo = (e) => liqApply(e, e.ox, e.oy);
  const liqRedo = (e) => liqApply(e, e.nx, e.ny);
  const brushR = () => Math.max(4, (st.liqSize / 2) / scale);

  // ---------------------------------------------------------------- draw (pen, marker, blur, pixelate)
  let stroke = null;
  function effectCanvas(mode) {
    const b = st.base;
    if (mode === 'blur') return softBlur(b, Math.max(b.width, b.height) / 120);
    const px = Math.max(6, Math.round(Math.max(b.width, b.height) / 70));
    const s = NC(b.width / px, b.height / px);
    s.getContext('2d').drawImage(b, 0, 0, s.width, s.height);
    const c = NC(b.width, b.height), x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.drawImage(s, 0, 0, c.width, c.height);
    return c;
  }
  function strokeComposite(ctx) {
    ctx.drawImage(st.base, 0, 0);
    if (!stroke) return;
    const m = stroke.mask;
    if (stroke.mode === 'pen') ctx.drawImage(m, 0, 0);
    else if (stroke.mode === 'marker') { ctx.save(); ctx.globalAlpha = 0.45; ctx.drawImage(m, 0, 0); ctx.restore(); }
    else {
      const t = W.scratch ? W.scratch('imagemod-fx', m.width, m.height) : NC(m.width, m.height);
      const tx = t.getContext('2d');
      tx.drawImage(stroke.fx, 0, 0);
      tx.globalCompositeOperation = 'destination-in';
      tx.drawImage(m, 0, 0);
      tx.globalCompositeOperation = 'source-over';
      ctx.drawImage(t, 0, 0);
    }
  }
  function strokeTo(p) {
    const x = stroke.mask.getContext('2d');
    x.lineCap = 'round'; x.lineJoin = 'round';
    x.strokeStyle = stroke.mode === 'pen' || stroke.mode === 'marker' ? st.drawColor : '#000';
    x.lineWidth = Math.max(1, stroke.size);
    x.beginPath(); x.moveTo(stroke.last.x, stroke.last.y); x.lineTo(p.x + 0.01, p.y); x.stroke();
    stroke.last = p;
  }

  // ---------------------------------------------------------------- text + stickers
  function fontFor(t, size) {
    const f = (FONTS.find((x) => x[0] === t.font) || FONTS[0])[2];
    return f.replace('{s}', Math.round(size));
  }
  function textLines(t) {
    const s = t.font === 'meme' && !t.emoji ? t.text.toUpperCase() : t.text;
    return s.split('\n');
  }
  function textMetrics(ctx, t) {
    let size = t.emoji ? t.size * 2.2 : t.size;
    ctx.font = fontFor(t, size);
    const lines = textLines(t);
    let w = Math.max(...lines.map((l) => ctx.measureText(l).width), size * 0.5);
    // Long lines shrink to fit across the picture instead of running off the edge.
    const room = (st.base ? st.base.width : w) * 0.94;
    if (w > room) { size *= room / w; w = room; ctx.font = fontFor(t, size); }
    const lh = size * 1.12;
    return { size, lines, lh, w, h: lh * lines.length };
  }
  function drawText(ctx, t) {
    if (!t || !t.text.trim()) return;
    ctx.save();
    const m = textMetrics(ctx, t);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (t.box && !t.emoji) {
      const pad = m.size * 0.3;
      ctx.fillStyle = t.color === '#111111' || t.color === '#000000' ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.6)';
      const x = t.x - m.w / 2 - pad, y = t.y - m.h / 2 - pad * 0.6, w = m.w + pad * 2, h = m.h + pad * 1.2, r = pad;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
      ctx.fill();
    }
    m.lines.forEach((line, i) => {
      const y = t.y - m.h / 2 + m.lh * (i + 0.5);
      if (t.outline && !t.emoji) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(2, m.size * 0.14);
        ctx.strokeStyle = t.color === '#111111' ? '#fff' : '#000';
        ctx.strokeText(line, t.x, y);
      }
      ctx.fillStyle = t.color;
      ctx.fillText(line, t.x, y);
    });
    ctx.restore();
  }
  function newText(text, emoji, noFocus) {
    if (!st.base) return;
    if (st.text) commitPending();
    const b = st.base;
    st.text = {
      text, emoji: !!emoji, font: st.textFont, color: st.textColor, outline: st.textOutline, box: st.textBox,
      size: (st.textSize / 100) * Math.min(b.width, b.height) * 0.9 + 8, x: b.width / 2, y: emoji ? b.height / 2 : b.height * (st.textFont === 'meme' ? 0.12 : 0.5),
    };
    syncControls();
    render();
    updateUi();
    if (!emoji && !noFocus) { ui.textInput.focus(); ui.textInput.select(); }
  }

  // ---------------------------------------------------------------- rendering + layout
  let scale = 1, rq = 0, lookCache = null, lookKey = '';
  function render() {
    if (rq) return;
    rq = requestAnimationFrame(() => { rq = 0; renderNow(); });
  }
  function renderNow() {
    if (!built || !st.base) return;
    const v = ui.view, x = v.getContext('2d');
    if (comparing) { drawOverlay(); return; }
    const b = st.base;
    if (v.width !== b.width || v.height !== b.height) { v.width = b.width; v.height = b.height; }
    x.clearRect(0, 0, v.width, v.height);
    if (st.tool === 'adjust' || st.tool === 'filter') {
      if (lookActive()) {
        const key = JSON.stringify([st.adj, st.filter, st.filterAmt]);
        if (key !== lookKey || !lookCache || lookCache.src !== b) { lookCache = { src: b, c: applyLook(b, lookParams(), false) }; lookKey = key; }
        x.drawImage(lookCache.c, 0, 0);
      } else x.drawImage(b, 0, 0);
    } else if (st.tool === 'crop') {
      x.drawImage(rotatedCover(b, st.angle), 0, 0);
    } else if (st.tool === 'liquify' && lq) {
      x.putImageData(lq.out, 0, 0);
    } else if (st.tool === 'draw') {
      strokeComposite(x);
    } else {
      x.drawImage(b, 0, 0);
      if (st.text) drawText(x, st.text);
    }
    drawOverlay();
  }
  function layout() {
    if (!built) return;
    const r = ui.stage.getBoundingClientRect();
    const src = comparing ? st.orig : st.base;
    if (!r.width || !src) { render(); return; }
    const pad = r.width < 500 ? 16 : 36;
    scale = Math.min((r.width - pad * 2) / src.width, (r.height - pad * 2 - 36) / src.height, 3);
    scale = Math.max(scale, 0.02);
    const cw = Math.round(src.width * scale), ch = Math.round(src.height * scale);
    ui.wrap.style.width = cw + 'px';
    ui.wrap.style.height = ch + 'px';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ui.ov.width = Math.round(cw * dpr); ui.ov.height = Math.round(ch * dpr);
    renderNow();
  }
  // The overlay is drawn at screen size: crop frame, brush circle, text box.
  function drawOverlay() {
    const o = ui.ov, x = o.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, o.width, o.height);
    if (comparing) {
      x.drawImage(st.orig, 0, 0, o.width, o.height);
      return;
    }
    const k = o.width / st.base.width;
    x.setTransform(k, 0, 0, k, 0, 0);
    if (st.tool === 'crop' && st.crop) {
      const c = st.crop, lw = 1 / k;
      x.fillStyle = 'rgba(0,0,0,.55)';
      x.beginPath();
      x.rect(0, 0, st.base.width, st.base.height);
      x.rect(c.x + c.w, c.y, -c.w, c.h);
      x.fill('evenodd');
      x.strokeStyle = 'rgba(255,255,255,.45)';
      x.lineWidth = lw;
      x.beginPath();
      for (let i = 1; i < 3; i++) {
        x.moveTo(c.x + (c.w * i) / 3, c.y); x.lineTo(c.x + (c.w * i) / 3, c.y + c.h);
        x.moveTo(c.x, c.y + (c.h * i) / 3); x.lineTo(c.x + c.w, c.y + (c.h * i) / 3);
      }
      x.stroke();
      x.strokeStyle = '#fff';
      x.lineWidth = 2 * lw;
      x.strokeRect(c.x, c.y, c.w, c.h);
      const L = Math.min(22 * lw, c.w / 3, c.h / 3);
      x.lineWidth = 5 * lw;
      x.lineCap = 'square';
      x.beginPath();
      for (const [px, py, sx, sy] of [[c.x, c.y, 1, 1], [c.x + c.w, c.y, -1, 1], [c.x, c.y + c.h, 1, -1], [c.x + c.w, c.y + c.h, -1, -1]]) {
        x.moveTo(px, py + sy * L); x.lineTo(px, py); x.lineTo(px + sx * L, py);
      }
      x.stroke();
    }
    if (cursor && (st.tool === 'liquify' || st.tool === 'draw')) {
      const r = st.tool === 'liquify' ? brushR() : Math.max(1, st.drawSize / scale) / 2;
      x.beginPath(); x.arc(cursor.x, cursor.y, r, 0, Math.PI * 2);
      x.lineWidth = 3 / k; x.strokeStyle = 'rgba(0,0,0,.5)'; x.stroke();
      x.lineWidth = 1.2 / k; x.strokeStyle = '#fff'; x.stroke();
    }
    if (st.tool === 'text' && st.text && st.text.text.trim()) {
      const m = textMetrics(x, st.text), pad = m.size * 0.25;
      x.setLineDash([6 / k, 4 / k]);
      x.lineWidth = 1.5 / k;
      x.strokeStyle = '#fff';
      x.strokeRect(st.text.x - m.w / 2 - pad, st.text.y - m.h / 2 - pad, m.w + pad * 2, m.h + pad * 2);
      x.strokeStyle = 'rgba(0,0,0,.6)';
      x.lineDashOffset = 5 / k;
      x.strokeRect(st.text.x - m.w / 2 - pad, st.text.y - m.h / 2 - pad, m.w + pad * 2, m.h + pad * 2);
      x.setLineDash([]);
    }
  }

  // ---------------------------------------------------------------- pointer
  let cursor = null, drag = null, holdTimer = 0;
  const toImg = (e) => {
    const r = ui.wrap.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  function cropHit(p) {
    const c = st.crop, t = 16 / scale;
    const nl = Math.abs(p.x - c.x) < t, nr = Math.abs(p.x - (c.x + c.w)) < t;
    const nt = Math.abs(p.y - c.y) < t, nb = Math.abs(p.y - (c.y + c.h)) < t;
    const inX = p.x > c.x - t && p.x < c.x + c.w + t, inY = p.y > c.y - t && p.y < c.y + c.h + t;
    let h = '';
    if (nt && inX) h += 'n'; else if (nb && inX) h += 's';
    if (nl && inY) h += 'w'; else if (nr && inY) h += 'e';
    if (h) return h;
    if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h) return 'move';
    return '';
  }
  function cropDrag(p) {
    const d = drag, s = d.start, W0 = st.base.width, H0 = st.base.height, min = 24 / scale;
    let { x, y, w, h } = d.rect;
    const ddx = p.x - s.x, ddy = p.y - s.y;
    if (d.h === 'move') {
      x = clamp(x + ddx, 0, W0 - w); y = clamp(y + ddy, 0, H0 - h);
    } else {
      let x2 = x + w, y2 = y + h;
      if (d.h.includes('w')) x = clamp(x + ddx, 0, x2 - min);
      if (d.h.includes('e')) x2 = clamp(x2 + ddx, x + min, W0);
      if (d.h.includes('n')) y = clamp(y + ddy, 0, y2 - min);
      if (d.h.includes('s')) y2 = clamp(y2 + ddy, y + min, H0);
      w = x2 - x; h = y2 - y;
      const r = aspectValue(st.aspect);
      if (r) {
        // Keep the shape: follow the side that moved, then pull back inside the picture.
        if (d.h === 'n' || d.h === 's') w = h * r; else h = w / r;
        if (d.h.includes('w')) x = x2 - w;
        if (d.h.includes('n')) y = y2 - h;
        if (d.h === 'n' || d.h === 's') x = d.rect.x + d.rect.w / 2 - w / 2;
        if (d.h === 'e' || d.h === 'w') y = d.rect.y + d.rect.h / 2 - h / 2;
        const f = Math.min(1, W0 / w, H0 / h);
        if (f < 1) { w *= f; h *= f; }
        x = clamp(x, 0, W0 - w); y = clamp(y, 0, H0 - h);
      }
    }
    st.crop = { x, y, w, h };
    drawOverlay();
  }
  function wirePointer() {
    const wrap = ui.wrap;
    wrap.addEventListener('pointerdown', (e) => {
      if (!st.base || comparing || (e.button !== 0 && e.pointerType === 'mouse')) return;
      const p = toImg(e);
      try { wrap.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
      if (st.tool === 'crop') {
        const h = cropHit(p);
        if (h) drag = { kind: 'crop', h, start: p, rect: { ...st.crop } };
      } else if (st.tool === 'liquify') {
        startLiquify();
        drag = { kind: 'liq', last: p };
        if (st.liqMode !== 'push') {
          liqDab(p.x, p.y, 0, 0);
          const tick = () => { if (drag?.kind === 'liq') { liqDab(drag.last.x, drag.last.y, 0, 0); holdTimer = requestAnimationFrame(tick); } };
          holdTimer = requestAnimationFrame(tick);
        }
      } else if (st.tool === 'draw') {
        const b = st.base;
        stroke = { mode: st.drawMode, mask: NC(b.width, b.height), size: st.drawSize / scale, last: p };
        if (stroke.mode === 'blur' || stroke.mode === 'pixel') stroke.fx = effectCanvas(stroke.mode);
        drag = { kind: 'draw' };
        strokeTo(p);
        render();
      } else if (st.tool === 'text') {
        if (!st.text) { newText('Your text'); }
        drag = { kind: 'text', start: p, from: { x: st.text.x, y: st.text.y } };
        // Tap somewhere to move the text there; drag the text to slide it.
        const m = textMetrics(ui.view.getContext('2d'), st.text);
        if (Math.abs(p.x - st.text.x) > m.w / 2 + m.size * 0.4 || Math.abs(p.y - st.text.y) > m.h / 2 + m.size * 0.4) {
          st.text.x = p.x; st.text.y = p.y; drag.from = { x: p.x, y: p.y }; render();
        }
      }
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!st.base || comparing) return;
      const p = toImg(e);
      cursor = e.pointerType === 'touch' && !drag ? null : p;
      if (st.tool === 'crop') wrap.style.cursor = drag ? (drag.h === 'move' ? 'grabbing' : '') : ({ n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize', move: 'grab' }[cropHit(p)] || 'default');
      else wrap.style.cursor = st.tool === 'text' ? 'move' : (st.tool === 'liquify' || st.tool === 'draw') ? 'none' : 'default';
      if (!drag) { if (st.tool === 'liquify' || st.tool === 'draw') drawOverlay(); return; }
      if (drag.kind === 'crop') cropDrag(p);
      else if (drag.kind === 'liq') {
        if (st.liqMode === 'push' || st.liqMode === 'restore') {
          // Split big moves into small steps so the push stays smooth.
          const dxm = p.x - drag.last.x, dym = p.y - drag.last.y, dist = Math.hypot(dxm, dym);
          const step = Math.max(1, brushR() / 5), n = Math.max(1, Math.ceil(dist / step));
          for (let i = 1; i <= n; i++) {
            const cx = drag.last.x + (dxm * i) / n, cy = drag.last.y + (dym * i) / n;
            liqDab(cx, cy, dxm / n, dym / n);
          }
        }
        drag.last = p;
        drawOverlay();
      } else if (drag.kind === 'draw') { strokeTo(p); render(); }
      else if (drag.kind === 'text') {
        st.text.x = drag.from.x + (p.x - drag.start.x);
        st.text.y = drag.from.y + (p.y - drag.start.y);
        render();
      }
    });
    const end = () => {
      if (!drag) return;
      const k = drag.kind;
      drag = null;
      cancelAnimationFrame(holdTimer);
      if (k === 'liq') liqStrokeEnd();
      else if (k === 'draw' && stroke) {
        const c = NC(st.base.width, st.base.height);
        strokeComposite(c.getContext('2d'));
        stroke = null;
        setBase(c);
        render();
      } else if (k === 'crop') render();
      updateUi();
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
    wrap.addEventListener('pointerleave', () => { cursor = null; if (!drag) drawOverlay(); });
  }

  // ---------------------------------------------------------------- tools
  function enterTool(t) {
    if (t !== 'liquify') endLiquify(true);
    if (t === 'liquify') startLiquify();
    if (t === 'filter' && thumbsDirty) setTimeout(buildThumbs, 0);
  }
  function setTool(t) {
    if (t === st.tool) return;
    const lookPair = (a) => a === 'adjust' || a === 'filter';
    // Adjust and Filters share one look, so moving between them keeps it unapplied.
    if (!(lookPair(t) && lookPair(st.tool))) commitPending();
    st.tool = t;
    enterTool(t);
    updateUi();
    layout();
  }

  // ---------------------------------------------------------------- saving
  function exportCanvas() {
    commitPending();
    if (st.tool === 'liquify') startLiquify();
    const pct = Number(ui.saveSize.value) / 100;
    const b = st.base;
    if (pct === 1) return b;
    const c = NC(b.width * pct, b.height * pct), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(b, 0, 0, c.width, c.height);
    return c;
  }
  function save() {
    if (!st.base) return;
    const type = ui.saveType.value;
    let c = exportCanvas();
    if (type === 'image/jpeg') {
      const bg = NC(c.width, c.height), x = bg.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, bg.width, bg.height); x.drawImage(c, 0, 0);
      c = bg;
    }
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type];
    c.toBlob((blob) => {
      if (!blob) return toast("Couldn't save the picture.");
      (W.download || ((b, n) => { const a = el('a', { href: URL.createObjectURL(b), download: n }); document.body.append(a); a.click(); a.remove(); }))(blob, `${st.name}-edited.${ext}`);
      toast('Saved to your downloads.');
    }, type, 0.92);
    updateUi();
    layout();
  }
  async function copyImage() {
    if (!st.base) return;
    const c = exportCanvas();
    updateUi(); layout();
    try {
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('Copied. Paste it anywhere.');
    } catch { toast("Your browser didn't let me copy it. Use Save instead."); }
  }
  let sendArmed = 0;
  function sendToDrawing() {
    if (!st.base || !W.openImage) return;
    const hasDrawing = W.doc?.layers?.length && W.doc.layers.some((l) => l.canvas);
    if (hasDrawing && !sendArmed) {
      sendArmed = setTimeout(() => { sendArmed = 0; ui.sendBtn.textContent = 'Open in Drawing'; }, 4000);
      ui.sendBtn.textContent = 'Replace your drawing? Tap again';
      return;
    }
    clearTimeout(sendArmed); sendArmed = 0;
    ui.sendBtn.textContent = 'Open in Drawing';
    const c = exportCanvas();
    W.openImage(W.cloneCanvas ? W.cloneCanvas(c) : c, `${st.name}-edited`);
    W.openTab?.('draw');
  }

  // ---------------------------------------------------------------- building the page
  const icon = (paths) => `<svg viewBox="0 0 24 24" class="dw-i">${paths}</svg>`;
  function seg(opts, get, set, cls = '') {
    const s = el('div', { class: 'seg im-seg ' + cls });
    const btns = opts.map(([v, l]) => el('button', { type: 'button', text: l, 'data-v': String(v), onclick: () => { set(v); mark(); } }));
    const mark = () => btns.forEach((b, i) => b.classList.toggle('on', String(opts[i][0]) === String(get())));
    mark();
    s.append(...btns);
    s._mark = mark;
    return s;
  }
  function range(label, min, max, get, set, opts = {}) {
    const r = el('input', { type: 'range', min, max, value: get() });
    const out = el('output', { text: get() });
    const row = el('label', { class: 'im-range' }, el('span', { text: label }), r, out);
    const mark = (v) => row.classList.toggle('changed', !opts.nomark && v !== (opts.def ?? 0));
    r.addEventListener('input', () => { set(Number(r.value)); out.textContent = r.value; mark(Number(r.value)); });
    // Double-click a slider to put it back to where it started.
    if (!opts.nomark) r.addEventListener('dblclick', () => { r.value = opts.def ?? 0; r.dispatchEvent(new Event('input')); });
    row._sync = () => { r.value = get(); out.textContent = get(); mark(Number(get())); };
    return row;
  }
  const syncers = [];
  function syncControls() {
    if (!built) return;
    for (const f of syncers) f();
  }
  const track = (node) => { syncers.push(() => (node._sync || node._mark)?.()); return node; };

  function build() {
    built = true;
    ui.view = el('canvas', { class: 'im-view' });
    ui.ov = el('canvas', { class: 'im-ov' });
    ui.wrap = el('div', { class: 'im-wrap', hidden: true }, ui.view, ui.ov);
    ui.file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    ui.file.addEventListener('change', () => { const f = ui.file.files[0]; ui.file.value = ''; fromFile(f); });
    ui.empty = el('div', { class: 'im-empty' },
      el('div', { class: 'im-empty-art', html: icon('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/><path d="M18 2.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="currentColor"/>') }),
      el('h2', { text: 'Edit any photo in seconds' }),
      el('p', { class: 'muted', text: 'Brighten it, add a filter, crop it, liquify a face, draw on it or add text. Drop a picture here, paste one, or pick one.' }),
      el('div', { class: 'im-empty-btns' },
        el('button', { type: 'button', class: 'primary small', text: 'Choose a photo', onclick: () => ui.file.click() }),
        el('button', { type: 'button', class: 'small', text: 'Use my drawing', onclick: fromDrawing }),
        el('button', { type: 'button', class: 'small', text: 'Try the sample', onclick: () => setPicture(sample(), 'sample') })));
    ui.hint = el('div', { class: 'im-hint' });
    ui.compare = el('button', { type: 'button', class: 'im-compare small', title: 'Hold to see the original', html: `${icon('<path d="M12 3v18"/><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7z" fill="currentColor" opacity=".35"/>')}<span>Hold to compare</span>` });
    const cmpOn = (e) => { if (!st.base) return; e.preventDefault(); comparing = true; ui.stage.classList.add('comparing'); layout(); };
    const cmpOff = () => { if (!comparing) return; comparing = false; ui.stage.classList.remove('comparing'); layout(); };
    ui.compare.addEventListener('pointerdown', cmpOn);
    ui.compare.addEventListener('pointerup', cmpOff);
    ui.compare.addEventListener('pointerleave', cmpOff);
    ui.compare.addEventListener('pointercancel', cmpOff);
    ui.compare.addEventListener('contextmenu', (e) => e.preventDefault());
    ui.stage = el('div', { class: 'im-stage' }, ui.wrap, ui.empty, ui.hint, ui.compare);

    // Tool tabs.
    ui.toolBtns = TOOLS.map(([id, label, svg]) => el('button', { type: 'button', class: 'im-tool', 'data-tool': id, title: label, html: `${icon(svg)}<span>${label}</span>`, onclick: () => setTool(id) }));
    const tools = el('div', { class: 'im-tools', role: 'tablist' }, ui.toolBtns);

    // Adjust.
    const adjRows = ADJ.map(([k, label, min, max]) => track(range(label, min, max, () => st.adj[k], (v) => { st.adj[k] = v; render(); updateUi(); }, { center: min < 0 })));
    ui.p_adjust = el('section', { class: 'im-panel' },
      el('div', { class: 'im-panel-head' }, el('h3', { text: 'Adjust' }),
        el('button', { type: 'button', class: 'small ghost', text: 'Auto fix', title: 'Gently brighten and add colour', onclick: autoFix })),
      el('div', { class: 'im-sliders' }, adjRows),
      el('p', { class: 'muted small', text: 'Double-click a slider to reset it.' }));

    // Filters.
    ui.filters = el('div', { class: 'im-filters' }, FILTERS.map(([id, label]) => {
      const b = el('button', { type: 'button', class: 'im-filter', 'data-f': id, onclick: () => { st.filter = id; if (id !== 'none' && !st.filterAmt) st.filterAmt = 100; markFilters(); syncControls(); render(); updateUi(); } },
        el('canvas', {}), el('span', { text: label }));
      return b;
    }));
    const markFilters = () => ui.filters.querySelectorAll('.im-filter').forEach((b) => b.classList.toggle('on', b.dataset.f === st.filter));
    syncers.push(markFilters);
    ui.p_filter = el('section', { class: 'im-panel' },
      el('div', { class: 'im-panel-head' }, el('h3', { text: 'Filters' })),
      ui.filters,
      track(range('Strength', 0, 100, () => st.filterAmt, (v) => { st.filterAmt = v; render(); }, { def: 100 })));

    // Crop.
    ui.p_crop = el('section', { class: 'im-panel' },
      el('div', { class: 'im-panel-head' }, el('h3', { text: 'Crop & rotate' })),
      track(seg([['free', 'Free'], ['orig', 'Original'], ['1:1', 'Square'], ['4:5', '4:5'], ['16:9', '16:9'], ['9:16', '9:16']], () => st.aspect, setAspect, 'wrap')),
      track(range('Straighten', -45, 45, () => st.angle, (v) => { st.angle = v; render(); updateUi(); }, { center: true })),
      el('div', { class: 'im-row' },
        el('button', { type: 'button', class: 'small', title: 'Turn left', html: icon('<path d="M3 4v6h6"/><path d="M3.5 10A9 9 0 1 1 6 17"/>') + '<span>Turn left</span>', onclick: () => transformBase('left') }),
        el('button', { type: 'button', class: 'small', title: 'Turn right', html: icon('<path d="M21 4v6h-6"/><path d="M20.5 10A9 9 0 1 0 18 17"/>') + '<span>Turn right</span>', onclick: () => transformBase('right') })),
      el('div', { class: 'im-row' },
        el('button', { type: 'button', class: 'small', html: icon('<path d="M12 3v18"/><path d="M8 7 3 12l5 5zM16 7l5 5-5 5z"/>') + '<span>Mirror</span>', onclick: () => transformBase('flipx') }),
        el('button', { type: 'button', class: 'small', html: icon('<path d="M3 12h18"/><path d="M7 8l5-5 5 5zM7 16l5 5 5-5z"/>') + '<span>Flip</span>', onclick: () => transformBase('flipy') })),
      ui.cropApply = el('button', { type: 'button', class: 'primary', text: 'Apply crop', onclick: () => { commitPending(); layout(); updateUi(); } }));

    // Liquify.
    ui.liqHelp = el('p', { class: 'muted small' });
    ui.p_liquify = el('section', { class: 'im-panel' },
      el('div', { class: 'im-panel-head' }, el('h3', { text: 'Liquify' })),
      track(seg(LIQ.map(([v, l]) => [v, l]), () => st.liqMode, (v) => { st.liqMode = v; saveOpts(); updateUi(); }, 'wrap')),
      ui.liqHelp,
      track(range('Brush size', 20, 400, () => st.liqSize, (v) => { st.liqSize = v; saveOpts(); }, { nomark: true })),
      track(range('Strength', 5, 100, () => st.liqStrength, (v) => { st.liqStrength = v; saveOpts(); }, { nomark: true })),
      el('p', { class: 'muted small', text: 'Tip: use Grow on eyes, Shrink on a nose, and Push to make a big smile.' }));

    // Draw.
    const swatches = (get, set) => {
      const box = el('div', { class: 'im-swatches' });
      const pick = el('input', { type: 'color', value: get(), title: 'Any colour' });
      const btns = SWATCHES.map((c) => el('button', { type: 'button', class: 'im-swatch', style: `background:${c}`, title: c, onclick: () => { set(c); pick.value = c; mark(); } }));
      pick.addEventListener('input', () => { set(pick.value); mark(); });
      const mark = () => btns.forEach((b, i) => b.classList.toggle('on', SWATCHES[i] === get()));
      mark();
      box.append(...btns, pick);
      box._sync = () => { pick.value = get(); mark(); };
      return box;
    };
    ui.drawColors = track(swatches(() => st.drawColor, (c) => { st.drawColor = c; saveOpts(); }));
    ui.p_draw = el('section', { class: 'im-panel' },
      el('div', { class: 'im-panel-head' }, el('h3', { text: 'Draw' })),
      track(seg(DRAWM, () => st.drawMode, (v) => { st.drawMode = v; saveOpts(); updateUi(); })),
      ui.drawColors,
      track(range('Size', 2, 120, () => st.drawSize, (v) => { st.drawSize = v; saveOpts(); }, { nomark: true })),
      el('p', { class: 'muted small', text: 'Blur and Pixelate are good for hiding names, faces or anything private.' }));

    // Text.
    ui.textInput = el('textarea', { rows: 2, placeholder: 'Type something…', class: 'im-text-input' });
    ui.textInput.addEventListener('input', () => {
      if (!st.text) newText(ui.textInput.value || ' ', false, true);
      else { st.text.text = ui.textInput.value; render(); }
    });
    const tset = (k, v) => { st[k === 'font' ? 'textFont' : k === 'color' ? 'textColor' : k === 'outline' ? 'textOutline' : 'textBox'] = v; if (st.text) st.text[k] = v; saveOpts(); render(); };
    ui.p_text = el('section', { class: 'im-panel' },
      el('div', { class: 'im-panel-head' }, el('h3', { text: 'Text & stickers' })),
      el('div', { class: 'im-row' },
        el('button', { type: 'button', class: 'small', text: '+ Add text', onclick: () => newText('Your text') }),
        el('button', { type: 'button', class: 'small', text: '+ Meme text', onclick: () => { st.textFont = 'meme'; st.textOutline = true; st.textColor = '#ffffff'; syncControls(); newText('TOP TEXT'); } })),
      ui.textInput,
      track(seg(FONTS.map(([v, l]) => [v, l]), () => st.textFont, (v) => tset('font', v), 'wrap')),
      track(swatches(() => st.textColor, (c) => tset('color', c))),
      track(range('Size', 2, 40, () => st.textSize, (v) => { st.textSize = v; saveOpts(); if (st.text) { const b = st.base; st.text.size = (v / 100) * Math.min(b.width, b.height) * 0.9 + 8; render(); } }, { nomark: true })),
      el('div', { class: 'im-row' },
        track(seg([[true, 'Outline'], [false, 'No outline']], () => st.textOutline, (v) => tset('outline', v))),
        track(seg([[true, 'Box'], [false, 'No box']], () => st.textBox, (v) => tset('box', v)))),
      el('h4', { text: 'Stickers' }),
      el('div', { class: 'im-stickers' }, STICKERS.map((s) => el('button', { type: 'button', text: s, onclick: () => newText(s, true) }))),
      ui.textApply = el('button', { type: 'button', class: 'primary', text: 'Place it', onclick: () => { commitPending(); render(); updateUi(); } }));
    syncers.push(() => { if (document.activeElement !== ui.textInput) ui.textInput.value = st.text && !st.text.emoji ? st.text.text : ''; });

    // Bottom bar: undo, redo, reset, save.
    ui.undoBtn = el('button', { type: 'button', class: 'small', title: 'Undo (Ctrl+Z)', html: icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>') + '<span>Undo</span>', onclick: doUndo });
    ui.redoBtn = el('button', { type: 'button', class: 'small', title: 'Redo (Ctrl+Shift+Z)', html: icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>') + '<span>Redo</span>', onclick: doRedo });
    ui.resetBtn = el('button', { type: 'button', class: 'small', text: 'Start over', onclick: resetAll });
    ui.saveType = el('select', { 'aria-label': 'File type' },
      el('option', { value: 'image/png', text: 'PNG' }), el('option', { value: 'image/jpeg', text: 'JPG' }), el('option', { value: 'image/webp', text: 'WebP' }));
    ui.saveSize = el('select', { 'aria-label': 'Size' },
      el('option', { value: '100', text: 'Full size' }), el('option', { value: '75', text: '75%' }), el('option', { value: '50', text: '50%' }), el('option', { value: '25', text: '25%' }));
    ui.sendBtn = el('button', { type: 'button', class: 'small', text: 'Open in Drawing', onclick: sendToDrawing });
    ui.saveBox = el('section', { class: 'im-save' },
      el('div', { class: 'im-row' }, ui.undoBtn, ui.redoBtn, ui.resetBtn),
      el('div', { class: 'im-row im-save-row' }, ui.saveType, ui.saveSize,
        el('button', { type: 'button', class: 'primary small', text: 'Save', onclick: save })),
      el('div', { class: 'im-row' },
        el('button', { type: 'button', class: 'small', text: 'Copy', onclick: copyImage }), ui.sendBtn,
        el('button', { type: 'button', class: 'small', text: 'New photo', onclick: () => ui.file.click() })));

    ui.panels = el('div', { class: 'im-panels' }, ui.p_adjust, ui.p_filter, ui.p_crop, ui.p_liquify, ui.p_draw, ui.p_text);
    const side = el('aside', { class: 'im-side' },
      el('div', { class: 'im-head' }, el('h2', { text: 'Image Modifier' }), el('p', { class: 'muted', text: 'An easy photo editor. Nothing gets uploaded.' })),
      tools, ui.panels, ui.saveBox);
    pane.append(el('div', { class: 'im' }, ui.stage, side), ui.file);

    wirePointer();
    ui.stage.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); ui.stage.classList.add('drop'); } });
    ui.stage.addEventListener('dragleave', () => ui.stage.classList.remove('drop'));
    ui.stage.addEventListener('drop', (e) => { e.preventDefault(); ui.stage.classList.remove('drop'); fromFile(e.dataTransfer.files[0]); });
    document.addEventListener('paste', (e) => {
      if (!active || pane.hidden || e.target.closest?.('input, textarea')) return;
      const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
      if (it) { e.preventDefault(); fromFile(it.getAsFile()); }
    });
    document.addEventListener('keydown', (e) => {
      if (!active || pane.hidden || !st.base || W.dialogOpen?.() || e.target.closest?.('input, textarea, select')) return;
      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
      if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
      else if (mod && key === 'y') { e.preventDefault(); doRedo(); }
      else if (mod && key === 's') { e.preventDefault(); save(); }
      else if (key === 'enter' && (st.tool === 'crop' || st.tool === 'text')) { e.preventDefault(); commitPending(); layout(); updateUi(); }
      else if ((key === '[' || key === ']') && (st.tool === 'liquify' || st.tool === 'draw')) {
        const f = key === ']' ? 1.2 : 1 / 1.2;
        if (st.tool === 'liquify') st.liqSize = Math.round(clamp(st.liqSize * f, 20, 400)); else st.drawSize = Math.round(clamp(st.drawSize * f, 2, 120));
        saveOpts(); syncControls(); drawOverlay();
      }
    });
    new ResizeObserver(() => layout()).observe(ui.stage);
    syncControls();
    updateUi();
  }

  function autoFix() {
    if (!st.base) return;
    // Look at a small copy to see how dark and dull the photo is.
    const s = 64 / Math.max(st.base.width, st.base.height);
    const c = NC(st.base.width * s, st.base.height * s), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(st.base, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, sat = 0, n = 0, lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      sum += l; n++;
      lo = Math.min(lo, l); hi = Math.max(hi, l);
      sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    }
    const mean = sum / n, avgSat = sat / n, spread = hi - lo;
    st.adj.bri = Math.round(clamp((128 - mean) / 1.6, -30, 40));
    st.adj.con = Math.round(clamp((200 - spread) / 4, 0, 30));
    st.adj.sat = Math.round(clamp((70 - avgSat) / 2, 0, 30));
    st.adj.sh = mean < 100 ? 20 : 8;
    st.adj.sharp = 20;
    syncControls();
    render();
    updateUi();
    toast('Fixed it up. Move the sliders to tweak it.');
  }

  function updateUi() {
    if (!built) return;
    const has = !!st.base;
    ui.empty.hidden = has;
    ui.wrap.hidden = !has;
    ui.compare.hidden = !has || st.base === st.orig && !lookActive() && !cropActive() && !st.text && !lq?.dirty;
    ui.stage.parentElement.classList.toggle('im-none', !has);
    ui.toolBtns.forEach((b) => { const on = b.dataset.tool === st.tool; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.disabled = !has; });
    for (const [id] of TOOLS) ui['p_' + id].hidden = id !== st.tool;
    ui.panels.classList.toggle('off', !has);
    ui.saveBox.classList.toggle('off', !has);
    const pendingUndo = (st.tool === 'adjust' || st.tool === 'filter') && lookActive() || st.tool === 'crop' && cropActive() || st.tool === 'text' && st.text;
    ui.undoBtn.disabled = !has || (!undo.length && !pendingUndo);
    ui.redoBtn.disabled = !has || !redo.length;
    ui.resetBtn.disabled = !has || (st.base === st.orig && !pendingUndo && !lq?.dirty);
    ui.cropApply.disabled = !cropActive();
    ui.textApply.disabled = !st.text;
    ui.liqHelp.textContent = (LIQ.find((l) => l[0] === st.liqMode) || LIQ[0])[2];
    ui.drawColors.classList.toggle('off', st.drawMode === 'blur' || st.drawMode === 'pixel');
    if (st.tool === 'filter' && thumbsDirty && has) setTimeout(buildThumbs, 0);
    ui.hint.textContent = !has ? '' : {
      adjust: 'Move the sliders to change the light and colour.',
      filter: 'Pick a filter, then set how strong it is.',
      crop: 'Drag the corners to crop. Drag inside to move it.',
      liquify: (LIQ.find((l) => l[0] === st.liqMode) || LIQ[0])[2],
      draw: 'Draw right on the photo.',
      text: st.text ? 'Drag the text to move it. Tap somewhere to put it there.' : 'Add text or a sticker, then drag it where you want.',
    }[st.tool];
  }

  // ---------------------------------------------------------------- entry
  M.show = (p) => {
    pane = p;
    active = true;
    if (!built) build();
    updateUi();
    layout();
  };
  M.hide = () => {
    active = false;
    drag = null;
    cancelAnimationFrame(holdTimer);
    if (comparing) { comparing = false; ui.stage?.classList.remove('comparing'); }
  };
  // For tests and other tabs.
  M.open = (img, name) => { setPicture(img, name); };
  M._state = st;
  M._sample = () => setPicture(sample(), 'sample');
  M._setTool = setTool;
  M._commit = commitPending;
  M._undo = doUndo;
  M._redo = doRedo;
  M._liqDab = (x, y, vx, vy) => { startLiquify(); liqDab(x, y, vx, vy); liqStrokeEnd(); };
  M._base = () => st.base;
})();
