// WineDog Draw: the document (layers), undo history, selections and the canvas view.
// Everything runs in the browser. Nothing is uploaded.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});

  // ---------------------------------------------------------------- events
  const listeners = {};
  W.on = (ev, fn) => (listeners[ev] ||= []).push(fn);
  W.emit = (ev, ...a) => (listeners[ev] || []).forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } });

  // ---------------------------------------------------------------- canvas helpers
  const newCanvas = (W.newCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  });
  W.cloneCanvas = (src) => { const c = newCanvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return c; };
  W.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const scratchPool = {};
  // Reusable work canvases, so strokes don't allocate a new canvas every frame.
  W.scratch = (name, w, h, clear = true) => {
    let c = scratchPool[name];
    if (!c) c = scratchPool[name] = newCanvas(w, h);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    else if (clear) { const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, w, h); }
    return c;
  };
  W.cropCanvas = (src, r) => { const c = newCanvas(r.w, r.h); c.getContext('2d').drawImage(src, -r.x, -r.y); return c; };

  W.MAX_AREA = 16000000; // what Safari allows for one canvas
  W.MAX_SIDE = 10000;

  W.BLENDS = [
    ['Normal', 'source-over'], ['Multiply', 'multiply'], ['Additive', 'lighter'], ['Color burn', 'color-burn'],
    ['Color dodge', 'color-dodge'], ['Overlay', 'overlay'], ['Screen', 'screen'], ['Darken', 'darken'],
    ['Lighten', 'lighten'], ['Difference', 'difference'], ['Exclusion', 'exclusion'], ['Hard light', 'hard-light'],
    ['Soft light', 'soft-light'], ['Hue', 'hue'], ['Saturation', 'saturation'], ['Color', 'color'], ['Luminosity', 'luminosity'],
  ];

  // ---------------------------------------------------------------- document
  const doc = (W.doc = { w: 1280, h: 720, layers: [], active: 0, selection: null, name: 'Untitled', saved: true });
  let nextId = 1;
  W.makeLayer = (name, canvas) => ({
    id: nextId++, name, canvas: canvas || newCanvas(doc.w, doc.h), visible: true, opacity: 1, blend: 'source-over',
  });
  W.activeLayer = () => doc.layers[doc.active];
  W.layerById = (id) => doc.layers.find((l) => l.id === id);
  W.fullRect = () => ({ x: 0, y: 0, w: doc.w, h: doc.h });
  W.clipRect = (r) => {
    if (!r) return null;
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(doc.w, Math.ceil(r.x + r.w)), y1 = Math.min(doc.h, Math.ceil(r.y + r.h));
    if (x1 <= x0 || y1 <= y0) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  W.growBox = (box, x, y, r = 0) => {
    if (!box) return { x: x - r, y: y - r, w: r * 2, h: r * 2 };
    const x0 = Math.min(box.x, x - r), y0 = Math.min(box.y, y - r);
    const x1 = Math.max(box.x + box.w, x + r), y1 = Math.max(box.y + box.h, y + r);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  W.unionBox = (a, b) => (!a ? b : !b ? a : W.growBox(W.growBox(a, b.x, b.y), b.x + b.w, b.y + b.h));

  // ---------------------------------------------------------------- history
  // Entries are { name, bytes, undo(), redo() }. list[0] is the starting point and can't be undone.
  // Rule that keeps this simple: anything that changes the size or order of layers makes new canvases
  // (so old snapshots stay valid), and in-place painting records the pixels it changed.
  const H = (W.history = { list: [], pos: 0 });
  const MAX_STEPS = 100, MAX_BYTES = 450e6;
  function changed(dirty = true) {
    if (dirty) doc.saved = false;
    W.emit('history');
    W.render();
  }
  W.changed = changed;
  W.resetHistory = (name) => { H.list = [{ name, base: true, bytes: 0, undo() {}, redo() {} }]; H.pos = 1; changed(false); };
  W.push = (entry) => {
    H.list.splice(H.pos);
    H.list.push(entry);
    H.pos = H.list.length;
    let total = H.list.reduce((s, e) => s + (e.bytes || 0), 0);
    while (H.list.length > 2 && (H.list.length > MAX_STEPS || total > MAX_BYTES)) {
      const old = H.list.splice(1, 1)[0];
      total -= old.bytes || 0;
      H.pos--;
    }
    changed();
  };
  W.undo = () => {
    if (W.cancelPending?.()) return;
    if (H.pos > 1) { H.list[--H.pos].undo(); changed(); }
  };
  W.redo = () => {
    W.finishTool?.();
    if (H.pos < H.list.length) { H.list[H.pos++].redo(); changed(); }
  };
  W.goto = (i) => {
    W.finishTool?.();
    const target = W.clamp(i + 1, 1, H.list.length);
    while (H.pos > target) H.list[--H.pos].undo();
    while (H.pos < target) H.list[H.pos++].redo();
    changed();
  };

  W.snap = () => ({ w: doc.w, h: doc.h, active: doc.active, selection: doc.selection, layers: doc.layers.map((l) => ({ ...l })) });
  W.restore = (s) => {
    const resized = s.w !== doc.w || s.h !== doc.h;
    doc.w = s.w; doc.h = s.h; doc.active = s.active; doc.selection = s.selection;
    doc.layers = s.layers.map((l) => ({ ...l }));
    if (resized) W.emit('resize');
    W.emit('layers');
  };
  // Run fn, which may replace layers, canvases or the selection, and record it as one step.
  W.structural = (name, fn) => {
    W.finishTool?.();
    const before = W.snap();
    const old = new Set(before.layers.map((l) => l.canvas));
    const r = fn();
    if (r === false) return false;
    const after = W.snap();
    let bytes = 0;
    for (const l of after.layers) if (!old.has(l.canvas)) bytes += l.canvas.width * l.canvas.height * 4;
    if (before.w !== after.w || before.h !== after.h) W.emit('resize');
    W.push({ name, bytes, undo: () => W.restore(before), redo: () => W.restore(after) });
    W.emit('layers');
    return r;
  };
  // For live edits (opacity slider): take a snapshot first, change the live layer, then record.
  W.beginProp = () => W.snap();
  W.endProp = (name, before) => {
    const after = W.snap();
    const same = before.layers.length === after.layers.length && before.layers.every((l, i) => {
      const a = after.layers[i];
      return l.opacity === a.opacity && l.blend === a.blend && l.name === a.name && l.visible === a.visible;
    });
    if (same) return;
    W.push({ name, bytes: 0, undo: () => W.restore(before), redo: () => W.restore(after) });
  };

  // Painting in place: copy the layer first, then record only the changed rectangle.
  W.beginPixels = (layer) => ({ id: layer.id, copy: W.cloneCanvas(layer.canvas), selBefore: doc.selection });
  W.endPixels = (name, tok, rect, selAfter) => {
    const layer = W.layerById(tok.id);
    if (!layer) return;
    const r = rect === null ? null : W.clipRect(rect || W.fullRect());
    const selA = selAfter === undefined ? doc.selection : selAfter;
    if (!r && selA === tok.selBefore) return;
    doc.selection = selA;
    const rr = r || { x: 0, y: 0, w: 1, h: 1 };
    const before = W.cropCanvas(tok.copy, rr), after = W.cropCanvas(layer.canvas, rr);
    const put = (img, sel) => {
      const l = W.layerById(tok.id);
      if (l) {
        const c = l.canvas.getContext('2d');
        c.clearRect(rr.x, rr.y, rr.w, rr.h);
        c.drawImage(img, rr.x, rr.y);
      }
      doc.selection = sel;
    };
    W.push({ name, bytes: rr.w * rr.h * 8, undo: () => put(before, tok.selBefore), redo: () => put(after, selA) });
  };

  // ---------------------------------------------------------------- selection
  // A selection is { mask (canvas, alpha = selected), path (outline for the marching ants), bounds, bits }.
  // Selections are never changed in place: every change makes a new one, so undo can keep the old.
  W.makeSelection = (mask) => {
    const w = mask.width, h = mask.height;
    const data = mask.getContext('2d').getImageData(0, 0, w, h).data;
    const on = new Uint8Array(w * h);
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        if (data[i * 4 + 3] > 127) {
          on[i] = 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : on[y * w + x]);
    const path = new Path2D();
    for (let y = minY; y <= maxY + 1; y++) {
      let x = minX;
      while (x <= maxX) {
        if (at(x, y - 1) !== at(x, y)) {
          let x2 = x + 1;
          while (x2 <= maxX && at(x2, y - 1) !== at(x2, y)) x2++;
          path.moveTo(x, y); path.lineTo(x2, y);
          x = x2;
        } else x++;
      }
    }
    for (let x = minX; x <= maxX + 1; x++) {
      let y = minY;
      while (y <= maxY) {
        if (at(x - 1, y) !== at(x, y)) {
          let y2 = y + 1;
          while (y2 <= maxY && at(x - 1, y2) !== at(x, y2)) y2++;
          path.moveTo(x, y); path.lineTo(x, y2);
          y = y2;
        } else y++;
      }
    }
    return { mask, path, bits: on, bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
  };
  W.rectSelection = (r) => {
    const m = newCanvas(doc.w, doc.h);
    const c = m.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(r.x, r.y, r.w, r.h);
    return W.makeSelection(m);
  };
  // Combine a new shape (canvas) with the current selection.
  W.combineSelection = (shape, mode) => {
    const cur = doc.selection;
    let m;
    if (mode === 'replace' || !cur) {
      if (cur == null && (mode === 'subtract' || mode === 'intersect')) return null;
      m = shape;
    } else {
      m = W.cloneCanvas(cur.mask);
      const c = m.getContext('2d');
      c.globalCompositeOperation = { add: 'source-over', subtract: 'destination-out', intersect: 'destination-in', xor: 'xor' }[mode] || 'source-over';
      c.drawImage(shape, 0, 0);
    }
    return W.makeSelection(m);
  };
  W.setSelection = (name, sel) => {
    if (!sel && !doc.selection) return;
    W.structural(name, () => { doc.selection = sel; });
  };

  // ---------------------------------------------------------------- compositing
  W.stroke = null;   // painting in progress: { id, canvas, mode, opacity, noClip, bbox }
  W.override = null; // live preview of a dialog: { id, canvas }

  // Puts a stroke's paint onto a context, through the selection.
  W.applyStroke = (o, s) => {
    let paint = s.canvas;
    const sel = doc.selection && !s.noClip ? doc.selection : null;
    if (s.mode === 'alpha') {
      // Transparency gradient: multiply the layer's alpha, only inside the selection.
      const t = W.scratch('alpha', doc.w, doc.h);
      const tc = t.getContext('2d');
      tc.fillStyle = '#fff';
      tc.fillRect(0, 0, doc.w, doc.h);
      if (sel) {
        tc.globalCompositeOperation = 'destination-out';
        tc.drawImage(sel.mask, 0, 0);
        const g = W.scratch('alpha2', doc.w, doc.h);
        const gc = g.getContext('2d');
        gc.drawImage(paint, 0, 0);
        gc.globalCompositeOperation = 'destination-in';
        gc.drawImage(sel.mask, 0, 0);
        gc.globalCompositeOperation = 'source-over';
        tc.globalCompositeOperation = 'source-over';
        tc.drawImage(g, 0, 0);
      } else {
        tc.clearRect(0, 0, doc.w, doc.h);
        tc.drawImage(paint, 0, 0);
      }
      o.save();
      o.globalCompositeOperation = 'destination-in';
      o.drawImage(t, 0, 0);
      o.restore();
      return;
    }
    if (sel) {
      const t = W.scratch('clip', doc.w, doc.h);
      const tc = t.getContext('2d');
      tc.drawImage(paint, 0, 0);
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(sel.mask, 0, 0);
      tc.globalCompositeOperation = 'source-over';
      paint = t;
    }
    o.save();
    o.globalAlpha = s.opacity ?? 1;
    o.globalCompositeOperation = s.mode === 'erase' ? 'destination-out' : 'source-over';
    o.drawImage(paint, 0, 0);
    o.restore();
  };
  function strokeOut(l) {
    const out = W.scratch('out', doc.w, doc.h);
    const o = out.getContext('2d');
    o.drawImage(l.canvas, 0, 0);
    W.applyStroke(o, W.stroke);
    return out;
  }
  W.layerSource = (l, live = true) => {
    if (!live) return l.canvas;
    if (W.override && W.override.id === l.id) return W.override.canvas;
    if (W.stroke && W.stroke.id === l.id) return strokeOut(l);
    return l.canvas;
  };
  W.composite = (ctx, live = true) => {
    for (const l of doc.layers) {
      if (!l.visible || l.opacity <= 0) continue;
      ctx.globalAlpha = l.opacity;
      ctx.globalCompositeOperation = l.blend;
      ctx.drawImage(W.layerSource(l, live), 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
  W.flatten = () => { const c = newCanvas(doc.w, doc.h); W.composite(c.getContext('2d'), false); return c; };

  W.beginStroke = (opts = {}) => {
    const l = W.activeLayer();
    if (!l) return null;
    const canvas = W.scratch('paint', doc.w, doc.h);
    W.stroke = { id: l.id, token: W.beginPixels(l), canvas, mode: 'over', opacity: 1, bbox: null, ...opts };
    return W.stroke;
  };
  W.commitStroke = (name) => {
    const s = W.stroke;
    W.stroke = null;
    if (!s) return;
    const l = W.layerById(s.id);
    if (!l || !s.bbox) { W.render(); return; }
    W.applyStroke(l.canvas.getContext('2d'), s);
    const pad = 2;
    W.endPixels(name, s.token, { x: s.bbox.x - pad, y: s.bbox.y - pad, w: s.bbox.w + pad * 2, h: s.bbox.h + pad * 2 });
  };
  W.cancelStroke = () => { W.stroke = null; W.render(); };

  // ---------------------------------------------------------------- view
  const view = (W.view = { zoom: 1, x: 0, y: 0, grid: false, ready: false });
  let stage, main, over, mctx, octx, dpr = 1, sw = 0, sh = 0, raf = 0, rafOver = 0, checker = null;
  const comp = newCanvas(1, 1);
  W.antsPhase = 0;

  W.mountView = (stageEl, mainEl, overEl) => {
    stage = stageEl; main = mainEl; over = overEl;
    mctx = main.getContext('2d');
    octx = over.getContext('2d');
    new ResizeObserver(resize).observe(stage);
    resize();
  };
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const oldW = sw, oldH = sh;
    dpr = window.devicePixelRatio || 1;
    sw = r.width; sh = r.height;
    for (const c of [main, over]) {
      c.width = Math.round(sw * dpr);
      c.height = Math.round(sh * dpr);
      c.style.width = sw + 'px';
      c.style.height = sh + 'px';
    }
    if (!view.ready || view.fitted) { view.ready = true; W.fit(view.fitCap); return; }
    view.x += (sw - oldW) / 2;
    view.y += (sh - oldH) / 2;
    W.render();
  }
  W.stageSize = () => ({ w: sw, h: sh });
  W.stageRect = () => stage.getBoundingClientRect();
  W.toDoc = (clientX, clientY) => {
    const r = stage.getBoundingClientRect();
    return { x: (clientX - r.left - view.x) / view.zoom, y: (clientY - r.top - view.y) / view.zoom, sx: clientX - r.left, sy: clientY - r.top };
  };
  W.toScreen = (x, y) => ({ x: x * view.zoom + view.x, y: y * view.zoom + view.y });

  W.ZOOMS = [0.02, 0.03, 0.05, 0.08, 0.12, 0.16, 0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64];
  function clampPan() {
    const m = 60, w = doc.w * view.zoom, h = doc.h * view.zoom;
    view.x = W.clamp(view.x, m - w, sw - m);
    view.y = W.clamp(view.y, m - h, sh - m);
  }
  W.setZoom = (z, sx = sw / 2, sy = sh / 2) => {
    view.fitted = false;
    z = W.clamp(z, 0.02, 64);
    const dx = (sx - view.x) / view.zoom, dy = (sy - view.y) / view.zoom;
    view.zoom = z;
    view.x = sx - dx * z;
    view.y = sy - dy * z;
    clampPan();
    W.emit('zoom');
    W.render();
  };
  W.zoomStep = (dir, sx, sy) => {
    const z = view.zoom;
    const next = dir > 0 ? W.ZOOMS.find((v) => v > z * 1.001) : [...W.ZOOMS].reverse().find((v) => v < z / 1.001);
    if (next) W.setZoom(next, sx, sy);
  };
  W.pan = (dx, dy) => { view.fitted = false; view.x += dx; view.y += dy; clampPan(); W.render(); };
  W.fit = (cap = true) => {
    if (!sw) return;
    const pad = 28;
    let z = Math.min((sw - pad * 2) / doc.w, (sh - pad * 2) / doc.h);
    if (cap) z = Math.min(z, 1);
    view.zoom = W.clamp(z, 0.02, 64);
    view.x = (sw - doc.w * view.zoom) / 2;
    view.y = (sh - doc.h * view.zoom) / 2;
    view.fitted = true;
    view.fitCap = cap;
    W.emit('zoom');
    W.render();
  };
  W.actualSize = () => {
    view.fitted = false;
    view.zoom = 1;
    view.x = Math.round((sw - doc.w) / 2);
    view.y = Math.round((sh - doc.h) / 2);
    W.emit('zoom');
    W.render();
  };
  W.zoomToRect = (r) => {
    if (r.w < 2 || r.h < 2) return;
    view.fitted = false;
    const z = W.clamp(Math.min(sw / r.w, sh / r.h), 0.02, 64);
    view.zoom = z;
    view.x = sw / 2 - (r.x + r.w / 2) * z;
    view.y = sh / 2 - (r.y + r.h / 2) * z;
    clampPan();
    W.emit('zoom');
    W.render();
  };

  W.render = () => { if (main && !raf) raf = requestAnimationFrame(draw); };
  W.renderOverlay = () => { if (over && !rafOver && !raf) rafOver = requestAnimationFrame(() => { rafOver = 0; drawOverlay(); }); };

  function getChecker() {
    if (checker) return checker;
    const c = newCanvas(16, 16);
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 16, 16);
    x.fillStyle = '#e2e2e8'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
    checker = mctx.createPattern(c, 'repeat');
    return checker;
  }

  function draw() {
    raf = 0;
    if (!main || !sw) return;
    if (comp.width !== doc.w || comp.height !== doc.h) { comp.width = doc.w; comp.height = doc.h; }
    const cc = comp.getContext('2d');
    cc.clearRect(0, 0, doc.w, doc.h);
    W.composite(cc, true);

    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, main.width, main.height);
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const z = view.zoom;
    const x = Math.round(view.x * dpr) / dpr, y = Math.round(view.y * dpr) / dpr;
    const w = doc.w * z, h = doc.h * z;
    mctx.save();
    mctx.shadowColor = 'rgba(0,0,0,.35)';
    mctx.shadowBlur = 22;
    mctx.shadowOffsetY = 3;
    mctx.fillStyle = '#fff';
    mctx.fillRect(x, y, w, h);
    mctx.restore();
    const pat = getChecker();
    pat.setTransform?.(new DOMMatrix().translate(x, y));
    mctx.fillStyle = pat;
    mctx.fillRect(x, y, w, h);
    mctx.imageSmoothingEnabled = z < 1;
    mctx.imageSmoothingQuality = 'high';
    mctx.drawImage(comp, x, y, w, h);

    if (view.grid && z >= 6) {
      mctx.beginPath();
      const x0 = Math.max(0, Math.floor(-x / z)), x1 = Math.min(doc.w, Math.ceil((sw - x) / z));
      const y0 = Math.max(0, Math.floor(-y / z)), y1 = Math.min(doc.h, Math.ceil((sh - y) / z));
      for (let i = x0; i <= x1; i++) { mctx.moveTo(x + i * z + 0.5, y + y0 * z); mctx.lineTo(x + i * z + 0.5, y + y1 * z); }
      for (let j = y0; j <= y1; j++) { mctx.moveTo(x + x0 * z, y + j * z + 0.5); mctx.lineTo(x + x1 * z, y + j * z + 0.5); }
      mctx.strokeStyle = 'rgba(128,128,128,.35)';
      mctx.lineWidth = 1;
      mctx.stroke();
    }
    drawOverlay();
  }

  function drawOverlay() {
    if (!over) return;
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, over.width, over.height);
    const z = view.zoom;
    const sel = W.selPreview !== undefined ? W.selPreview : doc.selection;
    if (sel) {
      octx.setTransform(dpr * z, 0, 0, dpr * z, dpr * view.x, dpr * view.y);
      let scale = 1;
      if (W.selMatrix) {
        const m = W.selMatrix;
        octx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
        scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
      }
      const lw = 1 / (z * scale);
      octx.lineWidth = lw;
      octx.setLineDash([]);
      octx.strokeStyle = 'rgba(0,0,0,.85)';
      octx.stroke(sel.path);
      octx.setLineDash([4 * lw, 4 * lw]);
      octx.lineDashOffset = -W.antsPhase * lw;
      octx.strokeStyle = '#fff';
      octx.stroke(sel.path);
      octx.setLineDash([]);
    }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    try { W.tool?.overlay?.(octx); } catch (e) { console.error(e); }
    W.drawCursor?.(octx);
  }

  // Marching ants.
  setInterval(() => {
    if ((doc.selection || W.selPreview) && stage && stage.offsetParent !== null && !document.hidden) {
      W.antsPhase = (W.antsPhase + 1) % 8;
      W.renderOverlay();
    }
  }, 110);

  // ---------------------------------------------------------------- new / open
  W.loadDoc = ({ w, h, layers, name, active = 0, historyName }) => {
    W.stroke = null;
    W.override = null;
    doc.w = w; doc.h = h;
    doc.layers = layers;
    doc.active = W.clamp(active, 0, layers.length - 1);
    doc.selection = null;
    doc.name = name || 'Untitled';
    W.resetHistory(historyName || 'Open image');
    doc.saved = true;
    W.emit('resize');
    W.emit('layers');
    W.emit('doc');
    W.fit();
  };
  W.newDoc = (w, h, bg, name = 'Untitled') => {
    doc.w = w; doc.h = h;
    const l = W.makeLayer('Background');
    if (bg) { const c = l.canvas.getContext('2d'); c.fillStyle = bg; c.fillRect(0, 0, w, h); }
    W.loadDoc({ w, h, layers: [l], name, historyName: 'New image' });
  };
  // Make an image fit within the canvas limits.
  W.fitLimits = (w, h) => {
    let s = Math.min(1, W.MAX_SIDE / w, W.MAX_SIDE / h, Math.sqrt(W.MAX_AREA / (w * h)));
    return { w: Math.max(1, Math.floor(w * s)), h: Math.max(1, Math.floor(h * s)), scaled: s < 1 };
  };
  W.openImage = (img, name) => {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const { w, h, scaled } = W.fitLimits(iw, ih);
    doc.w = w; doc.h = h;
    const l = W.makeLayer('Background');
    const c = l.canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, 0, 0, w, h);
    W.loadDoc({ w, h, layers: [l], name });
    return scaled;
  };
})();
