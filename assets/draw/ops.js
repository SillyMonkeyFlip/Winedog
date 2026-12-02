// WineDog Draw: image, layer, selection, clipboard and file commands.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const doc = W.doc;
  const NC = (w, h) => W.newCanvas(w, h);

  // Draw a canvas into a new canvas of size w×h through a transform.
  function remake(src, w, h, fn, smooth = true) {
    const c = NC(w, h);
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = smooth;
    x.imageSmoothingQuality = 'high';
    fn(x, src);
    return c;
  }
  // High quality downscale: halve in steps, then the final size.
  function scaleCanvas(src, w, h, smooth) {
    if (!smooth) return remake(src, w, h, (x) => x.drawImage(src, 0, 0, w, h), false);
    let cur = src;
    while (cur.width / 2 >= w && cur.height / 2 >= h) {
      const n = NC(Math.max(w, Math.floor(cur.width / 2)), Math.max(h, Math.floor(cur.height / 2)));
      const nx = n.getContext('2d');
      nx.imageSmoothingQuality = 'high';
      nx.drawImage(cur, 0, 0, n.width, n.height);
      cur = n;
    }
    return remake(cur, w, h, (x) => x.drawImage(cur, 0, 0, w, h));
  }
  W.scaleCanvas = scaleCanvas;
  const mapLayers = (fn) => { doc.layers = doc.layers.map((l) => ({ ...l, canvas: fn(l.canvas, l) })); };

  // ---------------------------------------------------------------- image
  W.resizeImage = (w, h, smooth = true) => W.structural('Resize image', () => {
    mapLayers((c) => scaleCanvas(c, w, h, smooth));
    doc.w = w; doc.h = h; doc.selection = null;
  });
  W.canvasSize = (w, h, ax, ay, fill) => W.structural('Canvas size', () => {
    const dx = Math.round((w - doc.w) * ax), dy = Math.round((h - doc.h) * ay);
    mapLayers((c, l) => remake(c, w, h, (x) => {
      if (fill && l === doc.layers[0]) { x.fillStyle = fill; x.fillRect(0, 0, w, h); x.clearRect(dx, dy, doc.w, doc.h); }
      x.drawImage(c, dx, dy);
    }));
    doc.w = w; doc.h = h; doc.selection = null;
  });
  W.cropToSelection = () => {
    const sel = doc.selection;
    if (!sel) return W.toast('Select an area first.');
    const r = sel.bounds;
    W.structural('Crop to selection', () => {
      mapLayers((c) => remake(c, r.w, r.h, (x) => {
        x.drawImage(c, -r.x, -r.y);
        x.globalCompositeOperation = 'destination-in';
        x.drawImage(sel.mask, -r.x, -r.y);
      }));
      doc.w = r.w; doc.h = r.h; doc.selection = null;
    });
  };
  const flipFn = (h) => (x, c) => { if (h) { x.translate(c.width, 0); x.scale(-1, 1); } else { x.translate(0, c.height); x.scale(1, -1); } x.drawImage(c, 0, 0); };
  W.flipImage = (horizontal) => W.structural(horizontal ? 'Flip image horizontal' : 'Flip image vertical', () => {
    mapLayers((c) => remake(c, c.width, c.height, flipFn(horizontal)));
    doc.selection = null;
  });
  W.rotateImage = (deg) => W.structural(deg === 180 ? 'Rotate 180°' : deg === 90 ? 'Rotate 90° right' : 'Rotate 90° left', () => {
    const swap = deg !== 180, w = swap ? doc.h : doc.w, h = swap ? doc.w : doc.h;
    mapLayers((c) => remake(c, w, h, (x) => {
      x.translate(w / 2, h / 2);
      x.rotate((deg * Math.PI) / 180);
      x.drawImage(c, -c.width / 2, -c.height / 2);
    }));
    doc.w = w; doc.h = h; doc.selection = null;
  });
  W.flattenImage = () => {
    if (doc.layers.length < 2) return;
    W.structural('Flatten', () => {
      const l = W.makeLayer('Background', W.flatten());
      doc.layers = [l]; doc.active = 0;
    });
  };

  // ---------------------------------------------------------------- layers
  W.addLayer = () => W.structural('Add new layer', () => {
    const n = doc.layers.length + 1;
    doc.layers.splice(doc.active + 1, 0, W.makeLayer('Layer ' + n));
    doc.active++;
  });
  W.deleteLayer = () => {
    if (doc.layers.length < 2) return W.toast("A drawing needs at least one layer.");
    W.structural('Delete layer', () => {
      doc.layers.splice(doc.active, 1);
      doc.active = Math.max(0, doc.active - 1);
    });
  };
  W.duplicateLayer = () => W.structural('Duplicate layer', () => {
    const l = W.activeLayer();
    const copy = { ...W.makeLayer(l.name + ' copy', W.cloneCanvas(l.canvas)), opacity: l.opacity, blend: l.blend, visible: l.visible };
    doc.layers.splice(doc.active + 1, 0, copy);
    doc.active++;
  });
  W.mergeDown = () => {
    if (doc.active < 1) return W.toast('There is no layer below this one.');
    W.structural('Merge layer down', () => {
      const top = doc.layers[doc.active], below = doc.layers[doc.active - 1];
      const c = W.cloneCanvas(below.canvas);
      const x = c.getContext('2d');
      if (top.visible) {
        x.globalAlpha = top.opacity;
        x.globalCompositeOperation = top.blend;
        x.drawImage(top.canvas, 0, 0);
      }
      doc.layers[doc.active - 1] = { ...below, canvas: c };
      doc.layers.splice(doc.active, 1);
      doc.active--;
    });
  };
  W.moveLayer = (dir) => {
    const i = doc.active, j = i + dir;
    if (j < 0 || j >= doc.layers.length) return;
    W.structural(dir > 0 ? 'Move layer up' : 'Move layer down', () => {
      [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]];
      doc.active = j;
    });
  };
  W.flipLayer = (horizontal) => W.structural(horizontal ? 'Flip layer horizontal' : 'Flip layer vertical', () => {
    const l = W.activeLayer();
    doc.layers[doc.active] = { ...l, canvas: remake(l.canvas, doc.w, doc.h, flipFn(horizontal)) };
  });
  W.rotateZoomCanvas = (src, v) => remake(src, doc.w, doc.h, (x) => {
    x.translate(doc.w / 2 + v.panX, doc.h / 2 + v.panY);
    x.rotate((v.angle * Math.PI) / 180);
    x.scale(v.zoom / 100, v.zoom / 100);
    x.drawImage(src, -doc.w / 2, -doc.h / 2);
  });
  W.setActive = (i) => {
    W.finishTool?.();
    doc.active = W.clamp(i, 0, doc.layers.length - 1);
    W.emit('layers');
  };
  W.importLayer = (img, name) => W.structural('Import from file', () => {
    const l = W.makeLayer(name || 'Imported');
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = Math.min(1, doc.w / iw, doc.h / ih);
    const x = l.canvas.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, Math.round((doc.w - iw * s) / 2), Math.round((doc.h - ih * s) / 2), iw * s, ih * s);
    doc.layers.splice(doc.active + 1, 0, l);
    doc.active++;
  });

  // ---------------------------------------------------------------- selection commands
  W.selectAll = () => W.setSelection('Select all', W.rectSelection(W.fullRect()));
  W.deselect = () => W.setSelection('Deselect', null);
  W.invertSelection = () => {
    const m = NC(doc.w, doc.h);
    const x = m.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, doc.w, doc.h);
    if (doc.selection) { x.globalCompositeOperation = 'destination-out'; x.drawImage(doc.selection.mask, 0, 0); }
    W.setSelection('Invert selection', W.makeSelection(m));
  };
  // Erase or fill the selected pixels on the active layer (whole layer without a selection).
  W.eraseSelection = () => {
    W.finishTool?.();
    const s = W.beginStroke({ mode: 'erase' });
    s.canvas.getContext('2d').fillStyle = '#000';
    s.canvas.getContext('2d').fillRect(0, 0, doc.w, doc.h);
    s.bbox = doc.selection ? doc.selection.bounds : W.fullRect();
    W.commitStroke('Erase selection');
  };
  W.fillSelection = (color) => {
    W.finishTool?.();
    const s = W.beginStroke();
    const x = s.canvas.getContext('2d');
    x.fillStyle = color;
    x.fillRect(0, 0, doc.w, doc.h);
    s.bbox = doc.selection ? doc.selection.bounds : W.fullRect();
    W.commitStroke('Fill selection');
  };

  // ---------------------------------------------------------------- clipboard
  W.clip = null;
  function selectedPixels(merged) {
    const sel = doc.selection;
    const r = sel ? sel.bounds : W.fullRect();
    const src = merged ? W.flatten() : W.activeLayer().canvas;
    const c = NC(r.w, r.h);
    const x = c.getContext('2d');
    x.drawImage(src, -r.x, -r.y);
    if (sel) { x.globalCompositeOperation = 'destination-in'; x.drawImage(sel.mask, -r.x, -r.y); }
    return { canvas: c, x: r.x, y: r.y };
  }
  async function toSystemClipboard(c) {
    try {
      if (!navigator.clipboard?.write || !window.ClipboardItem) return;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Promise((res) => c.toBlob(res, 'image/png')) })]);
    } catch {}
  }
  W.copy = (merged = false) => {
    W.finishTool?.();
    W.clip = selectedPixels(merged);
    toSystemClipboard(W.clip.canvas);
    W.toast(merged ? 'Copied the whole picture.' : 'Copied.');
  };
  W.cut = () => {
    W.finishTool?.();
    W.clip = selectedPixels(false);
    toSystemClipboard(W.clip.canvas);
    W.eraseSelection();
  };
  // Read an image from the system clipboard, or fall back to what was copied here.
  W.readClipboard = async () => {
    try {
      if (navigator.clipboard?.read) {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((t) => t.startsWith('image/'));
          if (type) return await W.blobToCanvas(await item.getType(type));
        }
      }
    } catch {}
    return W.clip?.canvas || null;
  };
  W.blobToCanvas = async (blob) => {
    const bmp = await createImageBitmap(blob);
    const { w, h } = W.fitLimits(bmp.width, bmp.height);
    const c = NC(w, h);
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    return c;
  };
  // Paste an image as a floating selection the Move tool can place.
  W.pasteCanvas = async (img, where = 'layer') => {
    if (!img) return W.toast('Nothing to paste. Copy an image first.');
    W.finishTool?.();
    if (where === 'image') {
      const l = W.makeLayer('Background', W.cloneCanvas(img));
      W.loadDoc({ w: img.width, h: img.height, layers: [l], name: 'Pasted image', historyName: 'Paste into new image' });
      return;
    }
    if (img.width > doc.w || img.height > doc.h) {
      const grow = await W.choose('The pasted image is bigger than the canvas', 'Make the canvas bigger to fit it?', [['grow', 'Expand canvas'], ['keep', 'Keep canvas size']]);
      if (!grow) return;
      if (grow === 'grow') W.canvasSize(Math.max(doc.w, img.width), Math.max(doc.h, img.height), 0, 0, null);
    }
    if (where === 'newlayer') W.addLayer();
    let x = 0, y = 0;
    const v = W.view;
    const vx = Math.max(0, Math.round(-v.x / v.zoom)), vy = Math.max(0, Math.round(-v.y / v.zoom));
    if (W.clip && img === W.clip.canvas && W.clip.x + img.width <= doc.w && W.clip.y + img.height <= doc.h) { x = W.clip.x; y = W.clip.y; }
    else { x = Math.min(vx, Math.max(0, doc.w - img.width)); y = Math.min(vy, Math.max(0, doc.h - img.height)); }
    W.setTool('move');
    W.tool.floatPaste(img, x, y);
  };

  // ---------------------------------------------------------------- files
  W.loadImageFile = (file) => new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    img.src = url;
  });
  W.baseName = (n) => (n || 'drawing').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '').slice(0, 80) || 'drawing';
  W.download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  W.exportImage = (type = 'image/png', quality = 0.92, name) => {
    W.finishTool?.();
    let c = W.flatten();
    if (type === 'image/jpeg') {
      const bg = NC(doc.w, doc.h);
      const x = bg.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, doc.w, doc.h);
      x.drawImage(c, 0, 0);
      c = bg;
    }
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type] || 'png';
    c.toBlob((b) => {
      if (!b) return W.toast('Could not save the picture.');
      W.download(b, `${W.baseName(name || doc.name)}.${ext}`);
      doc.saved = true;
      W.toast('Saved to your downloads.');
    }, type, quality);
  };

  // Layered file (.wdraw): JSON with each layer as a PNG.
  W.serialize = (asBlobs) => {
    const layers = doc.layers.map((l) => ({ name: l.name, visible: l.visible, opacity: l.opacity, blend: l.blend, canvas: l.canvas }));
    return Promise.all(layers.map((l) => new Promise((res) => {
      if (asBlobs) l.canvas.toBlob((b) => res({ ...l, canvas: undefined, png: b }), 'image/png');
      else res({ ...l, canvas: undefined, png: l.canvas.toDataURL('image/png') });
    }))).then((ls) => ({ winedogDraw: 1, w: doc.w, h: doc.h, name: doc.name, active: doc.active, layers: ls }));
  };
  W.deserialize = async (data, historyName = 'Open image') => {
    if (!data || !data.winedogDraw || !Array.isArray(data.layers) || !data.layers.length) throw new Error('not a drawing');
    const w = data.w, h = data.h;
    const layers = [];
    for (const l of data.layers) {
      const blob = l.png instanceof Blob ? l.png : await (await fetch(l.png)).blob();
      const bmp = await createImageBitmap(blob);
      const c = NC(w, h);
      c.getContext('2d').drawImage(bmp, 0, 0);
      layers.push({ ...W.makeLayer(String(l.name || 'Layer'), c), visible: l.visible !== false, opacity: Number(l.opacity ?? 1), blend: W.BLENDS.some((b) => b[1] === l.blend) ? l.blend : 'source-over' });
    }
    doc.w = w; doc.h = h;
    W.loadDoc({ w, h, layers, name: data.name, active: data.active, historyName });
  };
  W.saveLayered = async () => {
    W.finishTool?.();
    const data = await W.serialize(false);
    W.download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${W.baseName(doc.name)}.wdraw`);
    doc.saved = true;
    W.toast('Saved with layers. Open the .wdraw file here to keep editing.');
  };

  // ---------------------------------------------------------------- autosave (this device only)
  const DB = 'winedog-draw', STORE = 'docs';
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbDo(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { res(req?.result); db.close(); };
      tx.onerror = () => { rej(tx.error); db.close(); };
    });
  }
  let saveTimer = 0, saving = false;
  W.autosaveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(W.autosave, 2500);
  };
  W.autosave = async () => {
    if (saving || W.stroke) return W.autosaveSoon();
    saving = true;
    try {
      const data = await W.serialize(true);
      await idbDo('readwrite', (s) => s.put(data, 'current'));
    } catch (e) { console.warn('Drawing autosave failed', e); }
    saving = false;
  };
  W.loadAutosave = async () => {
    try {
      const data = await idbDo('readonly', (s) => s.get('current'));
      if (!data) return false;
      await W.deserialize(data, 'Restored drawing');
      return true;
    } catch (e) { console.warn('Could not restore drawing', e); return false; }
  };
  W.on('history', () => { if (W.history.list.length > 1 || W.history.pos > 1) W.autosaveSoon(); });
  W.on('layers', () => W.autosaveSoon());
})();
