// WineDog Draw: a small animated GIF encoder (median-cut palette + LZW). No libraries needed.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});

  // Pick up to 256 colors from a sample of all frames.
  function buildPalette(frames) {
    const total = frames.reduce((s, f) => s + f.data.length / 4, 0);
    const step = Math.max(1, Math.floor(total / 60000));
    const pts = [];
    let k = 0;
    for (const f of frames) {
      const d = f.data;
      for (let i = 0; i < d.length; i += 4, k++) if (k % step === 0) pts.push([d[i], d[i + 1], d[i + 2]]);
    }
    let boxes = [pts];
    while (boxes.length < 256) {
      let bi = -1, bestRange = 0, bestCh = 0;
      boxes.forEach((b, i) => {
        if (b.length < 2) return;
        for (let c = 0; c < 3; c++) {
          let mn = 255, mx = 0;
          for (const p of b) { if (p[c] < mn) mn = p[c]; if (p[c] > mx) mx = p[c]; }
          const r = (mx - mn) * Math.log2(b.length + 1);
          if (r > bestRange) { bestRange = r; bi = i; bestCh = c; }
        }
      });
      if (bi < 0) break;
      const b = boxes[bi].sort((p, q) => p[bestCh] - q[bestCh]);
      const mid = b.length >> 1;
      boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
    }
    const pal = boxes.filter((b) => b.length).map((b) => {
      const s = [0, 0, 0];
      for (const p of b) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
      return s.map((v) => Math.round(v / b.length));
    });
    while (pal.length < 256) pal.push([0, 0, 0]);
    return pal;
  }

  function lzw(indices, minSize) {
    const clear = 1 << minSize, eoi = clear + 1;
    let size = minSize + 1, next = eoi + 1, cur = 0, bits = 0;
    const out = [];
    const dict = new Map();
    const emit = (code) => {
      cur |= code << bits;
      bits += size;
      while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
    };
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const c = indices[i];
      const key = (prefix << 8) | c;
      const hit = dict.get(key);
      if (hit !== undefined) { prefix = hit; continue; }
      emit(prefix);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > 1 << size && size < 12) size++;
      } else {
        emit(clear);
        dict.clear();
        size = minSize + 1;
        next = eoi + 1;
      }
      prefix = c;
    }
    emit(prefix);
    emit(eoi);
    if (bits > 0) out.push(cur & 255);
    return out;
  }

  // frames: ImageData[] all the same size. delay in milliseconds. Returns a Blob.
  W.encodeGIF = (frames, delay = 70) => {
    const w = frames[0].width, h = frames[0].height;
    const pal = buildPalette(frames);
    const cache = new Int16Array(32768).fill(-1);
    const nearest = (r, g, b) => {
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let v = cache[key];
      if (v >= 0) return v;
      let best = 0, bd = Infinity;
      for (let i = 0; i < 256; i++) {
        const p = pal[i], d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      cache[key] = best;
      return best;
    };
    const bytes = [];
    const str = (s) => { for (const ch of s) bytes.push(ch.charCodeAt(0)); };
    const u16 = (v) => bytes.push(v & 255, (v >> 8) & 255);
    str('GIF89a');
    u16(w); u16(h);
    bytes.push(0xf7, 0, 0);
    for (const p of pal) bytes.push(p[0], p[1], p[2]);
    bytes.push(0x21, 0xff, 0x0b); str('NETSCAPE2.0'); bytes.push(3, 1, 0, 0, 0);
    const cs = Math.max(2, Math.round(delay / 10));
    for (const f of frames) {
      bytes.push(0x21, 0xf9, 4, 0x04); u16(cs); bytes.push(0, 0);
      bytes.push(0x2c); u16(0); u16(0); u16(w); u16(h); bytes.push(0);
      const d = f.data, idx = new Uint8Array(w * h);
      for (let i = 0, j = 0; j < idx.length; i += 4, j++) idx[j] = nearest(d[i], d[i + 1], d[i + 2]);
      bytes.push(8);
      const data = lzw(idx, 8);
      for (let i = 0; i < data.length; i += 255) {
        const n = Math.min(255, data.length - i);
        bytes.push(n);
        for (let k = 0; k < n; k++) bytes.push(data[i + k]);
      }
      bytes.push(0);
    }
    bytes.push(0x3b);
    return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
  };
})();
