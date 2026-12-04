// WineDog Draw: tools. Each tool gets pointer events in document coordinates.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const doc = W.doc;
  const { clamp } = W;

  // ---------------------------------------------------------------- options and colors
  const OPT_KEY = 'wd_draw_opts';
  const DEFAULTS = {
    size: 12, hardness: 80, opacity: 100, aa: true, pressure: true, tolerance: 30, flood: 'contiguous', sample: 'layer',
    selMode: 'replace', gradType: 'linear', gradMode: 'color', lineWidth: 4, arrow: 'none', dash: 'solid', shape: 'rect',
    shapeFill: 'outline', font: 'Arial, sans-serif', fontSize: 48, bold: false, italic: false, underline: false, align: 'left',
    pickSize: '1', pickAfter: 'stay', sym: 'off', strength: 50, liqMode: 'push',
  };
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(OPT_KEY)) || {}; } catch {}
  W.opts = { ...DEFAULTS, ...saved };
  W.setOpt = (k, v) => {
    W.opts[k] = v;
    try { localStorage.setItem(OPT_KEY, JSON.stringify(W.opts)); } catch {}
    W.emit('opts', k);
    W.tool?.refresh?.();
    W.renderOverlay();
  };
  W.colors = { primary: [0, 0, 0, 1], secondary: [255, 255, 255, 1] };
  W.css = (c) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${c[3]})`;
  W.cssOpaque = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  W.setColor = (which, c) => {
    W.colors[which] = c.slice();
    W.emit('colors', which);
    W.tool?.refresh?.();
  };
  W.swapColors = () => {
    [W.colors.primary, W.colors.secondary] = [W.colors.secondary, W.colors.primary];
    W.emit('colors');
    W.tool?.refresh?.();
  };
  const pick = (p, swap) => ((p.button === 2) !== !!swap ? W.colors.secondary : W.colors.primary);

  // ---------------------------------------------------------------- tool registry
  W.tools = [];
  const add = (t) => { W.tools.push(t); return t; };
  let finishing = false;
  W.finishTool = () => {
    if (finishing) return;
    finishing = true;
    try { W.tool?.commit?.(); } finally { finishing = false; }
  };
  W.cancelPending = () => !!W.tool?.cancel?.();
  W.setTool = (id) => {
    const t = W.tools.find((x) => x.id === id);
    if (!t) return;
    if (W.tool && W.tool !== t) { W.finishTool(); W.tool.deactivate?.(); W.prevTool = W.tool.id; }
    W.tool = t;
    t.activate?.();
    W.emit('tool');
    W.render();
  };
  W.selModeFor = (p) => (p.ctrl && p.alt ? 'intersect' : p.ctrl ? 'add' : p.alt ? 'subtract' : W.opts.selMode);
  W.hint = (text) => W.emit('hint', text || '');

  // ---------------------------------------------------------------- brush dabs
  const stamps = new Map();
  function parseRgb(c) { return [c[0] | 0, c[1] | 0, c[2] | 0]; }
  function stamp(size, hard, rgb, aa) {
    const key = `${Math.round(size * 4)}|${hard}|${rgb.join(',')}|${aa}`;
    let s = stamps.get(key);
    if (s) return s;
    if (stamps.size > 300) stamps.clear();
    const d = Math.ceil(size) + 2;
    const c = W.newCanvas(d, d);
    const x = c.getContext('2d');
    const r = size / 2, m = d / 2;
    const col = `rgb(${rgb})`;
    if (!aa) {
      const img = x.createImageData(d, d);
      for (let yy = 0; yy < d; yy++) for (let xx = 0; xx < d; xx++) {
        const dx = xx + 0.5 - m, dy = yy + 0.5 - m;
        if (dx * dx + dy * dy <= Math.max(r * r, 0.25)) {
          const i = (yy * d + xx) * 4;
          img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2]; img.data[i + 3] = 255;
        }
      }
      x.putImageData(img, 0, 0);
    } else if (hard >= 0.99 || size < 3) {
      x.fillStyle = col;
      x.beginPath(); x.arc(m, m, Math.max(r, 0.5), 0, Math.PI * 2); x.fill();
    } else {
      const g = x.createRadialGradient(m, m, r * hard, m, m, r);
      g.addColorStop(0, col);
      g.addColorStop(1, `rgba(${rgb},0)`);
      x.fillStyle = g;
      x.beginPath(); x.arc(m, m, r, 0, Math.PI * 2); x.fill();
    }
    s = { c, d };
    stamps.set(key, s);
    return s;
  }
  function dab(ctx, s, x, y, size, hard, rgb, aa) {
    const st = stamp(size, hard, rgb, aa);
    if (aa) ctx.drawImage(st.c, x - st.d / 2, y - st.d / 2);
    else ctx.drawImage(st.c, Math.round(x - st.d / 2), Math.round(y - st.d / 2));
    s.bbox = W.growBox(s.bbox, x, y, st.d / 2 + 1);
  }
  const sizeAt = (p) => Math.max(1, W.opts.size * (W.opts.pressure && p.pointerType === 'pen' && p.pressure > 0 ? 0.15 + 0.85 * p.pressure : 1));
  // Place dabs evenly from a to b.
  function walk(st, a, b, spacingOf, fn) {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    let t = st.carry || 0;
    while (t <= dist) {
      const f = dist ? t / dist : 0;
      const p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, pressure: a.pressure + (b.pressure - a.pressure) * f, pointerType: b.pointerType };
      fn(p);
      t += Math.max(0.5, spacingOf(p));
    }
    st.carry = t - dist;
  }

  // ---------------------------------------------------------------- symmetry (mirror drawing)
  // Every point is copied across the middle of the canvas: left/right, top/bottom, both, or spun around like a kaleidoscope.
  W.SYMMETRY = [['off', 'Off'], ['x', 'Left | right'], ['y', 'Top | bottom'], ['xy', '4-way'], ['r6', '6 spokes'], ['r8', '8 spokes']];
  W.symPoints = (p) => {
    const m = W.opts.sym;
    if (!m || m === 'off') return [p];
    const cx = doc.w / 2, cy = doc.h / 2, at = (x, y) => ({ ...p, x, y });
    if (m === 'x') return [p, at(2 * cx - p.x, p.y)];
    if (m === 'y') return [p, at(p.x, 2 * cy - p.y)];
    if (m === 'xy') return [p, at(2 * cx - p.x, p.y), at(p.x, 2 * cy - p.y), at(2 * cx - p.x, 2 * cy - p.y)];
    const n = Number(m.slice(1)) || 6, out = [p], dx = p.x - cx, dy = p.y - cy;
    for (let k = 1; k < n; k++) {
      const a = (k * Math.PI * 2) / n, c = Math.cos(a), s = Math.sin(a);
      out.push(at(cx + dx * c - dy * s, cy + dx * s + dy * c));
    }
    return out;
  };
  // Dashed guide lines showing where the mirror lines are.
  W.drawSymGuides = (ctx) => {
    const m = W.opts.sym;
    if (!m || m === 'off') return;
    const cx = doc.w / 2, cy = doc.h / 2, R = Math.hypot(doc.w, doc.h) / 2;
    const lines = [];
    if (m === 'x' || m === 'xy') lines.push([cx, 0, cx, doc.h]);
    if (m === 'y' || m === 'xy') lines.push([0, cy, doc.w, cy]);
    if (m[0] === 'r') {
      const n = Number(m.slice(1)) || 6;
      for (let k = 0; k < n; k++) { const a = -Math.PI / 2 + (k * Math.PI * 2) / n; lines.push([cx, cy, cx + Math.cos(a) * R, cy + Math.sin(a) * R]); }
    }
    const v = W.view;
    ctx.save();
    ctx.beginPath();
    ctx.rect(v.x, v.y, doc.w * v.zoom, doc.h * v.zoom);
    ctx.clip();
    ctx.beginPath();
    for (const [a, b, c, d] of lines) { const p = W.toScreen(a, b), q = W.toScreen(c, d); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(0,0,0,.45)';
    ctx.stroke();
    ctx.lineDashOffset = 5;
    ctx.strokeStyle = 'rgba(255,120,200,.9)';
    ctx.stroke();
    ctx.restore();
  };

  // ---------------------------------------------------------------- shared brush tool
  function brushTool(def) {
    return add({
      brushCursor: true,
      options: ['size', 'hardness', 'opacity', 'aa', 'pressure', 'sym'],
      overlay: W.drawSymGuides,
      ...def,
      down(p) {
        const col = pick(p);
        const o = W.opts;
        this.rgb = def.erase ? [0, 0, 0] : parseRgb(col);
        this.s = W.beginStroke({ mode: def.erase ? 'erase' : 'over', opacity: (o.opacity / 100) * (def.erase ? 1 : col[3]) });
        if (!this.s) return;
        this.s.carry = 0;
        this.last = p;
        this.dabAt(p);
        W.render();
      },
      dabAt(p) {
        const o = W.opts, x = this.s.canvas.getContext('2d'), size = sizeAt(p);
        for (const q of W.symPoints(p)) dab(x, this.s, q.x, q.y, size, o.hardness / 100, this.rgb, o.aa);
      },
      move(p) {
        if (!this.s) return;
        walk(this.s, this.last, p, (q) => sizeAt(q) * (W.opts.hardness > 90 ? 0.08 : 0.14), (q) => this.dabAt(q));
        this.last = p;
        W.render();
      },
      up() { if (this.s) { this.s = null; W.commitStroke(def.name); } },
      abort() { if (this.s) { this.s = null; W.cancelStroke(); } },
    });
  }
  brushTool({ id: 'brush', name: 'Paintbrush', key: 'B', icon: 'brush', tip: 'Paint with the primary color. Right-click paints with the secondary color.' });
  brushTool({ id: 'eraser', name: 'Eraser', key: 'E', icon: 'eraser', erase: true, tip: 'Erase to transparent.' });

  add({
    id: 'pencil', name: 'Pencil', key: 'P', icon: 'pencil', options: ['sym'], tip: 'Draws single hard pixels. Right-click uses the secondary color.',
    overlay: W.drawSymGuides,
    down(p) {
      const col = pick(p);
      this.s = W.beginStroke({ opacity: col[3] });
      if (!this.s) return;
      this.x = this.s.canvas.getContext('2d');
      this.x.fillStyle = W.cssOpaque(col);
      this.last = { x: Math.floor(p.x), y: Math.floor(p.y) };
      this.px(this.last.x, this.last.y);
      W.render();
    },
    px(x, y) {
      for (const q of W.symPoints({ x: x + 0.5, y: y + 0.5 })) {
        const qx = Math.floor(q.x), qy = Math.floor(q.y);
        this.x.fillRect(qx, qy, 1, 1);
        this.s.bbox = W.growBox(this.s.bbox, qx, qy, 1);
      }
    },
    move(p) {
      if (!this.s) return;
      let x0 = this.last.x, y0 = this.last.y;
      const x1 = Math.floor(p.x), y1 = Math.floor(p.y);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        this.px(x0, y0);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
      this.last = { x: x1, y: y1 };
      W.render();
    },
    up() { if (this.s) { this.s = null; W.commitStroke('Pencil'); } },
    abort() { if (this.s) { this.s = null; W.cancelStroke(); } },
  });

  // Clone stamp: Ctrl+click picks the spot to copy from.
  add({
    id: 'clone', name: 'Clone stamp', key: 'K', icon: 'clone', brushCursor: true, options: ['size', 'hardness', 'opacity', 'sample'],
    tip: 'Ctrl+click (or Alt+click) to pick where to copy from, then paint.',
    down(p) {
      if (p.ctrl || p.alt) { this.src = { x: p.x, y: p.y }; this.offset = null; W.toast('Copy point set. Now paint somewhere else.'); W.renderOverlay(); return; }
      if (!this.src) { W.toast('Ctrl+click first to pick where to copy from.'); return; }
      this.s = W.beginStroke({ opacity: W.opts.opacity / 100 });
      if (!this.s) return;
      if (!this.offset) this.offset = { x: this.src.x - p.x, y: this.src.y - p.y };
      this.source = W.opts.sample === 'image' ? W.flatten() : this.s.token.copy;
      this.mask = W.scratch('clonemask', doc.w, doc.h);
      this.s.carry = 0;
      this.last = p;
      this.dabAt(p);
      this.update();
    },
    dabAt(p) {
      dab(this.mask.getContext('2d'), this.s, p.x, p.y, sizeAt(p), W.opts.hardness / 100, [255, 255, 255], true);
    },
    update() {
      const x = this.s.canvas.getContext('2d');
      x.clearRect(0, 0, doc.w, doc.h);
      x.drawImage(this.source, -this.offset.x, -this.offset.y);
      x.globalCompositeOperation = 'destination-in';
      x.drawImage(this.mask, 0, 0);
      x.globalCompositeOperation = 'source-over';
      W.render();
    },
    move(p) {
      if (!this.s) return;
      walk(this.s, this.last, p, (q) => sizeAt(q) * 0.12, (q) => this.dabAt(q));
      this.last = p;
      this.update();
    },
    up() { if (this.s) { this.s = null; W.commitStroke('Clone stamp'); } },
    abort() { if (this.s) { this.s = null; W.cancelStroke(); } },
    overlay(ctx) {
      if (!this.src) return;
      let at = this.src;
      if (this.s && this.offset && this.last) at = { x: this.last.x + this.offset.x, y: this.last.y + this.offset.y };
      const q = W.toScreen(at.x, at.y);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(q.x - 8, q.y); ctx.lineTo(q.x + 8, q.y); ctx.moveTo(q.x, q.y - 8); ctx.lineTo(q.x, q.y + 8); ctx.stroke();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.stroke();
    },
  });

  // Recolor: swaps the secondary color for the primary color under the brush.
  add({
    id: 'recolor', name: 'Recolor', key: 'R', icon: 'recolor', brushCursor: true, options: ['size', 'tolerance'],
    tip: 'Paints over pixels that match the secondary color, changing them to the primary color.',
    down(p) {
      const l = W.activeLayer();
      if (!l) return;
      this.tok = W.beginPixels(l);
      this.box = null;
      this.ctx = l.canvas.getContext('2d');
      this.from = p.button === 2 ? W.colors.primary : W.colors.secondary;
      this.to = p.button === 2 ? W.colors.secondary : W.colors.primary;
      this.st = { carry: 0 };
      this.last = p;
      this.at(p);
      W.render();
    },
    at(p) {
      const r = W.opts.size / 2, tol = (W.opts.tolerance / 100) ** 2 * 3 * 255 * 255;
      const rect = W.clipRect({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 });
      if (!rect) return;
      const img = this.ctx.getImageData(rect.x, rect.y, rect.w, rect.h), d = img.data, bits = doc.selection?.bits;
      const [fr, fg, fb] = this.from, [tr, tg, tb] = this.to;
      for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) {
        const gx = rect.x + x, gy = rect.y + y;
        if ((gx + 0.5 - p.x) ** 2 + (gy + 0.5 - p.y) ** 2 > r * r) continue;
        if (bits && !bits[gy * doc.w + gx]) continue;
        const i = (y * rect.w + x) * 4;
        if ((d[i] - fr) ** 2 + (d[i + 1] - fg) ** 2 + (d[i + 2] - fb) ** 2 <= tol) { d[i] = tr; d[i + 1] = tg; d[i + 2] = tb; }
      }
      this.ctx.putImageData(img, rect.x, rect.y);
      this.box = W.unionBox(this.box, rect);
    },
    move(p) {
      if (!this.tok) return;
      walk(this.st, this.last, p, () => Math.max(1, W.opts.size * 0.25), (q) => this.at(q));
      this.last = p;
      W.render();
    },
    up() {
      if (!this.tok) return;
      const tok = this.tok;
      this.tok = null;
      if (this.box) W.endPixels('Recolor', tok, this.box);
    },
    abort() {
      if (!this.tok) return;
      const l = W.layerById(this.tok.id);
      if (l) { this.ctx.clearRect(0, 0, doc.w, doc.h); this.ctx.drawImage(this.tok.copy, 0, 0); }
      this.tok = null;
      W.render();
    },
  });

  // ---------------------------------------------------------------- push (smudge) and liquify
  // Both change the layer's pixels in place, like Recolor, so undo records just the touched area.
  // Soft round weights, 1 in the middle fading to 0 at the edge.
  function weights(size, hard) {
    const d = Math.max(2, Math.ceil(size)), r = size / 2, m = d / 2, h = Math.min(hard, 0.95), w = new Float32Array(d * d);
    for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) {
      const t = Math.hypot(x + 0.5 - m, y + 0.5 - m) / r;
      if (t >= 1) continue;
      const f = t <= h ? 1 : 1 - (t - h) / (1 - h);
      w[y * d + x] = f * f * (3 - 2 * f);
    }
    return { d, w };
  }
  function pixelTool(def) {
    return add({
      brushCursor: true,
      ...def,
      down(p) {
        const l = W.activeLayer();
        if (!l) return;
        if (!l.visible) { W.toast('This layer is hidden. Show it first.'); return; }
        this.tok = W.beginPixels(l);
        this.ctx = l.canvas.getContext('2d', { willReadFrequently: true });
        this.box = null;
        this.st = { carry: 0 };
        this.last = p;
        this.start(p);
        W.render();
      },
      move(p) {
        if (!this.tok) return;
        this.step(p);
        this.last = p;
        W.render();
      },
      up() {
        if (!this.tok) return;
        this.stop?.();
        const tok = this.tok;
        this.tok = null;
        if (this.box) W.endPixels(def.name, tok, this.box);
        W.render();
      },
      abort() {
        if (!this.tok) return;
        this.stop?.();
        if (W.layerById(this.tok.id)) { this.ctx.clearRect(0, 0, doc.w, doc.h); this.ctx.drawImage(this.tok.copy, 0, 0); }
        this.tok = null;
        W.render();
      },
      deactivate() { if (this.tok) this.up(); },
    });
  }

  // Push: drags the colors under the brush along, like a finger through wet paint.
  pixelTool({
    id: 'smudge', name: 'Push', key: 'U', icon: 'smudge', options: ['size', 'hardness', 'strength'],
    tip: 'Drag to push and smear the colors along, like a finger in wet paint. Strength sets how far it smears.',
    start(p) {
      const k = weights(W.opts.size, W.opts.hardness / 100);
      this.k = k;
      this.carry = null;
      this.at(p);
    },
    spacing() { return Math.max(1, W.opts.size * 0.04); },
    step(p) { walk(this.st, this.last, p, () => this.spacing(), (q) => this.at(q)); },
    at(p) {
      const { d, w } = this.k, x0 = Math.round(p.x - d / 2), y0 = Math.round(p.y - d / 2);
      const img = this.ctx.getImageData(x0, y0, d, d), px = img.data, bits = doc.selection?.bits;
      // How much of the carried paint survives each dab. Dabs are spaced by brush size, so the smear length grows with the brush.
      const keep = 0.3 + 0.6 * (W.opts.strength / 100);
      if (!this.carry) {
        // First touch: pick up the paint under the brush (stored premultiplied, so see-through areas smear right).
        this.carry = new Float32Array(d * d * 4);
        for (let i = 0; i < d * d; i++) {
          const k = i * 4, a = px[k + 3] / 255;
          this.carry[k] = px[k] * a; this.carry[k + 1] = px[k + 1] * a; this.carry[k + 2] = px[k + 2] * a; this.carry[k + 3] = px[k + 3];
        }
        return;
      }
      const c = this.carry;
      let any = false;
      for (let y = 0; y < d; y++) {
        const gy = y0 + y;
        if (gy < 0 || gy >= doc.h) continue;
        for (let x = 0; x < d; x++) {
          const gx = x0 + x, i = y * d + x, wt = w[i];
          if (!wt || gx < 0 || gx >= doc.w) continue;
          if (bits && !bits[gy * doc.w + gx]) continue;
          const k = i * 4, la = px[k + 3] / 255;
          const lr = px[k] * la, lg = px[k + 1] * la, lb = px[k + 2] * la, lA = px[k + 3];
          const t = wt * keep;
          const nr = lr + (c[k] - lr) * t, ng = lg + (c[k + 1] - lg) * t, nb = lb + (c[k + 2] - lb) * t, nA = lA + (c[k + 3] - lA) * t;
          if (nA > 0.5) { const ia = 255 / nA; px[k] = nr * ia; px[k + 1] = ng * ia; px[k + 2] = nb * ia; } else { px[k] = px[k + 1] = px[k + 2] = 0; }
          px[k + 3] = nA;
          // The finger now holds the mixed color, so it keeps picking up what it passes and long strokes fade out.
          c[k] = nr; c[k + 1] = ng; c[k + 2] = nb; c[k + 3] = nA;
          any = true;
        }
      }
      if (!any) return;
      this.ctx.putImageData(img, x0, y0);
      this.box = W.unionBox(this.box, W.clipRect({ x: x0, y: y0, w: d, h: d }));
    },
  });

  // Liquify: bends the picture like it's made of putty. Push drags it, twirl spins it, pinch and bloat shrink or puff it up.
  // Each stroke keeps a map of how far every pixel has moved and redraws from the untouched picture,
  // so holding still on Twirl or Pinch keeps the picture sharp instead of blurring it again and again.
  W.LIQUIFY = [['push', 'Push'], ['twirl', 'Twirl'], ['pinch', 'Pinch'], ['bloat', 'Bloat']];
  pixelTool({
    id: 'liquify', name: 'Liquify', key: 'Q', icon: 'liquify', options: ['size', 'strength', 'liqMode'],
    tip: 'Push drags the picture around. Twirl, Pinch and Bloat work while you hold the mouse down. Right-click or Alt does the opposite.',
    start(p) {
      this.rev = p.button === 2 || p.alt;
      this.orig = this.tok.copy.getContext('2d').getImageData(0, 0, doc.w, doc.h).data;
      this.fx = new Float32Array(doc.w * doc.h);
      this.fy = new Float32Array(doc.w * doc.h);
      if (W.opts.liqMode === 'push') return;
      this.warp(p, null);
      let t0 = performance.now();
      const tick = (now) => {
        if (!this.tok) return;
        const dt = Math.min(3, (now - t0) / 16.7);
        t0 = now;
        this.warp(this.last, null, dt);
        W.render();
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    },
    stop() { cancelAnimationFrame(this.raf); this.raf = 0; this.orig = this.fx = this.fy = null; },
    step(p) {
      if (W.opts.liqMode !== 'push') return;
      let prev = this.last;
      walk(this.st, this.last, p, () => Math.max(1, W.opts.size * 0.06), (q) => {
        this.warp(q, { x: q.x - prev.x, y: q.y - prev.y });
        prev = q;
      });
    },
    warp(c, delta, dt = 1) {
      const r = W.opts.size / 2, s = W.opts.strength / 100, mode = W.opts.liqMode;
      if (mode === 'push' && (!delta || (!delta.x && !delta.y))) return;
      const R = W.clipRect({ x: Math.floor(c.x - r), y: Math.floor(c.y - r), w: Math.ceil(r * 2) + 2, h: Math.ceil(r * 2) + 2 });
      if (!R) return;
      const w = doc.w, h = doc.h, fx = this.fx, fy = this.fy, src = this.orig;
      const bits = doc.selection?.bits, rr = r * r, sgn = this.rev ? -1 : 1;
      // Smooth (bilinear) read of the movement map at a point.
      const lerpField = (x, y, out) => {
        x = Math.min(w - 1, Math.max(0, x - 0.5)); y = Math.min(h - 1, Math.max(0, y - 0.5));
        const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = x - x0, ty = y - y0;
        const a = y0 * w + x0, b = y0 * w + x1, cc = y1 * w + x0, d = y1 * w + x1;
        out[0] = (fx[a] * (1 - tx) + fx[b] * tx) * (1 - ty) + (fx[cc] * (1 - tx) + fx[d] * tx) * ty;
        out[1] = (fy[a] * (1 - tx) + fy[b] * tx) * (1 - ty) + (fy[cc] * (1 - tx) + fy[d] * tx) * ty;
      };
      // First work out the new movement for every pixel in the brush, then write it, so reads don't see half-updated values.
      const nx = new Float32Array(R.w * R.h), ny = new Float32Array(R.w * R.h), hit = new Uint8Array(R.w * R.h), tmp = [0, 0];
      let any = false;
      for (let y = 0; y < R.h; y++) {
        const gy = R.y + y, py = gy + 0.5 - c.y;
        for (let x = 0; x < R.w; x++) {
          const gx = R.x + x, px = gx + 0.5 - c.x, d2 = px * px + py * py;
          if (d2 >= rr) continue;
          if (bits && !bits[gy * w + gx]) continue;
          let f = 1 - d2 / rr;
          f = f * f;
          let vx, vy;
          if (mode === 'push') {
            const k = f * (0.3 + 0.7 * s);
            vx = -delta.x * k; vy = -delta.y * k;
          } else if (mode === 'twirl') {
            const a = -sgn * f * (0.01 + 0.07 * s) * dt, cs = Math.cos(a), sn = Math.sin(a);
            vx = px * cs - py * sn - px; vy = px * sn + py * cs - py;
          } else {
            const grow = (mode === 'pinch' ? 1 : -1) * sgn * f * (0.004 + 0.03 * s) * dt;
            vx = px * grow; vy = py * grow;
          }
          lerpField(gx + 0.5 + vx, gy + 0.5 + vy, tmp);
          const i = y * R.w + x;
          nx[i] = vx + tmp[0]; ny[i] = vy + tmp[1]; hit[i] = 1;
          any = true;
        }
      }
      if (!any) return;
      const out = this.ctx.getImageData(R.x, R.y, R.w, R.h), o = out.data;
      for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
        const i = y * R.w + x;
        if (!hit[i]) continue;
        const gx = R.x + x, gy = R.y + y, j = gy * w + gx;
        fx[j] = nx[i]; fy[j] = ny[i];
        // Read the untouched picture at the moved spot, premultiplied so see-through edges stay clean.
        let sx = Math.min(w - 1, Math.max(0, gx + nx[i])), sy = Math.min(h - 1, Math.max(0, gy + ny[i]));
        const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = sx - x0, ty = sy - y0;
        let R2 = 0, G = 0, B = 0, A = 0;
        const acc = (ax, ay, wt) => {
          if (!wt) return;
          const k = (ay * w + ax) * 4, a = src[k + 3] * wt;
          R2 += src[k] * a; G += src[k + 1] * a; B += src[k + 2] * a; A += a;
        };
        acc(x0, y0, (1 - tx) * (1 - ty)); acc(x1, y0, tx * (1 - ty)); acc(x0, y1, (1 - tx) * ty); acc(x1, y1, tx * ty);
        const k = i * 4;
        if (A > 0.01) { o[k] = R2 / A; o[k + 1] = G / A; o[k + 2] = B / A; } else { o[k] = o[k + 1] = o[k + 2] = 0; }
        o[k + 3] = A;
      }
      this.ctx.putImageData(out, R.x, R.y);
      this.box = W.unionBox(this.box, R);
    },
  });

  // ---------------------------------------------------------------- flood fill and magic wand
  function sampleData() {
    const src = W.opts.sample === 'image' ? W.flatten() : W.activeLayer().canvas;
    return src.getContext('2d').getImageData(0, 0, doc.w, doc.h).data;
  }
  // Returns { region: Uint8Array, box } of pixels similar to the one at (px, py).
  W.floodRegion = (data, px, py, tolPct, contiguous) => {
    const w = doc.w, h = doc.h;
    px = Math.floor(px); py = Math.floor(py);
    if (px < 0 || py < 0 || px >= w || py >= h) return null;
    const i0 = (py * w + px) * 4;
    const r0 = data[i0], g0 = data[i0 + 1], b0 = data[i0 + 2], a0 = data[i0 + 3];
    const tol = (tolPct / 100) ** 2 * 4 * 255 * 255;
    const near = (i) => {
      const k = i * 4;
      const dr = data[k] - r0, dg = data[k + 1] - g0, db = data[k + 2] - b0, da = data[k + 3] - a0;
      return dr * dr + dg * dg + db * db + da * da <= tol;
    };
    const region = new Uint8Array(w * h);
    let minX = px, maxX = px, minY = py, maxY = py;
    if (!contiguous) {
      for (let i = 0; i < w * h; i++) if (near(i)) {
        region[i] = 1;
        const x = i % w, y = (i / w) | 0;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    } else {
      const stack = [px, py];
      while (stack.length) {
        const y = stack.pop(), x = stack.pop();
        let lx = x;
        while (lx >= 0 && !region[y * w + lx] && near(y * w + lx)) lx--;
        lx++;
        let rx = x;
        while (rx < w && !region[y * w + rx] && near(y * w + rx)) rx++;
        rx--;
        if (rx < lx) continue;
        for (let i = lx; i <= rx; i++) region[y * w + i] = 1;
        if (lx < minX) minX = lx; if (rx > maxX) maxX = rx; if (y < minY) minY = y; if (y > maxY) maxY = y;
        for (const ny of [y - 1, y + 1]) {
          if (ny < 0 || ny >= h) continue;
          let inRun = false;
          for (let i = lx; i <= rx; i++) {
            const ok = !region[ny * w + i] && near(ny * w + i);
            if (ok && !inRun) { stack.push(i, ny); inRun = true; } else if (!ok) inRun = false;
          }
        }
      }
    }
    return { region, box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
  };
  function regionCanvas(region, rgba) {
    const c = W.newCanvas(doc.w, doc.h), x = c.getContext('2d');
    const img = x.createImageData(doc.w, doc.h), d = img.data;
    for (let i = 0; i < region.length; i++) if (region[i]) { const k = i * 4; d[k] = rgba[0]; d[k + 1] = rgba[1]; d[k + 2] = rgba[2]; d[k + 3] = 255; }
    x.putImageData(img, 0, 0);
    return c;
  }
  add({
    id: 'fill', name: 'Paint bucket', key: 'F', icon: 'fill', options: ['flood', 'tolerance', 'sample', 'opacity'],
    tip: 'Click to fill an area with the primary color. Right-click uses the secondary color.',
    down(p) {
      const col = pick(p);
      const r = W.floodRegion(sampleData(), p.x, p.y, W.opts.tolerance, W.opts.flood === 'contiguous');
      if (!r) return;
      const s = W.beginStroke({ opacity: col[3] * (W.opts.opacity / 100) });
      s.canvas.getContext('2d').drawImage(regionCanvas(r.region, col), 0, 0);
      s.bbox = r.box;
      W.commitStroke('Fill');
    },
  });
  add({
    id: 'wand', name: 'Magic wand', key: 'W', icon: 'wand', options: ['selMode', 'flood', 'tolerance', 'sample'],
    tip: 'Click to select similar colors. Ctrl adds, Alt subtracts.',
    down(p) {
      const r = W.floodRegion(sampleData(), p.x, p.y, W.opts.tolerance, W.opts.flood === 'contiguous');
      if (!r) return;
      W.setSelection('Magic wand', W.combineSelection(regionCanvas(r.region, [255, 255, 255]), W.selModeFor(p)));
    },
  });

  // ---------------------------------------------------------------- selection shapes
  function selectTool(def) {
    return add({
      options: ['selMode'],
      ...def,
      down(p) { this.a = p; this.b = p; this.pts = [p]; this.mode = W.selModeFor(p); W.renderOverlay(); },
      move(p) {
        if (!this.a) return;
        this.b = p;
        if (def.id === 'lasso') this.pts.push(p);
        W.renderOverlay();
        W.emit('status');
      },
      rect() {
        let { a, b } = this;
        let w = b.x - a.x, h = b.y - a.y;
        if (b.shift && def.id !== 'lasso') { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
        const x0 = Math.round(Math.min(a.x, a.x + w)), y0 = Math.round(Math.min(a.y, a.y + h));
        const x1 = Math.round(Math.max(a.x, a.x + w)), y1 = Math.round(Math.max(a.y, a.y + h));
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      },
      up(p) {
        if (!this.a) return;
        this.b = p;
        const r = this.rect();
        const a = this.a;
        this.a = null;
        const tiny = def.id === 'lasso' ? this.pts.length < 3 : r.w < 1 || r.h < 1;
        if (tiny) {
          if (this.mode === 'replace' && Math.hypot(p.x - a.x, p.y - a.y) < 3) W.deselect();
          W.renderOverlay();
          return;
        }
        const m = W.newCanvas(doc.w, doc.h), x = m.getContext('2d');
        x.fillStyle = '#fff';
        x.beginPath();
        this.shape(x, r);
        x.fill();
        W.setSelection(def.name, W.combineSelection(m, this.mode));
      },
      abort() { this.a = null; W.renderOverlay(); },
      overlay(ctx) {
        if (!this.a) return;
        const v = W.view;
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.scale(v.zoom, v.zoom);
        ctx.beginPath();
        this.shape(ctx, this.rect());
        ctx.restore();
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(0,0,0,.8)';
        ctx.stroke();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(120,160,255,.12)';
        ctx.fill();
      },
      statusText() { if (!this.a) return ''; const r = this.rect(); return `${r.w} × ${r.h}`; },
    });
  }
  selectTool({ id: 'rectsel', name: 'Rectangle select', key: 'S', icon: 'rectsel', tip: 'Drag to select. Shift for a square. Ctrl adds, Alt subtracts. Click to deselect.', shape: (x, r) => x.rect(r.x, r.y, r.w, r.h) });
  selectTool({ id: 'ellsel', name: 'Ellipse select', key: 'S', icon: 'ellsel', tip: 'Drag to select an oval. Shift for a circle. Ctrl adds, Alt subtracts.', shape: (x, r) => x.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.max(0.5, r.w / 2), Math.max(0.5, r.h / 2), 0, 0, Math.PI * 2) });
  selectTool({
    id: 'lasso', name: 'Lasso select', key: 'S', icon: 'lasso', tip: 'Draw around what you want to select. Ctrl adds, Alt subtracts.',
    shape(x) { const pts = this.pts; x.moveTo(pts[0].x, pts[0].y); for (const q of pts) x.lineTo(q.x, q.y); x.closePath(); },
  });

  // ---------------------------------------------------------------- move pixels / move selection
  const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  function transformTool(def) {
    const pixels = def.pixels;
    return add({
      options: [],
      ...def,
      matrix(f = this.f) {
        const b = f.bounds, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        return new DOMMatrix().translate(cx + f.dx, cy + f.dy).rotate(f.angle).scale(f.sx, f.sy).translate(-cx, -cy);
      },
      identity(f = this.f) { return !f || (f.dx === 0 && f.dy === 0 && f.angle === 0 && f.sx === 1 && f.sy === 1); },
      start() {
        const sel = doc.selection;
        if (!pixels) {
          if (!sel) return false;
          this.f = { sel, bounds: sel.bounds, dx: 0, dy: 0, angle: 0, sx: 1, sy: 1 };
          return true;
        }
        const l = W.activeLayer();
        if (!l) return false;
        const tok = W.beginPixels(l);
        const lift = W.newCanvas(doc.w, doc.h), lx = lift.getContext('2d');
        lx.drawImage(l.canvas, 0, 0);
        const ctx = l.canvas.getContext('2d');
        if (sel) {
          lx.globalCompositeOperation = 'destination-in';
          lx.drawImage(sel.mask, 0, 0);
          ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.drawImage(sel.mask, 0, 0); ctx.restore();
        } else ctx.clearRect(0, 0, doc.w, doc.h);
        this.f = { tok, lift, sel, bounds: sel ? sel.bounds : W.fullRect(), dx: 0, dy: 0, angle: 0, sx: 1, sy: 1 };
        W.stroke = { id: l.id, canvas: W.scratch('float', doc.w, doc.h), mode: 'over', opacity: 1, noClip: true, bbox: W.fullRect() };
        this.paint();
        return true;
      },
      floatPaste(img, x, y) {
        W.finishTool();
        const l = W.activeLayer();
        const tok = W.beginPixels(l);
        const lift = W.newCanvas(doc.w, doc.h);
        lift.getContext('2d').drawImage(img, x, y);
        const sel = W.rectSelection({ x, y, w: Math.min(img.width, doc.w), h: Math.min(img.height, doc.h) });
        this.f = { tok, lift, sel, bounds: { x, y, w: img.width, h: img.height }, dx: 0, dy: 0, angle: 0, sx: 1, sy: 1, paste: true };
        doc.selection = sel;
        W.stroke = { id: l.id, canvas: W.scratch('float', doc.w, doc.h), mode: 'over', opacity: 1, noClip: true, bbox: W.fullRect() };
        this.paint();
      },
      paint() {
        const f = this.f;
        if (pixels && W.stroke) {
          const x = W.stroke.canvas.getContext('2d');
          x.setTransform(1, 0, 0, 1, 0, 0);
          x.clearRect(0, 0, doc.w, doc.h);
          const m = this.matrix();
          x.setTransform(m);
          x.imageSmoothingEnabled = !this.identity();
          x.imageSmoothingQuality = 'high';
          x.drawImage(f.lift, 0, 0);
          x.setTransform(1, 0, 0, 1, 0, 0);
        }
        W.selPreview = f.sel || null;
        W.selMatrix = this.identity() ? null : this.matrix();
        if (!f.sel) W.selPreview = undefined;
        W.render();
      },
      handlePoints() {
        const f = this.f, b = f.bounds, m = this.matrix();
        return HANDLES.map(([hx, hy]) => {
          const q = m.transformPoint(new DOMPoint(b.x + b.w / 2 + (hx * b.w) / 2, b.y + b.h / 2 + (hy * b.h) / 2));
          return { hx, hy, s: W.toScreen(q.x, q.y) };
        });
      },
      hit(p) {
        if (!this.f) return doc.selection || pixels ? 'move' : null;
        for (const h of this.handlePoints()) if (Math.hypot(h.s.x - p.sx, h.s.y - p.sy) <= 9) return h;
        const inv = this.matrix().inverse(), q = inv.transformPoint(new DOMPoint(p.x, p.y)), b = this.f.bounds;
        return q.x >= b.x && q.y >= b.y && q.x <= b.x + b.w && q.y <= b.y + b.h ? 'move' : 'rotate';
      },
      cursorAt(p) {
        const h = this.hit(p);
        if (!h) return 'default';
        if (h === 'move') return 'move';
        if (h === 'rotate') return 'alias';
        return (h.hx === 0 ? 'ns' : h.hy === 0 ? 'ew' : h.hx === h.hy ? 'nwse' : 'nesw') + '-resize';
      },
      down(p) {
        let h = this.hit(p);
        if (!this.f) {
          if (!this.start()) { W.toast(pixels ? 'Nothing to move on this layer.' : 'Select something first.'); return; }
          h = p.button === 2 ? 'rotate' : 'move';
        }
        if (p.button === 2) h = 'rotate';
        const f = this.f;
        const b = f.bounds;
        this.drag = { h, p0: p, f0: { ...f }, c: { x: b.x + b.w / 2 + f.dx, y: b.y + b.h / 2 + f.dy } };
      },
      move(p) {
        const d = this.drag;
        if (!d) return;
        const f = this.f, f0 = d.f0;
        if (d.h === 'move') {
          f.dx = f0.dx + (p.x - d.p0.x);
          f.dy = f0.dy + (p.y - d.p0.y);
          if (pixels && f.angle === 0 && f.sx === 1 && f.sy === 1) { f.dx = Math.round(f.dx); f.dy = Math.round(f.dy); }
        } else if (d.h === 'rotate') {
          const a0 = Math.atan2(d.p0.y - d.c.y, d.p0.x - d.c.x), a1 = Math.atan2(p.y - d.c.y, p.x - d.c.x);
          let a = f0.angle + ((a1 - a0) * 180) / Math.PI;
          if (p.shift) a = Math.round(a / 15) * 15;
          f.angle = a;
        } else {
          const rot = new DOMMatrix().rotate(-f.angle);
          const q = rot.transformPoint(new DOMPoint(p.x - d.c.x, p.y - d.c.y));
          const b = f.bounds;
          if (d.h.hx) f.sx = Math.max(0.01, Math.abs(q.x) / (b.w / 2)) * (f0.sx < 0 ? -1 : 1);
          if (d.h.hy) f.sy = Math.max(0.01, Math.abs(q.y) / (b.h / 2)) * (f0.sy < 0 ? -1 : 1);
          if (p.shift && d.h.hx && d.h.hy) { const s = Math.max(Math.abs(f.sx), Math.abs(f.sy)); f.sx = s; f.sy = s; }
        }
        this.paint();
        W.emit('status');
      },
      up() { this.drag = null; },
      abort() {
        if (this.drag) { Object.assign(this.f, this.drag.f0); this.drag = null; this.paint(); }
      },
      commit() {
        const f = this.f;
        if (!f) return;
        this.f = null;
        this.drag = null;
        W.selPreview = undefined;
        W.selMatrix = null;
        const changed = !this.identity(f);
        let selAfter = f.sel;
        if (f.sel && changed) {
          const m = W.newCanvas(doc.w, doc.h), x = m.getContext('2d');
          x.setTransform(this.matrix(f));
          x.imageSmoothingEnabled = true;
          x.drawImage(f.sel.mask, 0, 0);
          selAfter = W.makeSelection(m);
        }
        if (!pixels) {
          if (changed) W.setSelection('Move selection', selAfter);
          W.render();
          return;
        }
        const l = W.layerById(f.tok.id);
        if (!changed && !f.paste) {
          if (l) { const c = l.canvas.getContext('2d'); c.clearRect(0, 0, doc.w, doc.h); c.drawImage(f.tok.copy, 0, 0); }
          W.stroke = null;
          W.render();
          return;
        }
        if (l) W.applyStroke(l.canvas.getContext('2d'), W.stroke);
        W.stroke = null;
        W.endPixels(f.paste ? 'Paste' : 'Move selected pixels', f.tok, W.fullRect(), selAfter);
        W.emit('layers');
      },
      cancel() {
        const f = this.f;
        if (!f) return false;
        this.f = null;
        this.drag = null;
        W.selPreview = undefined;
        W.selMatrix = null;
        if (pixels) {
          const l = W.layerById(f.tok.id);
          if (l) { const c = l.canvas.getContext('2d'); c.clearRect(0, 0, doc.w, doc.h); c.drawImage(f.tok.copy, 0, 0); }
          doc.selection = f.tok.selBefore;
          W.stroke = null;
        }
        W.render();
        return true;
      },
      deactivate() { this.commit(); },
      overlay(ctx) {
        if (!this.f) return;
        const pts = this.handlePoints();
        ctx.beginPath();
        const c = [pts[0], pts[2], pts[4], pts[6]];
        ctx.moveTo(c[0].s.x, c[0].s.y);
        for (const q of c.slice(1)) ctx.lineTo(q.s.x, q.s.y);
        ctx.closePath();
        ctx.strokeStyle = 'rgba(255,255,255,.7)';
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        for (const h of pts) {
          ctx.beginPath();
          ctx.arc(h.s.x, h.s.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#fff';
          ctx.fill();
          ctx.strokeStyle = '#1a1a1f';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      },
      statusText() {
        if (!this.f) return '';
        const f = this.f;
        return `Offset ${Math.round(f.dx)}, ${Math.round(f.dy)} · ${Math.round(f.angle)}° · ${Math.round(Math.abs(f.sx) * 100)}% × ${Math.round(Math.abs(f.sy) * 100)}%`;
      },
    });
  }
  transformTool({ id: 'move', name: 'Move selected pixels', key: 'V', icon: 'move', pixels: true, tip: 'Drag to move. Drag the dots to resize, drag outside to rotate (Shift snaps). Enter to finish.' });
  transformTool({ id: 'movesel', name: 'Move selection', key: 'M', icon: 'movesel', pixels: false, tip: 'Moves, resizes or rotates the selection outline only. Enter to finish.' });

  // ---------------------------------------------------------------- view tools
  add({
    id: 'zoom', name: 'Zoom', key: 'Z', icon: 'zoom', options: [], cursor: 'zoom-in', tip: 'Click to zoom in, right-click to zoom out, or drag a box to zoom to it.',
    down(p) { this.a = p; this.b = p; this.btn = p.button; },
    move(p) { if (this.a) { this.b = p; W.renderOverlay(); } },
    up(p) {
      if (!this.a) return;
      const a = this.a;
      this.a = null;
      if (Math.hypot(p.sx - a.sx, p.sy - a.sy) > 6 && this.btn !== 2) {
        W.zoomToRect({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
      } else W.zoomStep(this.btn === 2 || p.alt ? -1 : 1, p.sx, p.sy);
      W.renderOverlay();
    },
    overlay(ctx) {
      if (!this.a) return;
      ctx.strokeStyle = '#fff';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(Math.min(this.a.sx, this.b.sx), Math.min(this.a.sy, this.b.sy), Math.abs(this.b.sx - this.a.sx), Math.abs(this.b.sy - this.a.sy));
      ctx.setLineDash([]);
    },
  });
  add({ id: 'hand', name: 'Pan', key: 'H', icon: 'hand', options: [], cursor: 'grab', tip: 'Drag to move around. Hold Space with any tool to pan too.', pan: true });

  // ---------------------------------------------------------------- color picker
  W.sampleColor = (x, y, src, size) => {
    const c = src === 'image' ? W.flatten() : W.activeLayer().canvas;
    const n = Number(size) || 1, h = (n - 1) / 2;
    const r = W.clipRect({ x: Math.floor(x) - h, y: Math.floor(y) - h, w: n, h: n });
    if (!r) return null;
    const d = c.getContext('2d').getImageData(r.x, r.y, r.w, r.h).data;
    let R = 0, G = 0, B = 0, A = 0;
    for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; R += d[i] * a; G += d[i + 1] * a; B += d[i + 2] * a; A += a; }
    const cnt = d.length / 4;
    if (!A) return [0, 0, 0, 0];
    return [Math.round(R / A), Math.round(G / A), Math.round(B / A), Math.round((A / cnt / 255) * 100) / 100];
  };
  add({
    id: 'picker', name: 'Color picker', key: 'I', icon: 'picker', options: ['sample', 'pickSize', 'pickAfter'], cursor: 'crosshair',
    tip: 'Click to pick the primary color, right-click for the secondary color.',
    down(p) { this.btn = p.button; this.take(p); },
    move(p) { if (this.btn !== undefined) this.take(p); },
    take(p) {
      const c = W.sampleColor(p.x, p.y, W.opts.sample, W.opts.pickSize);
      if (c) W.setColor(this.btn === 2 ? 'secondary' : 'primary', c);
    },
    up() {
      this.btn = undefined;
      if (W.opts.pickAfter === 'back' && W.prevTool && W.prevTool !== 'picker') W.setTool(W.prevTool);
    },
  });

  // ---------------------------------------------------------------- gradient
  add({
    id: 'gradient', name: 'Gradient', key: 'G', icon: 'gradient', options: ['gradType', 'gradMode'],
    tip: 'Drag to draw a gradient from the primary to the secondary color. Right-drag reverses it. Shift snaps the angle.',
    down(p) {
      this.a = p; this.b = p; this.rev = p.button === 2;
      this.s = W.beginStroke({ mode: W.opts.gradMode === 'alpha' ? 'alpha' : 'over' });
      if (this.s) this.s.bbox = W.fullRect();
    },
    move(p) {
      if (!this.s) return;
      let b = p;
      if (p.shift) {
        const a = Math.atan2(p.y - this.a.y, p.x - this.a.x), d = Math.hypot(p.x - this.a.x, p.y - this.a.y), s = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
        b = { ...p, x: this.a.x + Math.cos(s) * d, y: this.a.y + Math.sin(s) * d };
      }
      this.b = b;
      this.paint();
    },
    paint() {
      const x = this.s.canvas.getContext('2d'), a = this.a, b = this.b, o = W.opts;
      let c1, c2;
      if (o.gradMode === 'alpha') { c1 = 'rgba(0,0,0,1)'; c2 = 'rgba(0,0,0,0)'; }
      else { c1 = W.css(W.colors.primary); c2 = W.css(W.colors.secondary); }
      if (this.rev) [c1, c2] = [c2, c1];
      const d = Math.max(0.5, Math.hypot(b.x - a.x, b.y - a.y));
      let g;
      if (o.gradType === 'radial') { g = x.createRadialGradient(a.x, a.y, 0, a.x, a.y, d); g.addColorStop(0, c1); g.addColorStop(1, c2); }
      else if (o.gradType === 'conic' && x.createConicGradient) { g = x.createConicGradient(Math.atan2(b.y - a.y, b.x - a.x), a.x, a.y); g.addColorStop(0, c1); g.addColorStop(0.5, c2); g.addColorStop(1, c1); }
      else if (o.gradType === 'reflected') { g = x.createLinearGradient(2 * a.x - b.x, 2 * a.y - b.y, b.x, b.y); g.addColorStop(0, c2); g.addColorStop(0.5, c1); g.addColorStop(1, c2); }
      else { g = x.createLinearGradient(a.x, a.y, b.x, b.y); g.addColorStop(0, c1); g.addColorStop(1, c2); }
      x.clearRect(0, 0, doc.w, doc.h);
      x.fillStyle = g;
      x.fillRect(0, 0, doc.w, doc.h);
      W.render();
    },
    up() {
      if (!this.s) return;
      const moved = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y) > 1;
      this.s = null;
      if (moved) W.commitStroke('Gradient'); else W.cancelStroke();
      this.a = null;
      W.renderOverlay();
    },
    abort() { if (this.s) { this.s = null; this.a = null; W.cancelStroke(); } },
    overlay(ctx) {
      if (!this.s || !this.a) return;
      const a = W.toScreen(this.a.x, this.a.y), b = W.toScreen(this.b.x, this.b.y);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.5)';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      for (const q of [a, b]) { ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); }
    },
  });

  // Turn soft edges into hard pixels (for "Smooth edges" off).
  function harden(canvas, box) {
    const r = W.clipRect(box);
    if (!r) return;
    const x = canvas.getContext('2d'), img = x.getImageData(r.x, r.y, r.w, r.h), d = img.data;
    for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 128 ? 255 : 0;
    x.putImageData(img, r.x, r.y);
  }

  // ---------------------------------------------------------------- editable objects: lines, shapes, text
  // These stay editable (drag their dots) until you press Enter, pick another tool, or start a new one.
  function editableTool(def) {
    return add({
      ...def,
      down(p) {
        if (this.obj) {
          const h = this.hitHandle(p);
          if (h) { this.drag = { h, p0: p, o0: JSON.parse(JSON.stringify(this.obj)) }; return; }
          if (this.inside?.(p)) { this.drag = { h: 'move', p0: p, o0: JSON.parse(JSON.stringify(this.obj)) }; return; }
          this.commit();
        }
        if (!this.create(p)) return;
        this.s = W.beginStroke({ opacity: 1 });
        if (!this.s) { this.obj = null; return; }
        this.drag = { h: this.newHandle, p0: p, o0: JSON.parse(JSON.stringify(this.obj)), fresh: true };
        this.refresh();
      },
      move(p) {
        if (!this.drag) return;
        this.dragTo(this.drag, p);
        this.refresh();
        W.emit('status');
      },
      up() {
        if (!this.drag) return;
        const fresh = this.drag.fresh;
        this.drag = null;
        if (fresh && this.tooSmall?.()) { this.cancel(); }
      },
      refresh() {
        if (!this.obj || !this.s) return;
        const x = this.s.canvas.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.clearRect(0, 0, doc.w, doc.h);
        const box = this.paint(x);
        this.s.bbox = box;
        if (!W.opts.aa && box) harden(this.s.canvas, box);
        W.render();
      },
      hitHandle(p) {
        for (const h of this.handles()) { const q = W.toScreen(h.x, h.y); if (Math.hypot(q.x - p.sx, q.y - p.sy) <= 9) return h.id; }
        return null;
      },
      cursorAt(p) { if (this.obj && this.hitHandle(p)) return 'pointer'; if (this.obj && this.inside?.(p)) return 'move'; return def.cursor || 'crosshair'; },
      commit() {
        if (!this.obj) return;
        this.obj = null;
        this.drag = null;
        this.s = null;
        this.onEnd?.();
        W.commitStroke(def.name);
      },
      cancel() {
        if (!this.obj) return false;
        this.obj = null;
        this.drag = null;
        this.s = null;
        this.onEnd?.();
        W.cancelStroke();
        return true;
      },
      abort() { if (this.drag?.fresh) this.cancel(); else if (this.drag) { this.obj = this.drag.o0; this.drag = null; this.refresh(); } },
      deactivate() { this.commit(); },
      overlay(ctx) {
        if (!this.obj) return;
        this.guide?.(ctx);
        for (const h of this.handles()) {
          const q = W.toScreen(h.x, h.y);
          ctx.beginPath();
          if (h.round) ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); else ctx.rect(q.x - 4.5, q.y - 4.5, 9, 9);
          ctx.fillStyle = h.round ? 'rgba(255,255,255,.9)' : '#fff';
          ctx.fill();
          ctx.strokeStyle = '#1a1a1f';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      },
    });
  }
  const snap15 = (a, p) => {
    const ang = Math.atan2(p.y - a.y, p.x - a.x), d = Math.hypot(p.x - a.x, p.y - a.y), s = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
    return { x: a.x + Math.cos(s) * d, y: a.y + Math.sin(s) * d };
  };
  function dashFor(w) { const o = W.opts.dash; return o === 'dash' ? [w * 3, w * 2] : o === 'dot' ? [0.01, w * 2] : []; }

  editableTool({
    id: 'line', name: 'Line / curve', key: 'L', icon: 'line', options: ['lineWidth', 'arrow', 'dash', 'aa'],
    tip: 'Drag to draw a line. Drag the round dots to bend it into a curve. Enter to finish, Esc to cancel.',
    newHandle: 'b',
    create(p) { const a = { x: p.x, y: p.y }; this.obj = { a, b: { ...a }, c1: { ...a }, c2: { ...a }, curved: false, color: pick(p) }; return true; },
    tooSmall() { const o = this.obj; return o && Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) < 1; },
    dragTo(d, p) {
      const o = this.obj, o0 = d.o0;
      if (d.h === 'move') {
        const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
        for (const k of ['a', 'b', 'c1', 'c2']) { o[k].x = o0[k].x + dx; o[k].y = o0[k].y + dy; }
        return;
      }
      if (d.h === 'a' || d.h === 'b') {
        const other = d.h === 'a' ? o.b : o.a;
        const q = p.shift ? snap15(other, p) : p;
        o[d.h] = { x: q.x, y: q.y };
        if (!o.curved) this.straight();
      } else { o[d.h] = { x: p.x, y: p.y }; o.curved = true; }
    },
    straight() {
      const o = this.obj;
      o.c1 = { x: o.a.x + (o.b.x - o.a.x) / 3, y: o.a.y + (o.b.y - o.a.y) / 3 };
      o.c2 = { x: o.a.x + ((o.b.x - o.a.x) * 2) / 3, y: o.a.y + ((o.b.y - o.a.y) * 2) / 3 };
    },
    handles() {
      const o = this.obj;
      return [{ id: 'a', ...o.a }, { id: 'b', ...o.b }, { id: 'c1', ...o.c1, round: true }, { id: 'c2', ...o.c2, round: true }];
    },
    paint(x) {
      const o = this.obj, w = W.opts.lineWidth, col = W.css(o.color);
      x.strokeStyle = col;
      x.fillStyle = col;
      x.lineWidth = w;
      x.lineCap = 'round';
      x.lineJoin = 'round';
      x.setLineDash(dashFor(w));
      x.beginPath();
      x.moveTo(o.a.x, o.a.y);
      x.bezierCurveTo(o.c1.x, o.c1.y, o.c2.x, o.c2.y, o.b.x, o.b.y);
      x.stroke();
      x.setLineDash([]);
      const head = (tip, from) => {
        let ang = Math.atan2(tip.y - from.y, tip.x - from.x);
        if (tip.x === from.x && tip.y === from.y) ang = Math.atan2(o.b.y - o.a.y, o.b.x - o.a.x);
        const L = Math.max(8, w * 3.2), s = 0.45;
        x.beginPath();
        x.moveTo(tip.x + Math.cos(ang) * w * 0.6, tip.y + Math.sin(ang) * w * 0.6);
        x.lineTo(tip.x - Math.cos(ang - s) * L, tip.y - Math.sin(ang - s) * L);
        x.lineTo(tip.x - Math.cos(ang + s) * L, tip.y - Math.sin(ang + s) * L);
        x.closePath();
        x.fill();
      };
      if (W.opts.arrow !== 'none') head(o.b, o.c2);
      if (W.opts.arrow === 'both') head(o.a, o.c1);
      const pad = w * 4 + 4;
      const xs = [o.a.x, o.b.x, o.c1.x, o.c2.x], ys = [o.a.y, o.b.y, o.c1.y, o.c2.y];
      const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
      return { x: x0, y: y0, w: Math.max(...xs) + pad - x0, h: Math.max(...ys) + pad - y0 };
    },
    guide(ctx) {
      const o = this.obj;
      if (!o.curved) return;
      const s = (q) => W.toScreen(q.x, q.y);
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      const a = s(o.a), c1 = s(o.c1), c2 = s(o.c2), b = s(o.b);
      ctx.moveTo(a.x, a.y); ctx.lineTo(c1.x, c1.y); ctx.moveTo(b.x, b.y); ctx.lineTo(c2.x, c2.y);
      ctx.stroke();
      ctx.setLineDash([]);
    },
    statusText() { const o = this.obj; if (!o) return ''; const ang = Math.round((-Math.atan2(o.b.y - o.a.y, o.b.x - o.a.x) * 180) / Math.PI); return `Length ${Math.round(Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y))} · ${ang}°`; },
  });

  W.SHAPES = [
    ['rect', 'Rectangle'], ['rounded', 'Rounded rectangle'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['right', 'Right triangle'],
    ['diamond', 'Diamond'], ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['heart', 'Heart'], ['arrowR', 'Arrow'], ['bubble', 'Speech bubble'],
  ];
  function polygon(x, r, n, rot = -Math.PI / 2, inner) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const pts = inner ? n * 2 : n;
    for (let i = 0; i < pts; i++) {
      const a = rot + (i * Math.PI * 2) / pts, k = inner && i % 2 ? inner : 1;
      const px = cx + Math.cos(a) * (r.w / 2) * k, py = cy + Math.sin(a) * (r.h / 2) * k;
      if (i) x.lineTo(px, py); else x.moveTo(px, py);
    }
    x.closePath();
  }
  W.shapePath = (x, type, r) => {
    const { x: X, y: Y, w, h } = r;
    switch (type) {
      case 'ellipse': x.ellipse(X + w / 2, Y + h / 2, Math.max(0.1, w / 2), Math.max(0.1, h / 2), 0, 0, Math.PI * 2); break;
      case 'rounded': { const rr = Math.min(w, h) * 0.18; x.roundRect ? x.roundRect(X, Y, w, h, rr) : x.rect(X, Y, w, h); break; }
      case 'triangle': x.moveTo(X + w / 2, Y); x.lineTo(X + w, Y + h); x.lineTo(X, Y + h); x.closePath(); break;
      case 'right': x.moveTo(X, Y); x.lineTo(X + w, Y + h); x.lineTo(X, Y + h); x.closePath(); break;
      case 'diamond': x.moveTo(X + w / 2, Y); x.lineTo(X + w, Y + h / 2); x.lineTo(X + w / 2, Y + h); x.lineTo(X, Y + h / 2); x.closePath(); break;
      case 'pentagon': polygon(x, r, 5); break;
      case 'hexagon': polygon(x, r, 6, 0); break;
      case 'star': polygon(x, r, 5, -Math.PI / 2, 0.42); break;
      case 'heart':
        x.moveTo(X + w / 2, Y + h * 0.28);
        x.bezierCurveTo(X + w / 2, Y, X, Y, X, Y + h * 0.3);
        x.bezierCurveTo(X, Y + h * 0.6, X + w * 0.3, Y + h * 0.78, X + w / 2, Y + h);
        x.bezierCurveTo(X + w * 0.7, Y + h * 0.78, X + w, Y + h * 0.6, X + w, Y + h * 0.3);
        x.bezierCurveTo(X + w, Y, X + w / 2, Y, X + w / 2, Y + h * 0.28);
        x.closePath();
        break;
      case 'arrowR':
        x.moveTo(X, Y + h * 0.3); x.lineTo(X + w * 0.6, Y + h * 0.3); x.lineTo(X + w * 0.6, Y); x.lineTo(X + w, Y + h / 2);
        x.lineTo(X + w * 0.6, Y + h); x.lineTo(X + w * 0.6, Y + h * 0.7); x.lineTo(X, Y + h * 0.7); x.closePath();
        break;
      case 'bubble': {
        const bh = h * 0.75, rr = Math.min(w, bh) * 0.2;
        x.moveTo(X + rr, Y); x.lineTo(X + w - rr, Y); x.quadraticCurveTo(X + w, Y, X + w, Y + rr); x.lineTo(X + w, Y + bh - rr);
        x.quadraticCurveTo(X + w, Y + bh, X + w - rr, Y + bh); x.lineTo(X + w * 0.42, Y + bh); x.lineTo(X + w * 0.2, Y + h);
        x.lineTo(X + w * 0.25, Y + bh); x.lineTo(X + rr, Y + bh); x.quadraticCurveTo(X, Y + bh, X, Y + bh - rr); x.lineTo(X, Y + rr);
        x.quadraticCurveTo(X, Y, X + rr, Y); x.closePath();
        break;
      }
      default: x.rect(X, Y, w, h);
    }
  };
  editableTool({
    id: 'shapes', name: 'Shapes', key: 'O', icon: 'shapes', options: ['shape', 'shapeFill', 'lineWidth', 'dash', 'aa'],
    tip: 'Drag to draw a shape. Shift keeps it even. Outline uses the primary color, fill uses the secondary when both are on. Enter to finish.',
    newHandle: 'br',
    create(p) { this.obj = { a: { x: p.x, y: p.y }, b: { x: p.x, y: p.y }, swap: p.button === 2 }; return true; },
    tooSmall() { const r = this.rect(); return r.w < 1 || r.h < 1; },
    rect() {
      const { a, b } = this.obj;
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    },
    inside(p) { const r = this.rect(); return p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h; },
    dragTo(d, p) {
      const o = this.obj, o0 = d.o0;
      if (d.h === 'move') {
        const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
        o.a = { x: o0.a.x + dx, y: o0.a.y + dy }; o.b = { x: o0.b.x + dx, y: o0.b.y + dy };
        return;
      }
      const r0 = { x0: Math.min(o0.a.x, o0.b.x), y0: Math.min(o0.a.y, o0.b.y), x1: Math.max(o0.a.x, o0.b.x), y1: Math.max(o0.a.y, o0.b.y) };
      let fixed;
      if (d.fresh) fixed = o0.a;
      else fixed = { x: d.h.includes('l') ? r0.x1 : r0.x0, y: d.h.includes('t') ? r0.y1 : r0.y0 };
      let q = { x: p.x, y: p.y };
      if (p.shift) {
        const w = q.x - fixed.x, h = q.y - fixed.y, m = Math.max(Math.abs(w), Math.abs(h));
        q = { x: fixed.x + Math.sign(w || 1) * m, y: fixed.y + Math.sign(h || 1) * m };
      }
      o.a = fixed; o.b = q;
    },
    handles() {
      const r = this.rect();
      return [{ id: 'tl', x: r.x, y: r.y }, { id: 'tr', x: r.x + r.w, y: r.y }, { id: 'bl', x: r.x, y: r.y + r.h }, { id: 'br', x: r.x + r.w, y: r.y + r.h }];
    },
    paint(x) {
      const o = W.opts, r = this.rect(), w = o.lineWidth;
      let p1 = W.colors.primary, p2 = W.colors.secondary;
      if (this.obj.swap) [p1, p2] = [p2, p1];
      x.beginPath();
      W.shapePath(x, o.shape, r);
      if (o.shapeFill === 'fill') { x.fillStyle = W.css(p1); x.fill(); }
      if (o.shapeFill === 'both') { x.fillStyle = W.css(p2); x.fill(); }
      if (o.shapeFill !== 'fill') {
        x.strokeStyle = W.css(p1);
        x.lineWidth = w;
        x.lineJoin = 'round';
        x.setLineDash(dashFor(w));
        x.stroke();
        x.setLineDash([]);
      }
      return { x: r.x - w - 2, y: r.y - w - 2, w: r.w + w * 2 + 4, h: r.h + w * 2 + 4 };
    },
    guide(ctx) {
      const r = this.rect(), a = W.toScreen(r.x, r.y), b = W.toScreen(r.x + r.w, r.y + r.h);
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.setLineDash([]);
    },
    statusText() { if (!this.obj) return ''; const r = this.rect(); return `${Math.round(r.w)} × ${Math.round(r.h)}`; },
  });

  // Text: click to place, type in the box that appears.
  W.FONTS = [
    ['Arial, sans-serif', 'Arial'], ['Verdana, sans-serif', 'Verdana'], ['"Trebuchet MS", sans-serif', 'Trebuchet'], ['Georgia, serif', 'Georgia'],
    ['"Times New Roman", serif', 'Times New Roman'], ['"Courier New", monospace', 'Courier New'], ['Impact, sans-serif', 'Impact'],
    ['"Comic Sans MS", "Comic Sans", cursive', 'Comic Sans'], ['system-ui, sans-serif', 'System'], ['ui-monospace, monospace', 'Monospace'],
    ['ui-serif, serif', 'Serif'], ['cursive', 'Handwriting'], ['fantasy', 'Fantasy'],
  ];
  function layoutText(x, o) {
    const op = W.opts, size = op.fontSize;
    x.font = `${op.italic ? 'italic ' : ''}${op.bold ? 'bold ' : ''}${size}px ${op.font}`;
    const lines = (o.text || '').split('\n');
    const lh = Math.round(size * 1.22);
    const widths = lines.map((l) => x.measureText(l).width);
    const maxW = Math.max(size * 0.3, ...widths);
    return { lines, lh, widths, maxW, size, box: { x: o.x, y: o.y, w: maxW, h: lines.length * lh } };
  }
  editableTool({
    id: 'text', name: 'Text', key: 'T', icon: 'text', options: ['font', 'fontSize', 'bold', 'italic', 'underline', 'align', 'aa'], cursor: 'text',
    tip: 'Click where the text should go and start typing. Drag the text to move it. Ctrl+Enter or click outside to finish.',
    newHandle: 'none',
    create(p) {
      this.obj = { x: Math.round(p.x), y: Math.round(p.y), text: '', color: pick(p) };
      W.emit('textedit', this);
      return true;
    },
    tooSmall() { return false; },
    inside(p) {
      const x = W.scratch('measure', 1, 1).getContext('2d');
      const L = layoutText(x, this.obj), b = L.box, pad = 6 / W.view.zoom;
      return p.x >= b.x - pad && p.y >= b.y - pad && p.x <= b.x + b.w + pad && p.y <= b.y + b.h + pad;
    },
    dragTo(d, p) {
      if (d.h !== 'move') return;
      this.obj.x = Math.round(d.o0.x + p.x - d.p0.x);
      this.obj.y = Math.round(d.o0.y + p.y - d.p0.y);
      W.emit('textmove', this);
    },
    handles() { return []; },
    setText(t) { if (this.obj) { this.obj.text = t; this.refresh(); } },
    paint(x) {
      const o = this.obj, L = layoutText(x, o), op = W.opts;
      x.textBaseline = 'top';
      x.fillStyle = W.css(o.color);
      L.lines.forEach((ln, i) => {
        const lw = L.widths[i];
        const tx = o.x + (op.align === 'center' ? (L.maxW - lw) / 2 : op.align === 'right' ? L.maxW - lw : 0);
        const ty = o.y + i * L.lh;
        x.fillText(ln, tx, ty);
        if (op.underline && lw) x.fillRect(tx, ty + L.size * 1.02, lw, Math.max(1, Math.round(L.size / 14)));
      });
      const b = L.box;
      return { x: b.x - L.size, y: b.y - L.size, w: b.w + L.size * 2, h: b.h + L.size * 2 };
    },
    guide(ctx) {
      const x = W.scratch('measure', 1, 1).getContext('2d');
      const b = layoutText(x, this.obj).box, a = W.toScreen(b.x, b.y), c = W.toScreen(b.x + b.w, b.y + b.h);
      ctx.strokeStyle = 'rgba(255,255,255,.8)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(a.x - 4, a.y - 4, c.x - a.x + 8, c.y - a.y + 8);
      ctx.setLineDash([]);
    },
    textBox() {
      const x = W.scratch('measure', 1, 1).getContext('2d');
      return this.obj ? layoutText(x, this.obj).box : null;
    },
    onEnd() { W.emit('textedit', null); },
  });

  // Text with nothing typed shouldn't add an undo step.
  const textTool = W.tools.find((t) => t.id === 'text');
  const textCommit = textTool.commit;
  textTool.commit = function () {
    if (this.obj && !this.obj.text.trim()) return this.cancel();
    return textCommit.call(this);
  };

  W.TOOL_ORDER = ['move', 'movesel', 'rectsel', 'ellsel', 'lasso', 'wand', 'zoom', 'hand', 'brush', 'pencil', 'eraser', 'fill', 'gradient', 'picker', 'clone', 'recolor', 'smudge', 'liquify', 'text', 'line', 'shapes'];
})();
