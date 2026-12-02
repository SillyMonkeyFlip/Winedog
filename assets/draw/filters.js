// WineDog Draw: adjustments and effects. Each works on ImageData (straight RGBA) and returns ImageData.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  function lutMap(img, lr, lg = lr, lb = lr) {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) { d[i] = lr[d[i]]; d[i + 1] = lg[d[i + 1]]; d[i + 2] = lb[d[i + 2]]; }
    return img;
  }
  const makeLut = (f) => { const l = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) l[i] = f(i); return l; };

  // ---------------------------------------------------------------- color conversions
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }
  function hue2(p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }
  function hslToRgb(h, s, l) {
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return [hue2(p, q, h + 1 / 3) * 255, hue2(p, q, h) * 255, hue2(p, q, h - 1 / 3) * 255];
  }
  W.rgbToHsl = rgbToHsl;
  W.hslToRgb = hslToRgb;

  // ---------------------------------------------------------------- blur core (premultiplied, so edges don't go dark)
  function boxesForGauss(sigma, n) {
    const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
    let wl = Math.floor(wIdeal);
    if (wl % 2 === 0) wl--;
    const wu = wl + 2;
    const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
    const out = [];
    for (let i = 0; i < n; i++) out.push(((i < m ? wl : wu) - 1) / 2);
    return out;
  }
  function boxH(src, dst, w, h, r) {
    const k = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += src[row + (x < 0 ? 0 : x >= w ? w - 1 : x)];
      for (let x = 0; x < w; x++) {
        dst[row + x] = sum * k;
        const xa = x + r + 1, xr = x - r;
        sum += src[row + (xa >= w ? w - 1 : xa)] - src[row + (xr < 0 ? 0 : xr)];
      }
    }
  }
  function boxV(src, dst, w, h, r) {
    const k = 1 / (2 * r + 1);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += src[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + x];
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = sum * k;
        const ya = y + r + 1, yr = y - r;
        sum += src[(ya >= h ? h - 1 : ya) * w + x] - src[(yr < 0 ? 0 : yr) * w + x];
      }
    }
  }
  function toPlanes(img) {
    const { width: w, height: h, data: d } = img;
    const n = w * h;
    const p = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const a = d[i * 4 + 3];
      const f = a / 255;
      p[0][i] = d[i * 4] * f; p[1][i] = d[i * 4 + 1] * f; p[2][i] = d[i * 4 + 2] * f; p[3][i] = a;
    }
    return p;
  }
  function fromPlanes(p, img) {
    const d = img.data, n = img.width * img.height;
    for (let i = 0; i < n; i++) {
      const a = p[3][i];
      const f = a > 0.001 ? 255 / a : 0;
      d[i * 4] = p[0][i] * f; d[i * 4 + 1] = p[1][i] * f; d[i * 4 + 2] = p[2][i] * f; d[i * 4 + 3] = a;
    }
    return img;
  }
  function blurPlanes(p, w, h, radius) {
    const boxes = boxesForGauss(Math.max(0.5, radius / 2), 3);
    const tmp = new Float32Array(w * h);
    for (const ch of p) for (const r of boxes) { const ri = Math.round(r); if (ri < 1) continue; boxH(ch, tmp, w, h, ri); boxV(tmp, ch, w, h, ri); }
  }
  function gaussian(img, radius) {
    if (radius <= 0) return img;
    const p = toPlanes(img);
    blurPlanes(p, img.width, img.height, radius);
    return fromPlanes(p, img);
  }
  const copyImg = (img) => new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);

  // Bilinear sample (premultiplied) into out[0..3].
  function sampler(img) {
    const { width: w, height: h, data: d } = img;
    return (x, y, out) => {
      x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
      const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      const fx = x - x0, fy = y - y0;
      let r = 0, g = 0, b = 0, a = 0;
      const add = (xx, yy, wt) => {
        const i = (yy * w + xx) * 4, al = d[i + 3] * wt;
        r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al;
      };
      add(x0, y0, (1 - fx) * (1 - fy)); add(x1, y0, fx * (1 - fy)); add(x0, y1, (1 - fx) * fy); add(x1, y1, fx * fy);
      if (a > 0) { out[0] = r / a; out[1] = g / a; out[2] = b / a; } else { out[0] = out[1] = out[2] = 0; }
      out[3] = a;
    };
  }
  function warp(img, map) {
    const src = copyImg(img), s = sampler(src), d = img.data, { width: w, height: h } = img;
    const o = [0, 0, 0, 0], pt = [0, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        map(x, y, pt);
        s(pt[0], pt[1], o);
        const i = (y * w + x) * 4;
        d[i] = o[0]; d[i + 1] = o[1]; d[i + 2] = o[2]; d[i + 3] = o[3];
      }
    }
    return img;
  }
  let seed = 1;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const gauss = () => { let u = 0, v = 0; while (!u) u = rand(); while (!v) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

  // ---------------------------------------------------------------- adjustments
  const A = {};
  A.autoLevel = (img) => {
    const d = img.data, hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 8) continue; hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; n++; }
    if (!n) return img;
    const cut = n * 0.005;
    const luts = hist.map((hh) => {
      let lo = 0, hi = 255, s = 0;
      while (lo < 255 && (s += hh[lo]) <= cut) lo++;
      s = 0;
      while (hi > 0 && (s += hh[hi]) <= cut) hi--;
      if (hi <= lo) return makeLut((v) => v);
      return makeLut((v) => ((v - lo) * 255) / (hi - lo));
    });
    return lutMap(img, luts[0], luts[1], luts[2]);
  };
  A.bw = (img) => { const d = img.data; for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = lum(d[i], d[i + 1], d[i + 2]); return img; };
  A.invert = (img) => { const d = img.data; for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; } return img; };
  A.sepia = (img) => {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      d[i] = r * 0.393 + g * 0.769 + b * 0.189; d[i + 1] = r * 0.349 + g * 0.686 + b * 0.168; d[i + 2] = r * 0.272 + g * 0.534 + b * 0.131;
    }
    return img;
  };
  A.brightnessContrast = (img, v) => {
    const c = v.contrast * 2.55, f = (259 * (c + 255)) / (255 * (259 - c)), b = v.brightness * 2.55;
    return lutMap(img, makeLut((x) => (x - 128) * f + 128 + b));
  };
  A.hueSat = (img, v) => {
    const d = img.data, dh = v.hue / 360, sf = 1 + v.saturation / 100, lf = v.lightness / 100;
    for (let i = 0; i < d.length; i += 4) {
      let [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
      h = (h + dh + 1) % 1;
      s = clamp(s * sf, 0, 1);
      l = lf >= 0 ? l + (1 - l) * lf : l * (1 + lf);
      const [r, g, b] = hslToRgb(h, s, l);
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
    return img;
  };
  A.levels = (img, v) => {
    const inLo = v.inBlack, inHi = Math.max(inLo + 1, v.inWhite), g = v.gamma / 100;
    return lutMap(img, makeLut((x) => {
      const t = clamp((x - inLo) / (inHi - inLo), 0, 1);
      return v.outBlack + Math.pow(t, 1 / g) * (v.outWhite - v.outBlack);
    }));
  };
  A.posterize = (img, v) => {
    const n = Math.max(2, v.levels);
    return lutMap(img, makeLut((x) => Math.round(Math.round((x / 255) * (n - 1)) * (255 / (n - 1)))));
  };
  A.threshold = (img, v) => {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = lum(d[i], d[i + 1], d[i + 2]) >= v.level ? 255 : 0;
    return img;
  };
  A.temperature = (img, v) => {
    const t = v.temperature * 0.6, tn = v.tint * 0.5;
    const lr = makeLut((x) => x + t), lg = makeLut((x) => x - tn), lb = makeLut((x) => x - t);
    return lutMap(img, lr, lg, lb);
  };
  A.vibrance = (img, v) => {
    const d = img.data, amt = v.amount / 100;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255, l = lum(r, g, b);
      const f = 1 + amt * (1 - sat) * 1.5;
      d[i] = l + (r - l) * f; d[i + 1] = l + (g - l) * f; d[i + 2] = l + (b - l) * f;
    }
    return img;
  };

  // ---------------------------------------------------------------- effects
  const E = {};
  E.blur = (img, v) => gaussian(img, v.radius);
  E.motionBlur = (img, v) => {
    const dist = v.distance;
    if (dist < 1) return img;
    const src = copyImg(img), { width: w, height: h } = img, s = src.data, d = img.data;
    const n = Math.min(60, Math.max(2, Math.round(dist)));
    const a = (v.angle * Math.PI) / 180, ox = Math.cos(a), oy = -Math.sin(a);
    const offs = [];
    for (let k = 0; k < n; k++) { const t = (k / (n - 1) - 0.5) * dist; offs.push([Math.round(ox * t), Math.round(oy * t)]); }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, al = 0;
        for (const [dx, dy] of offs) {
          const xx = clamp(x + dx, 0, w - 1), yy = clamp(y + dy, 0, h - 1), i = (yy * w + xx) * 4, aa = s[i + 3];
          r += s[i] * aa; g += s[i + 1] * aa; b += s[i + 2] * aa; al += aa;
        }
        const i = (y * w + x) * 4;
        if (al > 0) { d[i] = r / al; d[i + 1] = g / al; d[i + 2] = b / al; }
        d[i + 3] = al / n;
      }
    }
    return img;
  };
  E.sharpen = (img, v) => {
    const blurred = gaussian(copyImg(img), v.radius);
    const d = img.data, b = blurred.data, k = v.amount / 100;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i] + (d[i] - b[i]) * k; d[i + 1] = d[i + 1] + (d[i + 1] - b[i + 1]) * k; d[i + 2] = d[i + 2] + (d[i + 2] - b[i + 2]) * k;
    }
    return img;
  };
  E.noise = (img, v) => {
    seed = 12345;
    const d = img.data, amt = v.intensity * 0.9, sat = v.color / 100, cov = v.coverage / 100;
    for (let i = 0; i < d.length; i += 4) {
      if (rand() > cov) continue;
      const n = gauss() * amt;
      d[i] += n + gauss() * amt * sat; d[i + 1] += n + gauss() * amt * sat; d[i + 2] += n + gauss() * amt * sat;
    }
    return img;
  };
  E.median = (img, v) => {
    const r = v.radius, src = copyImg(img), s = src.data, d = img.data, { width: w, height: h } = img;
    const hist = [new Uint16Array(256), new Uint16Array(256), new Uint16Array(256), new Uint16Array(256)];
    const size = (2 * r + 1) ** 2, half = size >> 1;
    for (let y = 0; y < h; y++) {
      for (const hh of hist) hh.fill(0);
      for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) {
        const i = (clamp(y + yy, 0, h - 1) * w + clamp(xx, 0, w - 1)) * 4;
        for (let c = 0; c < 4; c++) hist[c][s[i + c]]++;
      }
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        for (let c = 0; c < 4; c++) { let acc = 0, k = 0; const hh = hist[c]; while ((acc += hh[k]) <= half) k++; d[o + c] = k; }
        const xo = clamp(x - r, 0, w - 1), xn = clamp(x + r + 1, 0, w - 1);
        for (let yy = -r; yy <= r; yy++) {
          const row = clamp(y + yy, 0, h - 1) * w, io = (row + xo) * 4, inn = (row + xn) * 4;
          for (let c = 0; c < 4; c++) { hist[c][s[io + c]]--; hist[c][s[inn + c]]++; }
        }
      }
    }
    return img;
  };
  E.pixelate = (img, v) => {
    const c = Math.max(1, v.size), { width: w, height: h, data: d } = img;
    for (let by = 0; by < h; by += c) {
      for (let bx = 0; bx < w; bx += c) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        const ex = Math.min(w, bx + c), ey = Math.min(h, by + c);
        for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
          const i = (y * w + x) * 4, al = d[i + 3];
          r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; n++;
        }
        const rr = a ? r / a : 0, gg = a ? g / a : 0, bb = a ? b / a : 0, aa = a / n;
        for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
          const i = (y * w + x) * 4;
          d[i] = rr; d[i + 1] = gg; d[i + 2] = bb; d[i + 3] = aa;
        }
      }
    }
    return img;
  };
  E.emboss = (img, v) => {
    const src = copyImg(img), s = src.data, d = img.data, { width: w, height: h } = img;
    const a = (v.angle * Math.PI) / 180, dx = Math.round(Math.cos(a) * 1.4), dy = Math.round(-Math.sin(a) * 1.4), k = v.strength / 50;
    const L = (x, y) => { const i = (clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4; return lum(s[i], s[i + 1], s[i + 2]); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const g = 128 + (L(x + dx, y + dy) - L(x - dx, y - dy)) * k, i = (y * w + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = g;
    }
    return img;
  };
  E.edges = (img) => {
    const src = copyImg(img), s = src.data, d = img.data, { width: w, height: h } = img;
    const P = (x, y, c) => s[(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4 + c];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const gx = -P(x - 1, y - 1, c) - 2 * P(x - 1, y, c) - P(x - 1, y + 1, c) + P(x + 1, y - 1, c) + 2 * P(x + 1, y, c) + P(x + 1, y + 1, c);
        const gy = -P(x - 1, y - 1, c) - 2 * P(x, y - 1, c) - P(x + 1, y - 1, c) + P(x - 1, y + 1, c) + 2 * P(x, y + 1, c) + P(x + 1, y + 1, c);
        d[i + c] = Math.sqrt(gx * gx + gy * gy);
      }
    }
    return img;
  };
  E.glow = (img, v) => {
    const b = gaussian(copyImg(img), v.radius).data, d = img.data, k = v.strength / 100;
    for (let i = 0; i < d.length; i += 4) {
      for (let c = 0; c < 3; c++) { const x = d[i + c] / 255, y = (b[i + c] / 255) * k; d[i + c] = (1 - (1 - x) * (1 - y)) * 255; }
    }
    return img;
  };
  E.vignette = (img, v) => {
    const { width: w, height: h, data: d } = img, cx = w / 2, cy = h / 2, R = Math.hypot(cx, cy);
    const r0 = (v.radius / 100) * R * 0.6, r1 = R, k = v.strength / 100;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = clamp((Math.hypot(x - cx, y - cy) - r0) / (r1 - r0), 0, 1), f = 1 - k * t * t * (3 - 2 * t), i = (y * w + x) * 4;
      d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
    }
    return img;
  };
  E.twist = (img, v) => {
    const { width: w, height: h } = img, cx = w / 2, cy = h / 2, R = Math.min(cx, cy) * (v.size / 100), amt = (v.angle * Math.PI) / 180;
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, dd = Math.hypot(dx, dy);
      if (dd >= R) { o[0] = x; o[1] = y; return; }
      const t = 1 - dd / R, a = Math.atan2(dy, dx) + amt * t * t;
      o[0] = cx + Math.cos(a) * dd; o[1] = cy + Math.sin(a) * dd;
    });
  };
  E.bulge = (img, v) => {
    const { width: w, height: h } = img, cx = w / 2, cy = h / 2, R = Math.min(cx, cy) * (v.size / 100), k = (v.amount / 100) * 0.85;
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, dd = Math.hypot(dx, dy);
      if (dd >= R || dd === 0) { o[0] = x; o[1] = y; return; }
      const t = 1 - dd / R, f = 1 - k * t * t;
      o[0] = cx + dx * f; o[1] = cy + dy * f;
    });
  };
  E.frosted = (img, v) => {
    seed = 999;
    const a = v.amount;
    return warp(img, (x, y, o) => { o[0] = x + (rand() - 0.5) * 2 * a; o[1] = y + (rand() - 0.5) * 2 * a; });
  };
  E.sketch = (img, v) => {
    const d = img.data, n = img.width * img.height, gray = new Float32Array(n);
    for (let i = 0; i < n; i++) gray[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    const inv = new Float32Array(n), tmp = new Float32Array(n);
    for (let i = 0; i < n; i++) inv[i] = 255 - gray[i];
    for (const r of boxesForGauss(Math.max(0.5, v.radius / 2), 3)) { const ri = Math.round(r); if (ri < 1) continue; boxH(inv, tmp, img.width, img.height, ri); boxV(tmp, inv, img.width, img.height, ri); }
    const k = v.darkness / 50;
    for (let i = 0; i < n; i++) {
      let val = inv[i] >= 255 ? 255 : Math.min(255, (gray[i] * 255) / (255 - inv[i]));
      val = 255 - (255 - val) * k;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = val;
    }
    return img;
  };
  E.oil = (img, v) => {
    const r = v.radius, lv = v.levels, src = copyImg(img), s = src.data, d = img.data, { width: w, height: h } = img;
    const cnt = new Uint32Array(lv), sr = new Float32Array(lv), sg = new Float32Array(lv), sb = new Float32Array(lv), sa = new Float32Array(lv);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      cnt.fill(0); sr.fill(0); sg.fill(0); sb.fill(0); sa.fill(0);
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) {
        const i = (yy * w + xx) * 4, b = Math.min(lv - 1, ((lum(s[i], s[i + 1], s[i + 2]) * lv) / 256) | 0);
        cnt[b]++; sr[b] += s[i]; sg[b] += s[i + 1]; sb[b] += s[i + 2]; sa[b] += s[i + 3];
      }
      let best = 0;
      for (let k = 1; k < lv; k++) if (cnt[k] > cnt[best]) best = k;
      const i = (y * w + x) * 4, c = cnt[best] || 1;
      d[i] = sr[best] / c; d[i + 1] = sg[best] / c; d[i + 2] = sb[best] / c; d[i + 3] = sa[best] / c;
    }
    return img;
  };

  // ---------------------------------------------------------------- menu entries
  const P = (id, label, min, max, value, unit = '', step = 1) => ({ id, label, type: 'range', min, max, value, unit, step });
  W.ADJUSTMENTS = [
    { id: 'autolevel', name: 'Auto-level', fn: A.autoLevel, key: 'Ctrl+Shift+L' },
    { id: 'bw', name: 'Black and white', fn: A.bw, key: 'Ctrl+Shift+G' },
    { id: 'bc', name: 'Brightness / contrast', fn: A.brightnessContrast, params: [P('brightness', 'Brightness', -100, 100, 0), P('contrast', 'Contrast', -100, 100, 0)] },
    { id: 'hs', name: 'Hue / saturation', fn: A.hueSat, key: 'Ctrl+Shift+U', params: [P('hue', 'Hue', -180, 180, 0, '°'), P('saturation', 'Saturation', -100, 100, 0), P('lightness', 'Lightness', -100, 100, 0)] },
    { id: 'invert', name: 'Invert colors', fn: A.invert, key: 'Ctrl+Shift+I' },
    { id: 'levels', name: 'Levels', fn: A.levels, params: [P('inBlack', 'Input black', 0, 254, 0), P('inWhite', 'Input white', 1, 255, 255), P('gamma', 'Midtones', 10, 400, 100, '%'), P('outBlack', 'Output black', 0, 255, 0), P('outWhite', 'Output white', 0, 255, 255)] },
    { id: 'posterize', name: 'Posterize', fn: A.posterize, params: [P('levels', 'Levels', 2, 32, 6)] },
    { id: 'sepia', name: 'Sepia', fn: A.sepia, key: 'Ctrl+Shift+E' },
    { id: 'temperature', name: 'Temperature / tint', fn: A.temperature, params: [P('temperature', 'Temperature', -100, 100, 0), P('tint', 'Tint', -100, 100, 0)] },
    { id: 'threshold', name: 'Threshold', fn: A.threshold, params: [P('level', 'Level', 1, 255, 128)] },
    { id: 'vibrance', name: 'Vibrance', fn: A.vibrance, params: [P('amount', 'Amount', -100, 100, 30)] },
  ];
  W.EFFECTS = [
    { group: 'Blur' },
    { id: 'blur', name: 'Gaussian blur', fn: E.blur, pad: (v) => v.radius * 2, params: [P('radius', 'Radius', 0, 200, 6, 'px')] },
    { id: 'motion', name: 'Motion blur', fn: E.motionBlur, pad: (v) => v.distance, params: [P('angle', 'Angle', -180, 180, 0, '°'), P('distance', 'Distance', 1, 200, 20, 'px')] },
    { id: 'median', name: 'Reduce noise', fn: E.median, pad: (v) => v.radius, params: [P('radius', 'Radius', 1, 8, 2, 'px')] },
    { group: 'Photo' },
    { id: 'sharpen', name: 'Sharpen', fn: E.sharpen, pad: (v) => v.radius * 2, params: [P('amount', 'Amount', 0, 300, 80, '%'), P('radius', 'Radius', 1, 20, 2, 'px')] },
    { id: 'glow', name: 'Glow', fn: E.glow, pad: (v) => v.radius * 2, params: [P('radius', 'Radius', 1, 100, 12, 'px'), P('strength', 'Strength', 0, 100, 60, '%')] },
    { id: 'vignette', name: 'Vignette', fn: E.vignette, pad: () => 'all', params: [P('radius', 'Size', 0, 100, 50, '%'), P('strength', 'Strength', 0, 100, 70, '%')] },
    { id: 'noise', name: 'Add noise', fn: E.noise, params: [P('intensity', 'Intensity', 0, 100, 30), P('color', 'Color', 0, 100, 40, '%'), P('coverage', 'Coverage', 1, 100, 100, '%')] },
    { group: 'Artistic' },
    { id: 'sketch', name: 'Pencil sketch', fn: E.sketch, pad: (v) => v.radius * 2, params: [P('radius', 'Pencil tip', 1, 40, 6, 'px'), P('darkness', 'Darkness', 10, 100, 50, '%')] },
    { id: 'oil', name: 'Oil painting', fn: E.oil, pad: (v) => v.radius, params: [P('radius', 'Brush size', 1, 8, 3, 'px'), P('levels', 'Coarseness', 3, 40, 16)] },
    { id: 'pixelate', name: 'Pixelate', fn: E.pixelate, pad: () => 'all', params: [P('size', 'Cell size', 2, 100, 10, 'px')] },
    { group: 'Stylize' },
    { id: 'emboss', name: 'Emboss', fn: E.emboss, pad: () => 2, params: [P('angle', 'Angle', -180, 180, 45, '°'), P('strength', 'Strength', 10, 200, 60)] },
    { id: 'edges', name: 'Edge detect', fn: E.edges, pad: () => 2 },
    { group: 'Distort' },
    { id: 'twist', name: 'Twist', fn: E.twist, pad: () => 'all', params: [P('angle', 'Amount', -720, 720, 180, '°'), P('size', 'Size', 10, 150, 100, '%')] },
    { id: 'bulge', name: 'Bulge', fn: E.bulge, pad: () => 'all', params: [P('amount', 'Amount', -100, 100, 60), P('size', 'Size', 10, 150, 100, '%')] },
    { id: 'frosted', name: 'Frosted glass', fn: E.frosted, pad: (v) => v.amount, params: [P('amount', 'Amount', 1, 40, 6, 'px')] },
  ];

  // Run a filter on the active layer, inside the selection. Returns a full-size result canvas.
  W.filterResult = (layer, def, values) => {
    const doc = W.doc, sel = doc.selection;
    let region = W.fullRect();
    if (sel) {
      const p = def.pad ? def.pad(values) : 0;
      region = p === 'all' ? W.fullRect() : W.clipRect({ x: sel.bounds.x - p, y: sel.bounds.y - p, w: sel.bounds.w + p * 2, h: sel.bounds.h + p * 2 });
    }
    const img = layer.canvas.getContext('2d').getImageData(region.x, region.y, region.w, region.h);
    const out = def.fn(img, values || {}) || img;
    const part = W.newCanvas(region.w, region.h);
    part.getContext('2d').putImageData(out, 0, 0);
    const res = W.newCanvas(doc.w, doc.h);
    const rc = res.getContext('2d');
    rc.drawImage(layer.canvas, 0, 0);
    if (sel) {
      rc.globalCompositeOperation = 'destination-out';
      rc.drawImage(sel.mask, 0, 0);
      const t = W.newCanvas(doc.w, doc.h);
      const tc = t.getContext('2d');
      tc.drawImage(part, region.x, region.y);
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(sel.mask, 0, 0);
      rc.globalCompositeOperation = 'source-over';
      rc.drawImage(t, 0, 0);
    } else {
      rc.clearRect(region.x, region.y, region.w, region.h);
      rc.drawImage(part, region.x, region.y);
    }
    return { canvas: res, rect: sel ? sel.bounds : region };
  };
  // Commit a full-size result canvas onto a layer as one undo step.
  W.commitLayerCanvas = (name, layer, canvas, rect) => {
    const tok = W.beginPixels(layer);
    const c = layer.canvas.getContext('2d');
    c.clearRect(0, 0, W.doc.w, W.doc.h);
    c.drawImage(canvas, 0, 0);
    W.endPixels(name, tok, rect || W.fullRect());
    W.emit('layers');
  };
})();
