// Profile picture editor: crop, zoom, move, rotate, flip and simple color edits before upload.
// WDPfpEditor.open(src) → Promise of a small JPEG data: URL, or null if canceled.
(() => {
  const OUT = 256;          // saved picture is OUT×OUT
  const MAX_CHARS = 58000;  // the server takes up to 60000

  // Looks: lists of [filter, amount], same as CSS filter functions.
  const LOOKS = [
    ['none', 'Normal', []],
    ['bw', 'B&W', [['grayscale', 1]]],
    ['sepia', 'Sepia', [['sepia', 1]]],
    ['warm', 'Warm', [['sepia', 0.3], ['saturate', 1.3]]],
    ['cool', 'Cool', [['hue-rotate', -15], ['saturate', 1.1], ['brightness', 1.03]]],
    ['vivid', 'Vivid', [['saturate', 1.7], ['contrast', 1.1]]],
    ['fade', 'Faded', [['contrast', 0.8], ['brightness', 1.1], ['saturate', 0.7]]],
  ];

  function filterList(st) {
    const look = LOOKS.find((l) => l[0] === st.look)[2];
    return [...look, ['brightness', st.bright], ['contrast', st.contrast], ['saturate', st.sat]];
  }
  const cssFilter = (list) => list.map(([f, v]) => `${f}(${f === 'hue-rotate' ? v + 'deg' : v})`).join(' ') || 'none';

  // 3×3 color matrices from the CSS Filter Effects spec, so the saved picture matches the preview.
  function matrix(f, v) {
    if (f === 'grayscale') {
      const a = 1 - v;
      return [0.2126 + 0.7874 * a, 0.7152 - 0.7152 * a, 0.0722 - 0.0722 * a,
        0.2126 - 0.2126 * a, 0.7152 + 0.2848 * a, 0.0722 - 0.0722 * a,
        0.2126 - 0.2126 * a, 0.7152 - 0.7152 * a, 0.0722 + 0.9278 * a];
    }
    if (f === 'sepia') {
      const a = 1 - v;
      return [0.393 + 0.607 * a, 0.769 - 0.769 * a, 0.189 - 0.189 * a,
        0.349 - 0.349 * a, 0.686 + 0.314 * a, 0.168 - 0.168 * a,
        0.272 - 0.272 * a, 0.534 - 0.534 * a, 0.131 + 0.869 * a];
    }
    if (f === 'saturate') {
      return [0.213 + 0.787 * v, 0.715 - 0.715 * v, 0.072 - 0.072 * v,
        0.213 - 0.213 * v, 0.715 + 0.285 * v, 0.072 - 0.072 * v,
        0.213 - 0.213 * v, 0.715 - 0.715 * v, 0.072 + 0.928 * v];
    }
    if (f === 'hue-rotate') {
      const c = Math.cos(v * Math.PI / 180), s = Math.sin(v * Math.PI / 180);
      return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
        0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
        0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
    }
    return null;
  }

  function applyFilters(ctx, size, list) {
    if (!list.some(([f, v]) => (f === 'brightness' || f === 'contrast' || f === 'saturate') ? v !== 1 : true)) return;
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    const ops = list.map(([f, v]) => [f, v, matrix(f, v)]);
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      for (const [f, v, m] of ops) {
        if (m) { const R = m[0] * r + m[1] * g + m[2] * b, G = m[3] * r + m[4] * g + m[5] * b, B = m[6] * r + m[7] * g + m[8] * b; r = R; g = G; b = B; }
        else if (f === 'brightness') { r *= v; g *= v; b *= v; }
        else if (f === 'contrast') { r = (r - 0.5) * v + 0.5; g = (g - 0.5) * v + 0.5; b = (b - 0.5) * v + 0.5; }
        r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; b = b < 0 ? 0 : b > 1 ? 1 : b;
      }
      d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = b * 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'style') e.style.cssText = v;
      else e[k] = v;
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('That file is not a picture.'));
      i.src = src;
    });
  }

  // Draws the picture so that the crop square (cropPx wide) sits in the middle of a canvasPx canvas.
  function draw(ctx, img, st, canvasPx, cropPx) {
    const base = 1 / Math.min(img.naturalWidth, img.naturalHeight); // zoom 1 = picture just covers the crop
    const k = st.zoom * base * cropPx;
    ctx.save();
    ctx.fillStyle = st.bg;
    ctx.fillRect(0, 0, canvasPx, canvasPx);
    ctx.translate(canvasPx / 2 + st.x * cropPx, canvasPx / 2 + st.y * cropPx);
    ctx.rotate((st.rot + st.tilt) * Math.PI / 180);
    ctx.scale(st.flip ? -k : k, k);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();
  }

  function fresh() {
    return { zoom: 1, x: 0, y: 0, rot: 0, tilt: 0, flip: false, look: 'none', bright: 1, contrast: 1, sat: 1, bg: '#1b1b21' };
  }

  let dlg = null;

  function open(src, { onNewFile } = {}) {
    return new Promise(async (resolve) => {
      let img;
      try { img = await loadImage(src); } catch (e) { window.WDPeople?.toast(e.message); resolve(null); return; }
      const minZoom = Math.min(img.naturalWidth, img.naturalHeight) / Math.max(img.naturalWidth, img.naturalHeight) * 0.6;
      let st = fresh();
      let done = false;

      dlg?.remove();
      dlg = el('dialog', { class: 'pfp-ed' });
      document.body.append(dlg);

      const STAGE = 300, CROP = 230;
      const stage = el('div', { class: 'pfp-ed-stage' });
      const cv = el('canvas', { class: 'pfp-ed-canvas' });
      const ring = el('div', { class: 'pfp-ed-ring' });
      stage.append(cv, ring);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = cv.height = Math.round(STAGE * dpr);
      const ctx = cv.getContext('2d');

      const prevBig = el('canvas', { width: 88, height: 88, class: 'pfp-ed-prev' });
      const prevSmall = el('canvas', { width: 40, height: 40, class: 'pfp-ed-prev' });

      const slider = (label, key, min, max, step, fmt) => {
        const out = el('span', { class: 'muted pfp-ed-val' });
        const input = el('input', { type: 'range', min, max, step, value: st[key] });
        const sync = () => { input.value = st[key]; out.textContent = fmt(st[key]); };
        input.addEventListener('input', () => { st[key] = Number(input.value); sync(); paint(); });
        input.sync = sync;
        sync();
        return el('label', { class: 'pfp-ed-slider' }, el('span', { textContent: label }), input, out);
      };
      const pct = (v) => Math.round(v * 100) + '%';
      const zoomS = slider('Zoom', 'zoom', minZoom.toFixed(3), 6, 0.01, pct);
      const tiltS = slider('Straighten', 'tilt', -45, 45, 0.5, (v) => (v > 0 ? '+' : '') + v + '°');
      const brightS = slider('Brightness', 'bright', 0.4, 1.8, 0.01, pct);
      const contrastS = slider('Contrast', 'contrast', 0.4, 1.8, 0.01, pct);
      const satS = slider('Color', 'sat', 0, 2, 0.01, pct);
      const sliders = [zoomS, tiltS, brightS, contrastS, satS];

      const btn = (label, title, fn) => el('button', { type: 'button', class: 'small', textContent: label, title, onclick: fn });
      const tools = el('div', { class: 'pfp-ed-tools' },
        btn('⟲', 'Rotate left', () => { st.rot = (st.rot + 270) % 360; paint(); }),
        btn('⟳', 'Rotate right', () => { st.rot = (st.rot + 90) % 360; paint(); }),
        btn('⇋', 'Flip', () => { st.flip = !st.flip; paint(); }),
        btn('Center', 'Move back to the middle', () => { st.x = 0; st.y = 0; paint(); }),
        btn('Reset', 'Undo all edits', () => { st = fresh(); sliders.forEach((s) => s.querySelector('input').sync()); looks.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.look === 'none')); bgInput.value = st.bg; paint(); }),
      );

      const looks = el('div', { class: 'seg pfp-ed-looks' }, ...LOOKS.map(([id, label]) => {
        const b = el('button', { type: 'button', textContent: label, className: id === st.look ? 'on' : '' });
        b.dataset.look = id;
        b.addEventListener('click', () => { st.look = id; looks.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); paint(); });
        return b;
      }));

      const bgInput = el('input', { type: 'color', value: st.bg, title: 'Color behind the picture' });
      bgInput.addEventListener('input', () => { st.bg = bgInput.value; paint(); });

      // Crop tab and Adjust tab
      const cropPane = el('div', { class: 'pfp-ed-pane' }, tools, zoomS, tiltS,
        el('label', { class: 'pfp-ed-slider', title: 'Shows around the picture when you zoom out' }, el('span', { textContent: 'Background' }), bgInput));
      const adjustPane = el('div', { class: 'pfp-ed-pane', hidden: true }, looks, brightS, contrastS, satS);
      const tabs = el('div', { class: 'seg pfp-ed-tabs' });
      for (const [label, pane] of [['Crop', cropPane], ['Adjust', adjustPane]]) {
        const b = el('button', { type: 'button', textContent: label, className: pane === cropPane ? 'on' : '' });
        b.addEventListener('click', () => {
          tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          cropPane.hidden = pane !== cropPane; adjustPane.hidden = pane !== adjustPane;
        });
        tabs.append(b);
      }

      const finish = (v) => { if (done) return; done = true; dlg.close(); dlg.remove(); dlg = null; resolve(v); };
      const save = el('button', { type: 'button', class: 'small primary', textContent: 'Save picture' });
      save.addEventListener('click', () => finish(render()));
      const other = onNewFile ? el('button', { type: 'button', class: 'small', textContent: 'New photo', onclick: () => { finish(null); onNewFile(); } }) : null;

      dlg.append(
        el('h2', { textContent: 'Edit profile picture' }),
        el('div', { class: 'pfp-ed-body' },
          el('div', { class: 'pfp-ed-left' }, stage,
            el('div', { class: 'muted small-text pfp-ed-hint', textContent: 'Drag to move. Scroll or pinch to zoom.' })),
          el('div', { class: 'pfp-ed-right' }, tabs, cropPane, adjustPane,
            el('div', { class: 'pfp-ed-previews' }, el('span', { class: 'muted small-text', textContent: 'Preview' }), prevBig, prevSmall))),
        el('div', { class: 'dialog-actions wrap-actions' }, other, el('span', { class: 'spacer' }),
          btn('Cancel', '', () => finish(null)), save),
      );
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });

      // Small canvases are drawn the same way as the saved picture.
      function renderTo(canvas) {
        const c = canvas.getContext('2d', { willReadFrequently: true });
        draw(c, img, st, canvas.width, canvas.width);
        applyFilters(c, canvas.width, filterList(st));
      }
      function render() {
        const c = document.createElement('canvas');
        c.width = c.height = OUT;
        renderTo(c);
        for (const q of [0.9, 0.8, 0.7, 0.6, 0.5, 0.4]) {
          const data = c.toDataURL('image/jpeg', q);
          if (data.length <= MAX_CHARS) return data;
        }
        const s = document.createElement('canvas');
        s.width = s.height = 160;
        s.getContext('2d').drawImage(c, 0, 0, 160, 160);
        return s.toDataURL('image/jpeg', 0.6);
      }

      let raf = 0, prevTimer = 0;
      function paint() {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          zoomS.querySelector('input').sync();
          cv.style.filter = cssFilter(filterList(st));
          draw(ctx, img, st, cv.width, CROP * dpr);
          clearTimeout(prevTimer);
          prevTimer = setTimeout(() => { renderTo(prevBig); renderTo(prevSmall); }, 60);
        });
      }

      // Drag to move, wheel / pinch to zoom.
      const pts = new Map();
      let pinch = null;
      const setZoom = (z) => { st.zoom = Math.max(minZoom, Math.min(6, z)); };
      stage.addEventListener('pointerdown', (e) => {
        stage.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 2) {
          const [a, b] = [...pts.values()];
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: st.zoom };
        }
      });
      stage.addEventListener('pointermove', (e) => {
        const p = pts.get(e.pointerId);
        if (!p) return;
        const scale = CROP * (cv.getBoundingClientRect().width / STAGE);
        if (pts.size === 1) {
          st.x += (e.clientX - p.x) / scale;
          st.y += (e.clientY - p.y) / scale;
        }
        p.x = e.clientX; p.y = e.clientY;
        if (pts.size === 2 && pinch) {
          const [a, b] = [...pts.values()];
          setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / (pinch.d || 1));
        }
        paint();
      });
      const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
      stage.addEventListener('pointerup', up);
      stage.addEventListener('pointercancel', up);
      stage.addEventListener('wheel', (e) => {
        e.preventDefault();
        setZoom(st.zoom * Math.exp(-e.deltaY * 0.0015));
        paint();
      }, { passive: false });

      dlg.showModal();
      paint();
    });
  }

  window.WDPfpEditor = { open };
})();
