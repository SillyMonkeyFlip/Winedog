// WineDog Draw: the interface (menus, toolbox, option bar, color picker, layers, history, dialogs, input).
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const doc = W.doc;
  const $ = (sel, root = document) => root.querySelector(sel);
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

  // ---------------------------------------------------------------- icons (24×24, stroked)
  const I = {
    move: '<path d="M12 3v18M3 12h18"/><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    movesel: '<rect x="3" y="3" width="12" height="12" rx="1.5" stroke-dasharray="2.6 2.4"/><path d="m12 12 8.5 3.2-3.6 1.4-1.4 3.6z" fill="currentColor"/>',
    rectsel: '<rect x="3.5" y="5" width="17" height="14" rx="1.5" stroke-dasharray="3 2.6"/>',
    ellsel: '<ellipse cx="12" cy="12" rx="9" ry="7" stroke-dasharray="3 2.6"/>',
    lasso: '<path d="M7.5 17.2C4.6 16 3 14 3 11.6 3 7.4 7.5 4 13 4s9 2.9 9 6.6c0 3.7-4.4 6.7-10 6.7-1.4 0-2.7-.2-3.9-.5"/><circle cx="7" cy="17.5" r="1.8"/><path d="M6.4 19.2c-.2 1.2.3 2.1 1.6 2.8"/>',
    wand: '<path d="m3 21 12-12M13.5 7.5l3 3"/><path d="M17 2.5v3M15.5 4h3M20.5 7v2.4M19.3 8.2h2.4M9.5 3v2M8.5 4h2" stroke-width="1.5"/>',
    zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8M10.5 7.8v5.4M7.8 10.5h5.4"/>',
    hand: '<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5M11 10.5V4.5a1.5 1.5 0 0 1 3 0v6M14 10.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.6-2.2L2.8 15.2a1.6 1.6 0 0 1 2.4-2.1L8 15.5"/>',
    brush: '<path d="M19.5 3.2a1.9 1.9 0 0 1 2.7 2.7L13 15l-2.7-2.7z"/><path d="M9.5 13.5c-2.3-.2-4.2 1.2-4.5 3.6-.2 1.6-1 2.6-2.2 3.2 3.4 1.2 8.6.5 9.2-3.8z"/>',
    pencil: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4.5 1.5L5 15z"/><path d="m14.5 5.5 3 3"/>',
    eraser: '<path d="m7.5 20.5-4-4a2 2 0 0 1 0-2.8l9.9-9.9a2 2 0 0 1 2.8 0l4.1 4.1a2 2 0 0 1 0 2.8L11.5 19.5"/><path d="M21 20.5H7.5M8.5 9.5l6.5 6.5"/>',
    fill: '<path d="m18.5 11-7.5-7.5-8 8a2 2 0 0 0 0 2.8l4.7 4.7a2 2 0 0 0 2.8 0z"/><path d="M4.5 1.8 9 6.3M3.2 12.8h15.3"/><path d="M21.8 19.5a1.8 1.8 0 1 1-3.6 0c0-1.5 1.8-3.8 1.8-3.8s1.8 2.3 1.8 3.8z"/>',
    gradient: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7.5 3v18" stroke-opacity=".9"/><path d="M12 3v18" stroke-opacity=".6"/><path d="M16.5 3v18" stroke-opacity=".3"/>',
    picker: '<path d="m2.5 21.5 1.2-1.2h2.6l8.3-8.3M3.7 20.3v-2.6l8.3-8.3"/><path d="m14 6.5 3.6-3.6a2.2 2.2 0 0 1 3.1 3.1L17.1 9.6l.6.6a1.5 1.5 0 0 1-2.1 2.1l-5.4-5.4a1.5 1.5 0 0 1 2.1-2.1z"/>',
    clone: '<path d="M4.5 21h15M19 15.5H5a1.5 1.5 0 0 0-1.5 1.5v1.5h17V17a1.5 1.5 0 0 0-1.5-1.5zM14.2 15.5v-4a4.2 4.2 0 1 0-4.4 0v4"/>',
    recolor: '<circle cx="9" cy="9" r="5.5"/><circle cx="15" cy="15" r="5.5"/><path d="m18.5 4.5 1.5 1.5-1.5 1.5M5.5 16.5 4 18l1.5 1.5" stroke-width="1.4"/>',
    smudge: '<path d="M9 21v-6.5L5.6 11a1.6 1.6 0 0 1 2.3-2.3L10 10.8V4.5a1.5 1.5 0 0 1 3 0V10l5 1.2a2 2 0 0 1 1.5 2.2L18.8 21"/><path d="M3 4.5c2 0 2 2 4 2" stroke-width="1.4"/>',
    liquify: '<path d="M12 12.2a1.2 1.2 0 1 1 1.4-1.6 3.3 3.3 0 0 1-3.5 4.3 4.8 4.8 0 0 1-4.3-5.4 6.6 6.6 0 0 1 7.5-5.6 8.4 8.4 0 0 1 6.9 9.1 9.6 9.6 0 0 1-8.4 8.4"/>',
    text: '<path d="M5 6.5V4h14v2.5M12 4v16M8.5 20h7"/>',
    line: '<path d="M4.5 19.5c3-9 7-1 15-15"/><circle cx="4.5" cy="19.5" r="1.6" fill="currentColor"/><circle cx="19.5" cy="4.5" r="1.6" fill="currentColor"/>',
    shapes: '<rect x="3" y="10.5" width="10.5" height="10.5" rx="1.5"/><circle cx="16" cy="8" r="5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    minus: '<path d="M5 12h14"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    save: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.8M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    merge: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    swap: '<path d="M7 4 4 7l3 3"/><path d="M4 7h10a3 3 0 0 1 3 3v10"/><path d="m14 17 3 3 3-3"/>',
    reset: '<rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor"/><rect x="10" y="10" width="11" height="11" rx="1.5"/>',
    panels: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    grid: '<path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  };
  const icon = (name, cls = '') => `<svg class="dw-i ${cls}" viewBox="0 0 24 24">${I[name] || ''}</svg>`;

  // ---------------------------------------------------------------- toasts and small helpers
  W.toast = (msg) => {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(W.toast.timer);
    W.toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  };
  const isTyping = (t) => t && (t.closest?.('input, textarea, select, [contenteditable="true"]'));

  // ---------------------------------------------------------------- dialogs
  let openDialog = null;
  W.dialogOpen = () => !!openDialog;
  W.dialog = (opts) => new Promise((resolve) => {
    const values = {};
    const controls = {};
    const back = el('div', { class: 'dw-dialog-back' + (opts.side ? ' side' : '') });
    const box = el('div', { class: 'dw-dialog' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-label': opts.title });
    const head = el('div', { class: 'dw-dialog-head' }, el('h3', { text: opts.title }), el('button', { class: 'dw-x', type: 'button', title: 'Close', html: icon('close'), onclick: () => done(null) }));
    const body = el('div', { class: 'dw-dialog-body' });
    let raf = 0;
    const fire = () => {
      if (!opts.preview) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { try { opts.preview({ ...values }); } catch (e) { console.error(e); } });
    };
    const set = (id, v) => { values[id] = v; controls[id]?.(v); };
    const changed = (id) => { opts.change?.(id, { ...values }, set); fire(); };

    function field(f) {
      if (f.type === 'row') return el('div', { class: 'dw-frow' }, f.fields.map(field));
      if (f.type === 'note') return el('p', { class: 'dw-note', text: f.text });
      if (f.type === 'html') return el('div', { class: 'dw-note', html: f.html });
      values[f.id] = f.value;
      const wrap = el('div', { class: 'dw-field' + (f.type === 'check' ? ' check' : '') });
      if (f.type === 'range') {
        const num = el('input', { type: 'number', min: f.min, max: f.max, step: f.step || 1, value: f.value });
        const rng = el('input', { type: 'range', min: f.min, max: f.max, step: f.step || 1, value: f.value });
        const upd = (v) => { num.value = v; rng.value = v; };
        rng.addEventListener('input', () => { values[f.id] = Number(rng.value); num.value = rng.value; changed(f.id); });
        num.addEventListener('input', () => { const v = W.clamp(Number(num.value) || 0, f.min, f.max); values[f.id] = v; rng.value = v; changed(f.id); });
        controls[f.id] = upd;
        wrap.append(el('div', { class: 'dw-flabel' }, el('span', { text: f.label }), el('span', { class: 'dw-fnum' }, num, f.unit ? el('i', { text: f.unit }) : null)), rng);
      } else if (f.type === 'number' || f.type === 'text') {
        const inp = el('input', { type: f.type, min: f.min, max: f.max, value: f.value, spellcheck: 'false', maxlength: f.maxlength });
        inp.addEventListener('input', () => { values[f.id] = f.type === 'number' ? Number(inp.value) : inp.value; changed(f.id); });
        controls[f.id] = (v) => { inp.value = v; };
        wrap.append(el('label', { text: f.label }), f.unit ? el('div', { class: 'dw-unit' }, inp, el('i', { text: f.unit })) : inp);
      } else if (f.type === 'select') {
        const s = el('select', {}, f.options.map(([v, l]) => el('option', { value: v, text: l })));
        s.value = f.value;
        s.addEventListener('change', () => { values[f.id] = s.value; changed(f.id); });
        controls[f.id] = (v) => { s.value = v; };
        wrap.append(el('label', { text: f.label }), s);
      } else if (f.type === 'check') {
        const c = el('input', { type: 'checkbox' });
        c.checked = !!f.value;
        c.addEventListener('change', () => { values[f.id] = c.checked; changed(f.id); });
        controls[f.id] = (v) => { c.checked = !!v; };
        wrap.append(el('label', { class: 'check' }, c, ' ' + f.label));
      } else if (f.type === 'seg') {
        const seg = el('div', { class: 'seg' });
        const btns = f.options.map(([v, l]) => el('button', { type: 'button', 'data-v': v, text: l, onclick: () => { values[f.id] = v; mark(v); changed(f.id); } }));
        const mark = (v) => btns.forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
        mark(f.value);
        controls[f.id] = mark;
        seg.append(...btns);
        wrap.append(el('label', { text: f.label }), seg);
      } else if (f.type === 'anchor') {
        const grid = el('div', { class: 'dw-anchor' });
        const btns = [];
        for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
          const v = `${x / 2},${y / 2}`;
          btns.push(el('button', { type: 'button', 'data-v': v, onclick: () => { values[f.id] = v; mark(v); changed(f.id); } }));
        }
        const mark = (v) => btns.forEach((b) => b.classList.toggle('on', b.dataset.v === v));
        mark(f.value);
        grid.append(...btns);
        wrap.append(el('label', { text: f.label }), grid);
      }
      if (f.hidden) wrap.hidden = true;
      if (f.id) wrap.dataset.field = f.id;
      return wrap;
    }
    for (const f of opts.fields || []) body.append(field(f));
    if (opts.text) body.prepend(el('p', { class: 'dw-note', text: opts.text }));
    const foot = el('div', { class: 'dw-dialog-foot' });
    const buttons = opts.buttons || [[null, opts.cancel || 'Cancel'], ['ok', opts.ok || 'OK', true]];
    for (const [v, label, primary] of buttons) {
      foot.append(el('button', { type: 'button', class: primary ? 'primary small' : 'small', text: label, onclick: () => done(v === 'ok' ? { ...values } : v) }));
    }
    box.append(head, body, foot);
    back.append(box);
    document.body.append(back);
    W.dialogShowField = (id, show) => { const f = box.querySelector(`[data-field="${id}"]`); if (f) f.hidden = !show; };
    opts.change?.(null, { ...values }, set);

    // Drag the dialog by its title.
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = box.getBoundingClientRect();
      const ox = e.clientX - r.left, oy = e.clientY - r.top;
      box.style.position = 'fixed';
      const mv = (ev) => { box.style.left = W.clamp(ev.clientX - ox, 0, innerWidth - 80) + 'px'; box.style.top = W.clamp(ev.clientY - oy, 0, innerHeight - 40) + 'px'; box.style.margin = '0'; };
      const end = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', end); };
      addEventListener('pointermove', mv);
      addEventListener('pointerup', end);
    });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter' && !(e.target.tagName === 'TEXTAREA') && !e.target.closest?.('.dw-dialog-foot')) { e.preventDefault(); e.stopPropagation(); done(buttons.some((b) => b[0] === 'ok') ? { ...values } : buttons[buttons.length - 1][0]); }
    };
    box.addEventListener('keydown', onKey);
    openDialog = box;
    function done(v) {
      cancelAnimationFrame(raf);
      back.remove();
      openDialog = null;
      W.dialogShowField = null;
      resolve(v);
    }
    fire();
    setTimeout(() => (box.querySelector('input:not([type=range]), select') || box.querySelector('.dw-dialog-foot .primary'))?.focus({ preventScroll: true }), 30);
  });
  W.confirm = (title, text, ok = 'OK') => W.dialog({ title, text, ok }).then((v) => !!v);
  W.choose = (title, text, choices) => W.dialog({ title, text, buttons: [[null, 'Cancel'], ...choices.map(([v, l], i) => [v, l, i === 0])] });

  // ---------------------------------------------------------------- commands
  const run = (fn) => () => { if (W.dialogOpen()) return; W.finishTool(); fn(); };
  const hasSel = () => !!doc.selection;
  const unsavedOk = async () => {
    if (doc.saved || W.history.list.length <= 1) return true;
    return W.confirm('Replace this drawing?', "Your current drawing hasn't been saved. Save it first with File, Save, or continue to replace it.", 'Replace it');
  };

  async function newImageDialog() {
    if (!(await unsavedOk())) return;
    const presets = [['', 'Custom'], ['1280x720', 'HD 1280 × 720'], ['1920x1080', 'Full HD 1920 × 1080'], ['800x600', '800 × 600'], ['1080x1080', 'Square 1080 × 1080'], ['512x512', 'Icon 512 × 512'], ['1080x1920', 'Phone 1080 × 1920'], [`${screen.width}x${screen.height}`, `My screen ${screen.width} × ${screen.height}`]];
    const v = await W.dialog({
      title: 'New image', ok: 'Create',
      fields: [
        { id: 'preset', type: 'select', label: 'Size', value: '1280x720', options: presets },
        { type: 'row', fields: [{ id: 'w', type: 'number', label: 'Width', value: 1280, min: 1, max: W.MAX_SIDE, unit: 'px' }, { id: 'h', type: 'number', label: 'Height', value: 720, min: 1, max: W.MAX_SIDE, unit: 'px' }] },
        { id: 'bg', type: 'seg', label: 'Background', value: 'white', options: [['white', 'White'], ['secondary', 'Secondary color'], ['none', 'Transparent']] },
      ],
      change(id, v, set) {
        if (id === 'preset' && v.preset) { const [w, h] = v.preset.split('x').map(Number); set('w', w); set('h', h); }
        if (id === 'w' || id === 'h') set('preset', '');
      },
    });
    if (!v) return;
    const w = W.clamp(Math.round(v.w) || 1, 1, W.MAX_SIDE), h = W.clamp(Math.round(v.h) || 1, 1, W.MAX_SIDE);
    if (w * h > W.MAX_AREA) return W.toast('That is too big for a browser canvas. Try a smaller size.');
    W.newDoc(w, h, v.bg === 'white' ? '#ffffff' : v.bg === 'secondary' ? W.css(W.colors.secondary) : null);
  }

  const fileInput = el('input', { type: 'file', accept: 'image/*,.wdraw,application/json', hidden: true });
  let fileMode = 'open';
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (f) await openFile(f, fileMode);
  });
  async function openFile(f, mode) {
    try {
      if (/\.wdraw$/i.test(f.name) || f.type === 'application/json') {
        if (mode === 'layer') return W.toast('Open .wdraw files with File, Open.');
        await W.deserialize(JSON.parse(await f.text()));
        return;
      }
      const img = await W.loadImageFile(f);
      if (mode === 'layer') W.importLayer(img, W.baseName(f.name));
      else if (W.openImage(img, W.baseName(f.name))) W.toast('That picture was very big, so it was made smaller to fit.');
    } catch (e) {
      console.error(e);
      W.toast("Couldn't open that file. Try a PNG, JPG, GIF, WebP or .wdraw file.");
    }
  }
  const openDialogFile = async (mode) => {
    if (mode === 'open' && !(await unsavedOk())) return;
    fileMode = mode;
    fileInput.click();
  };

  async function exportDialog() {
    const v = await W.dialog({
      title: 'Save picture', ok: 'Save',
      fields: [
        { id: 'name', type: 'text', label: 'File name', value: W.baseName(doc.name), maxlength: 80 },
        { id: 'type', type: 'seg', label: 'Format', value: 'image/png', options: [['image/png', 'PNG'], ['image/jpeg', 'JPG'], ['image/webp', 'WebP']] },
        { id: 'q', type: 'range', label: 'Quality', min: 10, max: 100, value: 92, unit: '%', hidden: true },
        { type: 'note', text: 'PNG keeps transparency and is lossless. Use "Save with layers" in the File menu to keep editing layers later.' },
      ],
      change(id, v) { W.dialogShowField?.('q', v.type !== 'image/png'); },
    });
    if (!v) return;
    doc.name = v.name || doc.name;
    W.exportImage(v.type, v.q / 100, v.name);
    renderTitle();
  }

  async function resizeDialog() {
    const ratio = doc.w / doc.h;
    const v = await W.dialog({
      title: 'Resize image', ok: 'Resize',
      fields: [
        { id: 'by', type: 'seg', label: 'Resize by', value: 'px', options: [['pct', 'Percentage'], ['px', 'Size in pixels']] },
        { id: 'pct', type: 'range', label: 'Percentage', min: 1, max: 400, value: 100, unit: '%', hidden: true },
        { type: 'row', fields: [{ id: 'w', type: 'number', label: 'Width', value: doc.w, min: 1, max: W.MAX_SIDE, unit: 'px' }, { id: 'h', type: 'number', label: 'Height', value: doc.h, min: 1, max: W.MAX_SIDE, unit: 'px' }] },
        { id: 'keep', type: 'check', label: 'Keep proportions', value: true },
        { id: 'smooth', type: 'seg', label: 'Resampling', value: 'smooth', options: [['smooth', 'Smooth'], ['pixel', 'Pixel art (sharp)']] },
      ],
      change(id, v, set) {
        W.dialogShowField?.('pct', v.by === 'pct');
        if (id === 'pct') { set('w', Math.max(1, Math.round((doc.w * v.pct) / 100))); set('h', Math.max(1, Math.round((doc.h * v.pct) / 100))); }
        if (id === 'w' && v.keep) set('h', Math.max(1, Math.round(v.w / ratio)));
        if (id === 'h' && v.keep) set('w', Math.max(1, Math.round(v.h * ratio)));
      },
    });
    if (!v) return;
    const w = W.clamp(Math.round(v.w), 1, W.MAX_SIDE), h = W.clamp(Math.round(v.h), 1, W.MAX_SIDE);
    if (w * h > W.MAX_AREA) return W.toast('That is too big for a browser canvas.');
    if (w === doc.w && h === doc.h) return;
    W.resizeImage(w, h, v.smooth === 'smooth');
    W.fit();
  }
  async function canvasSizeDialog() {
    const v = await W.dialog({
      title: 'Canvas size', ok: 'Apply',
      fields: [
        { type: 'row', fields: [{ id: 'w', type: 'number', label: 'Width', value: doc.w, min: 1, max: W.MAX_SIDE, unit: 'px' }, { id: 'h', type: 'number', label: 'Height', value: doc.h, min: 1, max: W.MAX_SIDE, unit: 'px' }] },
        { id: 'anchor', type: 'anchor', label: 'Keep the picture at', value: '0.5,0.5' },
        { id: 'fill', type: 'check', label: 'Fill new space on the bottom layer with the secondary color', value: true },
      ],
    });
    if (!v) return;
    const w = W.clamp(Math.round(v.w), 1, W.MAX_SIDE), h = W.clamp(Math.round(v.h), 1, W.MAX_SIDE);
    if (w * h > W.MAX_AREA) return W.toast('That is too big for a browser canvas.');
    const [ax, ay] = v.anchor.split(',').map(Number);
    W.canvasSize(w, h, ax, ay, v.fill ? W.css(W.colors.secondary) : null);
    W.fit();
  }
  async function layerPropsDialog() {
    const l = W.activeLayer();
    const before = W.beginProp();
    const live = () => W.activeLayer();
    const v = await W.dialog({
      title: 'Layer properties', ok: 'Save',
      fields: [
        { id: 'name', type: 'text', label: 'Name', value: l.name, maxlength: 60 },
        { id: 'visible', type: 'check', label: 'Visible', value: l.visible },
        { id: 'blend', type: 'select', label: 'Blend mode', value: l.blend, options: W.BLENDS.map(([n, v]) => [v, n]) },
        { id: 'opacity', type: 'range', label: 'Opacity', min: 0, max: 100, value: Math.round(l.opacity * 100), unit: '%' },
      ],
      preview(v) { const x = live(); x.visible = v.visible; x.blend = v.blend; x.opacity = v.opacity / 100; W.render(); },
    });
    if (!v) { W.restore(before); W.render(); return; }
    live().name = (v.name || '').trim() || l.name;
    W.endProp('Layer properties', before);
    W.emit('layers');
  }
  async function rotateZoomDialog() {
    const l = W.activeLayer();
    const v = await W.dialog({
      title: 'Rotate / zoom layer', ok: 'Apply', side: true,
      fields: [
        { id: 'angle', type: 'range', label: 'Angle', min: -180, max: 180, value: 0, unit: '°' },
        { id: 'zoom', type: 'range', label: 'Zoom', min: 5, max: 400, value: 100, unit: '%' },
        { id: 'panX', type: 'range', label: 'Move sideways', min: -doc.w, max: doc.w, value: 0, unit: 'px' },
        { id: 'panY', type: 'range', label: 'Move up / down', min: -doc.h, max: doc.h, value: 0, unit: 'px' },
      ],
      preview(v) { W.override = { id: l.id, canvas: W.rotateZoomCanvas(l.canvas, v) }; W.render(); },
    });
    W.override = null;
    if (v) W.commitLayerCanvas('Rotate / zoom layer', l, W.rotateZoomCanvas(l.canvas, v));
    W.render();
  }
  async function runFilter(def) {
    W.finishTool();
    const l = W.activeLayer();
    if (!l) return;
    if (!def.params) {
      const r = W.filterResult(l, def, {});
      W.commitLayerCanvas(def.name, l, r.canvas, r.rect);
      return;
    }
    const v = await W.dialog({
      title: def.name, ok: 'Apply', side: true,
      fields: def.params.map((p) => ({ ...p })),
      preview(v) { const r = W.filterResult(l, def, v); W.override = { id: l.id, canvas: r.canvas }; W.render(); },
    });
    W.override = null;
    if (v) { const r = W.filterResult(l, def, v); W.commitLayerCanvas(def.name, l, r.canvas, r.rect); }
    W.render();
  }
  async function pasteFrom(where) {
    W.pasteCanvas(await W.readClipboard(), where);
  }
  function shortcutsDialog() {
    const rows = [
      ['Tools', 'V move pixels · M move selection · S select (press again to switch shape) · W magic wand · Z zoom · H pan · B brush · P pencil · E eraser · F fill · G gradient · I color picker · K clone · R recolor · U push · Q liquify · T text · L line · O shapes'],
      ['Brush size', '[ and ] (hold Shift for bigger steps)'],
      ['Colors', 'X swaps primary and secondary · D resets to black and white'],
      ['Pan and zoom', 'Hold Space and drag, middle mouse, two fingers, Ctrl + scroll or pinch to zoom'],
      ['Selections', 'Ctrl adds, Alt subtracts, Ctrl+Alt intersects · Ctrl+A all · Ctrl+D none · Ctrl+I invert'],
      ['Finish or cancel', 'Enter finishes a line, shape, text or move · Esc cancels it'],
    ];
    W.dialog({ title: 'Keyboard shortcuts', wide: true, buttons: [['ok', 'Done', true]], fields: [{ type: 'html', html: rows.map(([a, b]) => `<p><b>${a}</b><br>${b}</p>`).join('') }] });
  }

  const MENUS = [
    ['File', [
      ['New…', 'Alt+N', newImageDialog],
      ['Open…', 'Ctrl+O', () => openDialogFile('open')],
      ['Import image as layer…', '', () => openDialogFile('layer')],
      '-',
      ['Save as PNG', 'Ctrl+S', () => W.exportImage('image/png')],
      ['Save as…', 'Ctrl+Shift+S', exportDialog],
      ['Save with layers (.wdraw)', '', W.saveLayered],
    ]],
    ['Edit', [
      ['Undo', 'Ctrl+Z', W.undo, () => W.history.pos > 1],
      ['Redo', 'Ctrl+Y', W.redo, () => W.history.pos < W.history.list.length],
      '-',
      ['Cut', 'Ctrl+X', W.cut],
      ['Copy', 'Ctrl+C', () => W.copy(false)],
      ['Copy merged', 'Ctrl+Shift+C', () => W.copy(true)],
      ['Paste', 'Ctrl+V', () => pasteFrom('layer')],
      ['Paste into new layer', 'Ctrl+Shift+V', () => pasteFrom('newlayer')],
      ['Paste into new image', 'Ctrl+Alt+V', () => pasteFrom('image')],
      '-',
      ['Select all', 'Ctrl+A', W.selectAll],
      ['Deselect', 'Ctrl+D', W.deselect, hasSel],
      ['Invert selection', 'Ctrl+I', W.invertSelection],
      '-',
      ['Erase selection', 'Delete', W.eraseSelection],
      ['Fill selection', 'Backspace', () => W.fillSelection(W.css(W.colors.primary))],
      ['Crop to selection', 'Ctrl+Shift+X', W.cropToSelection, hasSel],
    ]],
    ['View', [
      ['Zoom in', 'Ctrl+=', () => W.zoomStep(1)],
      ['Zoom out', 'Ctrl+-', () => W.zoomStep(-1)],
      ['Fit to window', 'Ctrl+0', () => W.fit(false)],
      ['Actual size', 'Ctrl+1', W.actualSize],
      '-',
      ['Pixel grid', "Ctrl+'", () => { W.view.grid = !W.view.grid; W.render(); if (W.view.grid && W.view.zoom < 6) W.toast('The grid shows when you zoom in to 600% or more.'); }, null, () => W.view.grid],
      ['Keyboard shortcuts', '?', shortcutsDialog],
    ]],
    ['Image', [
      ['Resize…', 'Ctrl+R', resizeDialog],
      ['Canvas size…', 'Ctrl+Shift+R', canvasSizeDialog],
      ['Crop to selection', '', W.cropToSelection, hasSel],
      '-',
      ['Flip horizontal', '', () => W.flipImage(true)],
      ['Flip vertical', '', () => W.flipImage(false)],
      ['Rotate 90° right', 'Ctrl+H', () => { W.rotateImage(90); W.fit(); }],
      ['Rotate 90° left', 'Ctrl+G', () => { W.rotateImage(-90); W.fit(); }],
      ['Rotate 180°', 'Ctrl+J', () => W.rotateImage(180)],
      '-',
      ['Flatten', 'Ctrl+Shift+F', W.flattenImage, () => doc.layers.length > 1],
    ]],
    ['Layers', [
      ['Add new layer', 'Ctrl+Shift+L', W.addLayer],
      ['Delete layer', '', W.deleteLayer, () => doc.layers.length > 1],
      ['Duplicate layer', 'Ctrl+Shift+D', W.duplicateLayer],
      ['Merge layer down', 'Ctrl+M', W.mergeDown, () => doc.active > 0],
      ['Import from file…', '', () => openDialogFile('layer')],
      '-',
      ['Flip layer horizontal', '', () => W.flipLayer(true)],
      ['Flip layer vertical', '', () => W.flipLayer(false)],
      ['Rotate / zoom layer…', '', rotateZoomDialog],
      '-',
      ['Move layer up', 'Alt+PageUp', () => W.moveLayer(1), () => doc.active < doc.layers.length - 1],
      ['Move layer down', 'Alt+PageDown', () => W.moveLayer(-1), () => doc.active > 0],
      ['Layer properties…', 'F4', layerPropsDialog],
    ]],
    ['Adjustments', W.ADJUSTMENTS.map((d) => [d.name + (d.params ? '…' : ''), d.key || '', () => runFilter(d)])],
    ['Effects', W.EFFECTS.map((d) => (d.group ? { group: d.group } : [d.name + (d.params ? '…' : ''), '', () => runFilter(d)]))],
  ];

  // ---------------------------------------------------------------- building the page
  let root, built = false;
  const parts = {};
  function build() {
    root = document.getElementById('dw-pane-draw') || document.getElementById('view-draw');
    root.innerHTML = '';
    const menubar = el('div', { class: 'dw-menus', role: 'menubar' });
    MENUS.forEach(([name, items]) => {
      const b = el('button', { type: 'button', class: 'dw-menu-btn', text: name });
      b.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(b, items); });
      b.addEventListener('pointerenter', () => { if (openMenu && openMenu.btn !== b) toggleMenu(b, items); });
      menubar.append(b);
    });
    parts.title = el('div', { class: 'dw-title' });
    parts.undo = el('button', { type: 'button', class: 'iconbtn', title: 'Undo (Ctrl+Z)', html: icon('undo'), onclick: () => W.undo() });
    parts.redo = el('button', { type: 'button', class: 'iconbtn', title: 'Redo (Ctrl+Y)', html: icon('redo'), onclick: () => W.redo() });
    parts.zoomBtn = el('button', { type: 'button', class: 'dw-zoom', title: 'Zoom' });
    parts.zoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMenu(parts.zoomBtn, [
        ['Fit to window', 'Ctrl+0', () => W.fit(false)], ['Actual size', 'Ctrl+1', W.actualSize], '-',
        ...[25, 50, 100, 200, 400, 800, 1600].map((z) => [`${z}%`, '', () => W.setZoom(z / 100)]),
      ]);
    });
    const top = el('header', { class: 'dw-top' },
      el('div', { class: 'dw-brand', html: icon('brush') }),
      menubar,
      parts.title,
      el('div', { class: 'dw-top-right' },
        parts.undo, parts.redo, el('span', { class: 'dw-sep' }),
        el('button', { type: 'button', class: 'iconbtn', title: 'Zoom out', html: icon('minus'), onclick: () => W.zoomStep(-1) }),
        parts.zoomBtn,
        el('button', { type: 'button', class: 'iconbtn', title: 'Zoom in', html: icon('plus'), onclick: () => W.zoomStep(1) }),
        el('button', { type: 'button', class: 'iconbtn', title: 'Fit to window', html: icon('fit'), onclick: () => W.fit(false) }),
        el('span', { class: 'dw-sep' }),
        el('button', { type: 'button', class: 'iconbtn dw-panels-btn', title: 'Colors, layers and history', html: icon('panels'), onclick: () => root.classList.toggle('dw-side-open') }),
        el('button', { type: 'button', class: 'primary small dw-save', title: 'Save as PNG (Ctrl+S)', html: icon('save') + '<span>Save</span>', onclick: run(() => W.exportImage('image/png')) }),
      ));

    parts.opts = el('div', { class: 'dw-opts' });

    // Toolbox.
    parts.tools = el('div', { class: 'dw-toolgrid' });
    for (const id of W.TOOL_ORDER) {
      const t = W.tools.find((x) => x.id === id);
      const b = el('button', { type: 'button', class: 'dw-tool', 'data-tool': id, title: `${t.name} (${t.key})`, 'aria-label': t.name, html: icon(t.icon) });
      b.addEventListener('click', () => W.setTool(id));
      parts.tools.append(b);
    }
    parts.swPrimary = el('button', { type: 'button', class: 'dw-sw primary-sw', title: 'Primary color (click to edit)' });
    parts.swSecondary = el('button', { type: 'button', class: 'dw-sw secondary-sw', title: 'Secondary color (click to edit)' });
    parts.swPrimary.addEventListener('click', () => editColor('primary'));
    parts.swSecondary.addEventListener('click', () => editColor('secondary'));
    const swatches = el('div', { class: 'dw-swatches' },
      parts.swSecondary, parts.swPrimary,
      el('button', { type: 'button', class: 'dw-mini swap', title: 'Swap colors (X)', html: icon('swap'), onclick: () => W.swapColors() }),
      el('button', { type: 'button', class: 'dw-mini reset', title: 'Black and white (D)', html: icon('reset'), onclick: () => { W.setColor('primary', [0, 0, 0, 1]); W.setColor('secondary', [255, 255, 255, 1]); } }));
    const toolbox = el('aside', { class: 'dw-toolbox' }, parts.tools, swatches);

    // Stage.
    parts.main = el('canvas', { class: 'dw-canvas' });
    parts.over = el('canvas', { class: 'dw-overlay' });
    parts.textBox = el('div', { class: 'dw-textbox', hidden: true });
    parts.textArea = el('textarea', { rows: 2, placeholder: 'Type your text', spellcheck: 'true' });
    parts.textBox.append(parts.textArea, el('div', { class: 'dw-textbox-foot' },
      el('span', { class: 'muted', text: 'Ctrl+Enter to finish' }),
      el('button', { type: 'button', class: 'small', text: 'Cancel', onclick: () => W.tool?.cancel?.() }),
      el('button', { type: 'button', class: 'primary small', text: 'Done', onclick: () => W.finishTool() })));
    parts.drop = el('div', { class: 'dw-drop', hidden: true, html: `${icon('save')}<p>Drop a picture to open it</p>` });
    parts.stage = el('div', { class: 'dw-stage', tabindex: '0' }, parts.main, parts.over, parts.textBox, parts.drop);

    // Side panels.
    parts.picker = buildPicker();
    parts.layers = el('div', { class: 'dw-layer-list' });
    parts.layerOpacity = el('input', { type: 'range', min: 0, max: 100, value: 100 });
    parts.layerOpacityNum = el('span', { class: 'dw-fnum-s' });
    parts.layerBlend = el('select', {}, W.BLENDS.map(([n, v]) => el('option', { value: v, text: n })));
    const lbtn = (ic, title, fn) => el('button', { type: 'button', class: 'iconbtn', title, html: icon(ic), onclick: run(fn) });
    const layerPane = el('div', { class: 'dw-pane', 'data-pane': 'layers' },
      parts.layers,
      el('div', { class: 'dw-layer-props' },
        el('div', { class: 'dw-lp-row' }, el('span', { text: 'Opacity' }), parts.layerOpacity, parts.layerOpacityNum),
        el('div', { class: 'dw-lp-row' }, el('span', { text: 'Blend' }), parts.layerBlend)),
      el('div', { class: 'dw-layer-btns' },
        lbtn('plus', 'Add new layer', W.addLayer), lbtn('copy', 'Duplicate layer', W.duplicateLayer), lbtn('merge', 'Merge layer down', W.mergeDown),
        lbtn('up', 'Move layer up', () => W.moveLayer(1)), lbtn('down', 'Move layer down', () => W.moveLayer(-1)),
        lbtn('gear', 'Layer properties', layerPropsDialog), lbtn('trash', 'Delete layer', W.deleteLayer)));
    parts.history = el('div', { class: 'dw-history' });
    const historyPane = el('div', { class: 'dw-pane', 'data-pane': 'history', hidden: true }, parts.history,
      el('div', { class: 'dw-layer-btns' }, el('button', { type: 'button', class: 'iconbtn', title: 'Undo', html: icon('undo'), onclick: () => W.undo() }), el('button', { type: 'button', class: 'iconbtn', title: 'Redo', html: icon('redo'), onclick: () => W.redo() })));
    const tabs = el('div', { class: 'seg dw-side-tabs' });
    for (const [id, label] of [['layers', 'Layers'], ['history', 'History']]) {
      tabs.append(el('button', { type: 'button', 'data-pane': id, class: id === 'layers' ? 'on' : '', text: label, onclick: () => {
        tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.pane === id));
        layerPane.hidden = id !== 'layers';
        historyPane.hidden = id !== 'history';
      } }));
    }
    const side = el('aside', { class: 'dw-side' },
      el('section', { class: 'dw-panel' }, parts.picker),
      el('section', { class: 'dw-panel grow' }, tabs, layerPane, historyPane),
      el('button', { type: 'button', class: 'dw-side-close iconbtn', title: 'Close', html: icon('close'), onclick: () => root.classList.remove('dw-side-open') }));

    parts.hint = el('span', { class: 'dw-hint' });
    parts.pos = el('span');
    parts.sel = el('span');
    parts.size = el('span');
    const status = el('footer', { class: 'dw-status' }, parts.hint, el('span', { class: 'rail-spacer' }), parts.sel, parts.pos, parts.size);

    root.append(el('div', { class: 'dw' }, top, parts.opts, el('div', { class: 'dw-body' }, toolbox, parts.stage, side), status), fileInput);

    wireLayerProps();
    wireStage();
    wireText();
    W.mountView(parts.stage, parts.main, parts.over);
  }

  // ---------------------------------------------------------------- menus
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.pop.remove();
    openMenu.btn.classList.remove('open');
    openMenu = null;
  }
  function toggleMenu(btn, items) {
    if (openMenu?.btn === btn) return closeMenu();
    closeMenu();
    const pop = el('div', { class: 'dw-pop', role: 'menu' });
    for (const it of items) {
      if (it === '-') { pop.append(el('div', { class: 'dw-pop-sep' })); continue; }
      if (it.group) { pop.append(el('div', { class: 'dw-pop-group', text: it.group })); continue; }
      const [label, key, fn, enabled, checked] = it;
      const ok = !enabled || enabled();
      const b = el('button', { type: 'button', role: 'menuitem', class: 'dw-pop-item' + (checked?.() ? ' checked' : ''), disabled: !ok },
        el('span', { text: label }), key ? el('kbd', { text: key }) : null);
      b.addEventListener('click', () => { closeMenu(); run(fn)(); });
      pop.append(b);
    }
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.min(r.left, innerWidth - pop.offsetWidth - 8) + 'px';
    pop.style.top = r.bottom + 4 + 'px';
    pop.style.maxHeight = innerHeight - r.bottom - 16 + 'px';
    btn.classList.add('open');
    openMenu = { btn, pop };
  }
  document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.pop.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenu(); });

  // ---------------------------------------------------------------- tool options bar
  const SIZE_OPT = (label, key, min, max, unit, log) => ({ label, key, type: 'range', min, max, unit, log });
  const OPTS = {
    size: SIZE_OPT('Size', 'size', 1, 500, 'px', true),
    hardness: SIZE_OPT('Hardness', 'hardness', 0, 100, '%'),
    opacity: SIZE_OPT('Opacity', 'opacity', 1, 100, '%'),
    tolerance: SIZE_OPT('Tolerance', 'tolerance', 0, 100, '%'),
    strength: SIZE_OPT('Strength', 'strength', 1, 100, '%'),
    sym: { label: 'Symmetry', key: 'sym', type: 'select', options: () => W.SYMMETRY },
    liqMode: { label: 'Mode', key: 'liqMode', type: 'seg', options: W.LIQUIFY },
    lineWidth: SIZE_OPT('Width', 'lineWidth', 1, 200, 'px', true),
    fontSize: SIZE_OPT('Size', 'fontSize', 4, 400, 'px', true),
    aa: { label: 'Smooth edges', key: 'aa', type: 'toggle' },
    pressure: { label: 'Pen pressure', key: 'pressure', type: 'toggle' },
    bold: { label: 'B', key: 'bold', type: 'toggle', cls: 'b', title: 'Bold' },
    italic: { label: 'I', key: 'italic', type: 'toggle', cls: 'i', title: 'Italic' },
    underline: { label: 'U', key: 'underline', type: 'toggle', cls: 'u', title: 'Underline' },
    flood: { label: 'Fill mode', key: 'flood', type: 'seg', options: [['contiguous', 'Connected'], ['global', 'Everywhere']] },
    sample: { label: 'Sample', key: 'sample', type: 'seg', options: [['layer', 'Layer'], ['image', 'Image']] },
    selMode: { label: 'Mode', key: 'selMode', type: 'seg', options: [['replace', 'New'], ['add', 'Add'], ['subtract', 'Subtract'], ['intersect', 'Intersect'], ['xor', 'Flip']] },
    gradType: { label: 'Type', key: 'gradType', type: 'seg', options: [['linear', 'Linear'], ['reflected', 'Mirrored'], ['radial', 'Radial'], ['conic', 'Conic']] },
    gradMode: { label: 'Mode', key: 'gradMode', type: 'seg', options: [['color', 'Colors'], ['alpha', 'Transparency']] },
    arrow: { label: 'Arrows', key: 'arrow', type: 'seg', options: [['none', 'None'], ['end', 'End'], ['both', 'Both']] },
    dash: { label: 'Style', key: 'dash', type: 'seg', options: [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']] },
    shapeFill: { label: 'Draw', key: 'shapeFill', type: 'seg', options: [['outline', 'Outline'], ['fill', 'Fill'], ['both', 'Both']] },
    align: { label: 'Align', key: 'align', type: 'seg', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] },
    pickSize: { label: 'Sample size', key: 'pickSize', type: 'seg', options: [['1', '1 px'], ['3', '3 × 3'], ['5', '5 × 5'], ['11', '11 × 11']] },
    pickAfter: { label: 'After picking', key: 'pickAfter', type: 'seg', options: [['stay', 'Keep tool'], ['back', 'Previous tool']] },
    shape: { label: 'Shape', key: 'shape', type: 'select', options: () => W.SHAPES },
    font: { label: 'Font', key: 'font', type: 'select', options: () => W.FONTS },
  };
  const optControls = {};
  function renderOptions() {
    const t = W.tool;
    parts.opts.innerHTML = '';
    for (const k in optControls) delete optControls[k];
    parts.opts.append(el('div', { class: 'dw-opt-tool', html: `${icon(t.icon)}<span>${t.name}</span>` }));
    for (const id of t.options || []) {
      const o = OPTS[id];
      if (!o) continue;
      const val = W.opts[o.key];
      let c;
      if (o.type === 'range') {
        const toT = (v) => (o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min)) * 1000;
        const fromT = (t2) => Math.round(o.log ? o.min * Math.pow(o.max / o.min, t2 / 1000) : o.min + (t2 / 1000) * (o.max - o.min));
        const rng = el('input', { type: 'range', min: 0, max: 1000, value: toT(val) });
        const num = el('input', { type: 'number', min: o.min, max: o.max, value: val });
        rng.addEventListener('input', () => { const v = fromT(Number(rng.value)); num.value = v; W.setOpt(o.key, v); });
        num.addEventListener('change', () => { const v = W.clamp(Math.round(Number(num.value) || o.min), o.min, o.max); num.value = v; rng.value = toT(v); W.setOpt(o.key, v); });
        optControls[o.key] = (v) => { num.value = v; rng.value = toT(v); };
        c = el('label', { class: 'dw-opt range' }, el('span', { text: o.label }), rng, el('span', { class: 'dw-unit' }, num, el('i', { text: o.unit })));
      } else if (o.type === 'toggle') {
        const b = el('button', { type: 'button', class: 'dw-toggle ' + (o.cls || '') + (val ? ' on' : ''), title: o.title || o.label, text: o.label, 'aria-pressed': String(!!val) });
        b.addEventListener('click', () => { const v = !W.opts[o.key]; W.setOpt(o.key, v); b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); });
        c = el('div', { class: 'dw-opt' }, b);
      } else if (o.type === 'seg') {
        const seg = el('div', { class: 'seg' });
        for (const [v, l] of o.options) {
          seg.append(el('button', { type: 'button', class: String(val) === v ? 'on' : '', text: l, onclick: (e) => {
            W.setOpt(o.key, v);
            seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
          } }));
        }
        c = el('div', { class: 'dw-opt' }, el('span', { text: o.label }), seg);
      } else if (o.type === 'select') {
        const s = el('select', {}, o.options().map(([v, l]) => el('option', { value: v, text: l })));
        s.value = val;
        if (o.key === 'font') s.style.fontFamily = val;
        s.addEventListener('change', () => { W.setOpt(o.key, s.value); if (o.key === 'font') s.style.fontFamily = s.value; });
        c = el('label', { class: 'dw-opt' }, el('span', { text: o.label }), s);
      }
      parts.opts.append(c);
    }
    if (!(t.options || []).length || t.id === 'move' || t.id === 'movesel') parts.opts.append(el('span', { class: 'dw-opt-tip', text: t.tip }));
    parts.hint.textContent = t.tip || '';
    parts.tools.querySelectorAll('.dw-tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === t.id));
    parts.over.style.cursor = t.cursor || 'crosshair';
  }

  // ---------------------------------------------------------------- color picker
  let editing = 'primary';
  const hsv = { h: 0, s: 0, v: 0, a: 1 };
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
  }
  function hsvToRgb(h, s, v) {
    const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [Math.round(f(5) * 255), Math.round(f(3) * 255), Math.round(f(1) * 255)];
  }
  const hex = (c) => '#' + c.slice(0, 3).map((v) => (v | 0).toString(16).padStart(2, '0')).join('');
  const PALETTE = ['#000000', '#404040', '#808080', '#c0c0c0', '#ffffff', '#7f1d1d', '#dc2626', '#f87171', '#9a3412', '#f97316', '#fdba74', '#a16207',
    '#facc15', '#fef08a', '#3f6212', '#65a30d', '#22c55e', '#86efac', '#115e59', '#14b8a6', '#06b6d4', '#a5f3fc', '#1e3a8a', '#2563eb',
    '#60a5fa', '#3730a3', '#6366f1', '#7c3aed', '#a78bfa', '#86198f', '#d946ef', '#db2777', '#f9a8d4', '#d8456f', '#78350f', '#d6b48c'];
  let recent = [];
  try { recent = JSON.parse(localStorage.getItem('wd_draw_recent')) || []; } catch {}
  function buildPicker() {
    const sv = el('div', { class: 'dw-sv' }, el('div', { class: 'dw-sv-white' }), el('div', { class: 'dw-sv-black' }), el('i', { class: 'dw-thumb' }));
    const hue = el('div', { class: 'dw-bar dw-hue' }, el('i', { class: 'dw-thumb' }));
    const alpha = el('div', { class: 'dw-bar dw-alpha' }, el('div', { class: 'dw-alpha-fill' }), el('i', { class: 'dw-thumb' }));
    const hexIn = el('input', { class: 'dw-hex', maxlength: 9, spellcheck: 'false', title: 'Hex color' });
    const aIn = el('input', { class: 'dw-anum', type: 'number', min: 0, max: 100, title: 'Opacity %' });
    const which = el('div', { class: 'seg dw-which' },
      el('button', { type: 'button', 'data-w': 'primary', text: 'Primary', onclick: () => editColor('primary') }),
      el('button', { type: 'button', 'data-w': 'secondary', text: 'Secondary', onclick: () => editColor('secondary') }));
    const pal = el('div', { class: 'dw-palette' });
    const rec = el('div', { class: 'dw-palette recent' });
    const sw = (c) => {
      const b = el('button', { type: 'button', class: 'dw-chip', title: `${c} (right-click for secondary)` });
      b.style.background = c;
      const rgb = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      b.addEventListener('click', () => W.setColor(editing, [...rgb, 1]));
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); W.setColor('secondary', [...rgb, 1]); });
      return b;
    };
    PALETTE.forEach((c) => pal.append(sw(c)));
    const wrap = el('div', { class: 'dw-picker' }, which, sv, hue, alpha,
      el('div', { class: 'dw-hexrow' }, el('span', { class: 'dw-cur' }), hexIn, el('span', { class: 'dw-unit' }, aIn, el('i', { text: '%' }))),
      pal, el('div', { class: 'dw-rec-label muted', text: 'Recent' }), rec);
    let fromPicker = false;
    const push = () => {
      const [r, g, b] = hsvToRgb(hsv.h, hsv.s, hsv.v);
      fromPicker = true;
      W.setColor(editing, [r, g, b, Math.round(hsv.a * 100) / 100]);
      fromPicker = false;
    };
    const drag = (elm, fn) => {
      elm.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        elm.setPointerCapture(e.pointerId);
        const r = elm.getBoundingClientRect();
        const at = (ev) => fn(W.clamp((ev.clientX - r.left) / r.width, 0, 1), W.clamp((ev.clientY - r.top) / r.height, 0, 1));
        at(e);
        const mv = (ev) => at(ev);
        const up = () => { elm.removeEventListener('pointermove', mv); elm.removeEventListener('pointerup', up); addRecent(W.colors[editing]); };
        elm.addEventListener('pointermove', mv);
        elm.addEventListener('pointerup', up);
      });
    };
    drag(sv, (x, y) => { hsv.s = x; hsv.v = 1 - y; push(); });
    drag(hue, (x) => { hsv.h = x * 360; push(); });
    drag(alpha, (x) => { hsv.a = Math.round(x * 100) / 100; push(); });
    hexIn.addEventListener('change', () => {
      let v = hexIn.value.trim().replace(/^#/, '');
      if (v.length === 3) v = v.split('').map((c) => c + c).join('');
      if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) { syncPicker(); return; }
      const c = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
      const a = v.length === 8 ? Math.round((parseInt(v.slice(6), 16) / 255) * 100) / 100 : W.colors[editing][3];
      W.setColor(editing, [...c, a]);
      addRecent(W.colors[editing]);
    });
    aIn.addEventListener('change', () => { const c = W.colors[editing].slice(); c[3] = W.clamp(Number(aIn.value) || 0, 0, 100) / 100; W.setColor(editing, c); });

    function syncPicker() {
      const c = W.colors[editing];
      if (!fromPicker) {
        const [h, s, v] = rgbToHsv(c[0], c[1], c[2]);
        if (s > 0 && v > 0) hsv.h = h;
        if (v > 0) hsv.s = s;
        hsv.v = v;
        hsv.a = c[3];
      }
      const pure = hsvToRgb(hsv.h, 1, 1);
      sv.style.background = `rgb(${pure})`;
      sv.querySelector('.dw-thumb').style.cssText = `left:${hsv.s * 100}%;top:${(1 - hsv.v) * 100}%;background:${W.cssOpaque(c)}`;
      hue.querySelector('.dw-thumb').style.left = (hsv.h / 360) * 100 + '%';
      alpha.querySelector('.dw-alpha-fill').style.background = `linear-gradient(90deg, rgba(${c.slice(0, 3)},0), rgb(${c.slice(0, 3)}))`;
      alpha.querySelector('.dw-thumb').style.left = c[3] * 100 + '%';
      if (document.activeElement !== hexIn) hexIn.value = hex(c);
      if (document.activeElement !== aIn) aIn.value = Math.round(c[3] * 100);
      wrap.querySelector('.dw-cur').style.setProperty('--c', W.css(c));
      which.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.w === editing));
    }
    function renderRecent() {
      rec.innerHTML = '';
      recent.forEach((c) => rec.append(sw(c)));
      rec.previousSibling.hidden = !recent.length;
    }
    W.on('colors', () => { syncPicker(); syncSwatches(); });
    W._syncPicker = syncPicker;
    W._renderRecent = renderRecent;
    setTimeout(() => { syncPicker(); renderRecent(); });
    return wrap;
  }
  function addRecent(c) {
    const h = hex(c);
    recent = [h, ...recent.filter((x) => x !== h)].slice(0, 12);
    try { localStorage.setItem('wd_draw_recent', JSON.stringify(recent)); } catch {}
    W._renderRecent?.();
  }
  function editColor(which) {
    editing = which;
    W._syncPicker?.();
    syncSwatches();
    root?.classList.add('dw-side-open-color');
  }
  function syncSwatches() {
    if (!parts.swPrimary) return;
    parts.swPrimary.style.setProperty('--c', W.css(W.colors.primary));
    parts.swSecondary.style.setProperty('--c', W.css(W.colors.secondary));
    parts.swPrimary.classList.toggle('editing', editing === 'primary');
    parts.swSecondary.classList.toggle('editing', editing === 'secondary');
  }
  // Remember colors that were actually used for painting.
  W.on('history', () => {
    const e = W.history.list[W.history.pos - 1];
    if (e && /Paintbrush|Pencil|Fill|Line|Shapes|Text|Gradient/.test(e.name)) addRecent(W.colors.primary);
  });

  // ---------------------------------------------------------------- layers panel
  let thumbTimer = 0;
  function renderLayers() {
    if (!parts.layers) return;
    parts.layers.innerHTML = '';
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      const th = el('canvas', { class: 'dw-thumbc', width: 56, height: 42 });
      const name = el('span', { class: 'dw-lname', text: l.name, title: 'Double-click to rename' });
      const eye = el('button', { type: 'button', class: 'dw-eye' + (l.visible ? '' : ' off'), title: l.visible ? 'Hide layer' : 'Show layer', html: icon(l.visible ? 'eye' : 'eyeoff') });
      const row = el('div', { class: 'dw-layer' + (i === doc.active ? ' on' : ''), 'data-i': i }, eye, th, el('div', { class: 'dw-lmeta' }, name, el('span', { class: 'muted', text: `${Math.round(l.opacity * 100)}%${l.blend !== 'source-over' ? ' · ' + W.BLENDS.find((b) => b[1] === l.blend)[0] : ''}` })));
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        W.finishTool();
        const before = W.beginProp();
        doc.layers[i].visible = !doc.layers[i].visible;
        W.endProp(doc.layers[i].visible ? 'Show layer' : 'Hide layer', before);
        renderLayers();
      });
      row.addEventListener('click', () => { if (doc.active !== i) W.setActive(i); });
      name.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const inp = el('input', { class: 'dw-rename', value: l.name, maxlength: 60 });
        name.replaceWith(inp);
        inp.focus();
        inp.select();
        let finished = false;
        const end = (ok) => {
          if (finished) return;
          finished = true;
          if (ok && inp.value.trim() && inp.value.trim() !== l.name) {
            const before = W.beginProp();
            doc.layers[i].name = inp.value.trim();
            W.endProp('Rename layer', before);
          }
          renderLayers();
        };
        inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') end(true); if (ev.key === 'Escape') end(false); });
        inp.addEventListener('blur', () => end(true));
      });
      parts.layers.append(row);
    }
    drawThumbs();
    const l = W.activeLayer();
    if (l) {
      parts.layerOpacity.value = Math.round(l.opacity * 100);
      parts.layerOpacityNum.textContent = Math.round(l.opacity * 100) + '%';
      parts.layerBlend.value = l.blend;
    }
  }
  function drawThumbs() {
    if (!parts.layers) return;
    parts.layers.querySelectorAll('.dw-layer').forEach((row) => {
      const l = doc.layers[Number(row.dataset.i)];
      const c = row.querySelector('canvas');
      if (!l || !c) return;
      const s = Math.min(c.width / doc.w, c.height / doc.h);
      const x = c.getContext('2d');
      x.clearRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'high';
      const w = doc.w * s, h = doc.h * s;
      x.drawImage(W.layerSource(l), (c.width - w) / 2, (c.height - h) / 2, w, h);
    });
  }
  W.on('history', () => { clearTimeout(thumbTimer); thumbTimer = setTimeout(renderLayers, 60); });
  W.on('layers', () => { clearTimeout(thumbTimer); thumbTimer = setTimeout(renderLayers, 30); });
  function wireLayerProps() {
    let before = null;
    const begin = () => { if (!before) { W.finishTool(); before = W.beginProp(); } };
    const end = (name) => { if (before) { W.endProp(name, before); before = null; } };
    parts.layerOpacity.addEventListener('pointerdown', begin);
    parts.layerOpacity.addEventListener('keydown', begin);
    parts.layerOpacity.addEventListener('input', () => {
      begin();
      const l = W.activeLayer();
      l.opacity = Number(parts.layerOpacity.value) / 100;
      parts.layerOpacityNum.textContent = parts.layerOpacity.value + '%';
      W.render();
    });
    parts.layerOpacity.addEventListener('change', () => end('Layer opacity'));
    parts.layerBlend.addEventListener('change', () => {
      begin();
      W.activeLayer().blend = parts.layerBlend.value;
      end('Blend mode');
    });
  }

  // ---------------------------------------------------------------- history panel
  function renderHistory() {
    if (!parts.history) return;
    const H = W.history;
    parts.history.innerHTML = '';
    H.list.forEach((e, i) => {
      const b = el('button', { type: 'button', class: 'dw-hist' + (i === H.pos - 1 ? ' on' : '') + (i >= H.pos ? ' future' : ''), text: e.name });
      b.addEventListener('click', () => W.goto(i));
      parts.history.append(b);
    });
    parts.history.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    parts.undo.disabled = H.pos <= 1;
    parts.redo.disabled = H.pos >= H.list.length;
  }
  W.on('history', renderHistory);

  // ---------------------------------------------------------------- status
  function renderTitle() {
    if (parts.title) parts.title.textContent = `${doc.name} · ${doc.w} × ${doc.h}`;
    if (parts.size) parts.size.textContent = `${doc.w} × ${doc.h}`;
  }
  function renderZoom() { if (parts.zoomBtn) parts.zoomBtn.textContent = Math.round(W.view.zoom * 100) + '%'; }
  function renderStatus() {
    if (!parts.pos) return;
    const p = W.pointer;
    parts.pos.textContent = p ? `${Math.floor(p.x)}, ${Math.floor(p.y)}` : '';
    const live = W.tool?.statusText?.();
    const s = doc.selection;
    parts.sel.textContent = live || (s ? `Selection ${s.bounds.w} × ${s.bounds.h}` : '');
  }
  W.on('zoom', renderZoom);
  W.on('resize', renderTitle);
  W.on('doc', renderTitle);
  W.on('status', renderStatus);
  W.on('history', renderStatus);
  W.on('tool', () => { renderOptions(); renderStatus(); });
  W.on('opts', (k) => { if (optControls[k]) optControls[k](W.opts[k]); });
  // A pending line or text follows the primary color.
  W.on('colors', (which) => {
    const o = W.tool?.obj;
    if (o && 'color' in o && which !== 'secondary') { o.color = W.colors.primary.slice(); W.tool.refresh(); }
  });

  // ---------------------------------------------------------------- brush cursor
  W.drawCursor = (ctx) => {
    const p = W.pointer;
    if (!p || !W.tool?.brushCursor || stageMode === 'pan') return;
    const r = (W.opts.size / 2) * W.view.zoom;
    if (r < 2) return;
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(0,0,0,.5)';
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.stroke();
  };

  // ---------------------------------------------------------------- stage input
  let stageMode = null, spaceDown = false, downBtn = 0;
  const pointers = new Map();
  let pinch = null, panLast = null;
  function P(e) {
    const d = W.toDoc(e.clientX, e.clientY);
    return { ...d, button: downBtn, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, pressure: e.pressure || 0.5, pointerType: e.pointerType };
  }
  function wireStage() {
    const ov = parts.over, st = parts.stage;
    ov.addEventListener('contextmenu', (e) => e.preventDefault());
    ov.addEventListener('pointerdown', (e) => {
      if (W.dialogOpen()) return;
      e.preventDefault();
      closeMenu();
      if (document.activeElement !== parts.textArea) st.focus({ preventScroll: true });
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { ov.setPointerCapture(e.pointerId); } catch {}
      if (pointers.size === 2 && e.pointerType === 'touch') {
        if (stageMode === 'tool') W.tool.abort?.();
        stageMode = 'pinch';
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, z: W.view.zoom };
        return;
      }
      if (pointers.size > 1) return;
      if (e.button === 1 || spaceDown || W.tool.pan) {
        stageMode = 'pan';
        panLast = { x: e.clientX, y: e.clientY };
        ov.style.cursor = 'grabbing';
        return;
      }
      if (e.button !== 0 && e.button !== 2) return;
      downBtn = e.button;
      stageMode = 'tool';
      W.pointer = P(e);
      W.tool.down?.(P(e));
      W.renderOverlay();
      renderStatus();
    });
    ov.addEventListener('pointermove', (e) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (stageMode === 'pinch' && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        const r = W.stageRect();
        W.pan(cx - pinch.cx, cy - pinch.cy);
        W.setZoom(pinch.z * (d / pinch.d), cx - r.left, cy - r.top);
        pinch.cx = cx; pinch.cy = cy;
        return;
      }
      if (stageMode === 'pan') {
        W.pan(e.clientX - panLast.x, e.clientY - panLast.y);
        panLast = { x: e.clientX, y: e.clientY };
        return;
      }
      W.pointer = P(e);
      if (stageMode === 'tool') {
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        if (evs.length > 1) for (const ce of evs) W.tool.move?.(P(ce)); else W.tool.move?.(P(e));
      } else if (!stageMode) {
        ov.style.cursor = spaceDown ? 'grab' : W.tool.cursorAt?.(W.pointer) || W.tool.cursor || 'crosshair';
      }
      W.renderOverlay();
      renderStatus();
    });
    const end = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (stageMode === 'tool') {
        if (e.type === 'pointercancel') W.tool.abort?.(); else W.tool.up?.(P(e));
        stageMode = null;
      } else if (stageMode === 'pan') {
        stageMode = null;
        ov.style.cursor = spaceDown ? 'grab' : W.tool.cursor || 'crosshair';
      } else if (stageMode === 'pinch' && pointers.size < 2) {
        stageMode = pointers.size ? 'pinch-end' : null;
      }
      if (!pointers.size) stageMode = null;
      W.renderOverlay();
      renderStatus();
    };
    ov.addEventListener('pointerup', end);
    ov.addEventListener('pointercancel', end);
    ov.addEventListener('pointerleave', () => { if (!stageMode) { W.pointer = null; W.renderOverlay(); renderStatus(); } });
    st.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = W.stageRect();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      if (e.ctrlKey || e.metaKey) W.setZoom(W.view.zoom * Math.exp(-e.deltaY * k * 0.0022), e.clientX - r.left, e.clientY - r.top);
      else if (e.shiftKey && !e.deltaX) W.pan(-e.deltaY * k, 0);
      else W.pan(-e.deltaX * k, -e.deltaY * k);
    }, { passive: false });

    // Drag and drop files.
    let dragDepth = 0;
    st.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dragDepth++; parts.drop.hidden = false; } });
    st.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
    st.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; parts.drop.hidden = true; } });
    st.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      parts.drop.hidden = true;
      const f = e.dataTransfer.files[0];
      if (!f) return;
      if (/\.wdraw$/i.test(f.name)) { if (await unsavedOk()) openFile(f, 'open'); return; }
      const how = await W.choose('Open picture', `What should happen with "${f.name}"?`, [['layer', 'Add as a new layer'], ['open', 'Open as new image']]);
      if (how === 'open' && !(await unsavedOk())) return;
      if (how) openFile(f, how);
    });
  }

  // ---------------------------------------------------------------- text box
  function placeTextBox() {
    const t = W.tool;
    if (!t || t.id !== 'text' || !t.obj) { parts.textBox.hidden = true; return; }
    const b = t.textBox();
    const q = W.toScreen(b.x, b.y + b.h);
    const ss = W.stageSize();
    parts.textBox.style.left = W.clamp(q.x, 8, ss.w - 268) + 'px';
    parts.textBox.style.top = W.clamp(q.y + 12, 8, ss.h - 130) + 'px';
  }
  function wireText() {
    W.on('textedit', (t) => {
      if (!t) { parts.textBox.hidden = true; parts.stage.focus({ preventScroll: true }); return; }
      parts.textArea.value = '';
      parts.textBox.hidden = false;
      placeTextBox();
      parts.textArea.focus({ preventScroll: true });
      setTimeout(() => parts.textArea.focus({ preventScroll: true }), 0);
    });
    W.on('textmove', placeTextBox);
    W.on('zoom', placeTextBox);
    W.on('opts', placeTextBox);
    parts.textArea.addEventListener('input', () => { W.tool?.setText?.(parts.textArea.value); placeTextBox(); });
    parts.textArea.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); W.tool?.cancel?.(); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); W.finishTool(); }
    });
  }

  // ---------------------------------------------------------------- keyboard
  const combo = (e) => {
    let k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === '+') k = '=';
    if (k === '_') k = '-';
    return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${k}`;
  };
  const keyMap = {};
  const norm = (s) => s.split('+').map((p, i, a) => (i === a.length - 1 && p.length === 1 ? p.toLowerCase() : p)).join('+');
  for (const [, items] of MENUS) for (const it of items) if (Array.isArray(it) && it[1] && it[1] !== '?') keyMap[norm(it[1])] = it;
  keyMap['Ctrl+Shift+z'] = ['Redo', '', W.redo];
  keyMap['Ctrl+Shift+='] = keyMap['Ctrl+='];
  delete keyMap['Ctrl+v']; // handled by the paste event so pictures from other apps work

  const visible = () => root && !root.hidden && root.offsetParent !== null;
  document.addEventListener('keydown', (e) => {
    if (!visible() || W.dialogOpen()) return;
    if (isTyping(e.target)) return;
    const c = combo(e);
    const item = keyMap[c];
    if (item) {
      e.preventDefault();
      closeMenu();
      if (!item[3] || item[3]()) run(item[2])();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); if (!spaceDown) { spaceDown = true; if (!stageMode) parts.over.style.cursor = 'grab'; } return; }
    if (k === 'Enter') { e.preventDefault(); W.finishTool(); return; }
    if (k === 'Escape') { if (!W.cancelPending() && stageMode === 'tool') W.tool.abort?.(); closeMenu(); return; }
    if (k === '[' || k === ']' || k === '{' || k === '}') {
      const id = W.tool.id === 'line' || W.tool.id === 'shapes' ? 'lineWidth' : W.tool.id === 'text' ? 'fontSize' : 'size';
      const v = W.opts[id], step = e.shiftKey ? 10 : Math.max(1, Math.round(v * 0.12));
      W.setOpt(id, W.clamp(v + (k === ']' || k === '}' ? step : -step), 1, id === 'fontSize' ? 400 : 500));
      return;
    }
    if (k === '?') { shortcutsDialog(); return; }
    const lk = k.toLowerCase();
    if (lk === 'x') { W.swapColors(); return; }
    if (lk === 'd') { W.setColor('primary', [0, 0, 0, 1]); W.setColor('secondary', [255, 255, 255, 1]); return; }
    const matches = W.TOOL_ORDER.map((id) => W.tools.find((t) => t.id === id)).filter((t) => t.key.toLowerCase() === lk);
    if (matches.length) {
      e.preventDefault();
      const i = matches.indexOf(W.tool);
      W.setTool(matches[(i + 1) % matches.length].id);
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === ' ' && spaceDown) { spaceDown = false; if (parts.over && !stageMode) parts.over.style.cursor = W.tool?.cursor || 'crosshair'; }
  });
  document.addEventListener('paste', async (e) => {
    if (!visible() || W.dialogOpen() || isTyping(e.target)) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    e.preventDefault();
    if (item) W.pasteCanvas(await W.blobToCanvas(item.getAsFile()), 'layer');
    else W.pasteCanvas(W.clip?.canvas || null, 'layer');
  });
  window.addEventListener('blur', () => { spaceDown = false; });

  // ---------------------------------------------------------------- entry point
  W.showEditor = async () => {
    if (!built) {
      built = true;
      build();
      W.setTool('brush');
      syncSwatches();
      const restored = await W.loadAutosave();
      if (!restored) W.newDoc(1280, 720, '#ffffff');
      renderTitle();
      renderZoom();
      renderLayers();
      renderHistory();
      return;
    }
    W.render();
  };
  W.hideEditor = () => { if (built) { W.finishTool(); closeMenu(); } };
})();
