// Synchronous PNG decoder for the Codename Engine web build.
// Returns {width, height, data: ArrayBuffer} with premultiplied RGBA pixels, or null.
(function () {
	function paeth(a, b, c) {
		var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
		return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
	}
	// Unfilters one (sub)image in place. Returns the offset after it.
	function unfilter(raw, off, out, outOff, stride, rows, bpp) {
		var prev = -1;
		for (var y = 0; y < rows; y++) {
			var ft = raw[off++];
			var row = outOff + y * stride;
			var i;
			switch (ft) {
				case 0: for (i = 0; i < stride; i++) out[row + i] = raw[off + i]; break;
				case 1:
					for (i = 0; i < bpp; i++) out[row + i] = raw[off + i];
					for (; i < stride; i++) out[row + i] = (raw[off + i] + out[row + i - bpp]) & 255;
					break;
				case 2:
					if (prev < 0) for (i = 0; i < stride; i++) out[row + i] = raw[off + i];
					else for (i = 0; i < stride; i++) out[row + i] = (raw[off + i] + out[prev + i]) & 255;
					break;
				case 3:
					if (prev < 0) {
						for (i = 0; i < bpp; i++) out[row + i] = raw[off + i];
						for (; i < stride; i++) out[row + i] = (raw[off + i] + (out[row + i - bpp] >> 1)) & 255;
					} else {
						for (i = 0; i < bpp; i++) out[row + i] = (raw[off + i] + (out[prev + i] >> 1)) & 255;
						for (; i < stride; i++) out[row + i] = (raw[off + i] + ((out[row + i - bpp] + out[prev + i]) >> 1)) & 255;
					}
					break;
				case 4:
					if (prev < 0) {
						for (i = 0; i < bpp; i++) out[row + i] = raw[off + i];
						for (; i < stride; i++) out[row + i] = (raw[off + i] + out[row + i - bpp]) & 255;
					} else {
						for (i = 0; i < bpp; i++) out[row + i] = (raw[off + i] + out[prev + i]) & 255;
						for (; i < stride; i++) out[row + i] = (raw[off + i] + paeth(out[row + i - bpp], out[prev + i], out[prev + i - bpp])) & 255;
					}
					break;
				default: throw new Error("bad PNG filter " + ft);
			}
			off += stride;
			prev = row;
		}
		return off;
	}

	function decode(u8) {
		if (u8.length < 8 || u8[0] !== 137 || u8[1] !== 80 || u8[2] !== 78 || u8[3] !== 71) return null;
		var inflate = (window.pako && window.pako.inflate) || (window.fflate && window.fflate.unzlibSync);
		if (!inflate) return null;
		var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
		var pos = 8, w = 0, h = 0, depth = 8, ctype = 6, interlace = 0, pal = null, trns = null, parts = [], total = 0;
		while (pos + 8 <= u8.length) {
			var len = dv.getUint32(pos), t = String.fromCharCode(u8[pos + 4], u8[pos + 5], u8[pos + 6], u8[pos + 7]), d = pos + 8;
			if (t === "IHDR") { w = dv.getUint32(d); h = dv.getUint32(d + 4); depth = u8[d + 8]; ctype = u8[d + 9]; interlace = u8[d + 12]; }
			else if (t === "PLTE") pal = u8.subarray(d, d + len);
			else if (t === "tRNS") trns = u8.subarray(d, d + len);
			else if (t === "IDAT") { parts.push(u8.subarray(d, d + len)); total += len; }
			else if (t === "IEND") break;
			pos = d + len + 4;
		}
		if (!w || !h) return null;
		var comp;
		if (parts.length === 1) comp = parts[0];
		else { comp = new Uint8Array(total); var o = 0; for (var p = 0; p < parts.length; p++) { comp.set(parts[p], o); o += parts[p].length; } }
		var raw = inflate(comp);
		var ch = ctype === 2 ? 3 : ctype === 4 ? 2 : ctype === 6 ? 4 : 1;
		var bitsPP = ch * depth, bpp = Math.max(1, bitsPP >> 3);
		var out = new Uint8Array(w * h * 4);

		// Writes pixels of an unfiltered (sub)image into out
		function emit(px, pw, ph, stride, x0, y0, dx, dy) {
			for (var y = 0; y < ph; y++) {
				var r = y * stride, oy = (y0 + y * dy) * w;
				for (var x = 0; x < pw; x++) {
					var oi = (oy + x0 + x * dx) * 4, R, G, B, A = 255, v;
					if (depth === 8) {
						var s = r + x * ch;
						switch (ctype) {
							case 6: R = px[s]; G = px[s + 1]; B = px[s + 2]; A = px[s + 3]; break;
							case 2: R = px[s]; G = px[s + 1]; B = px[s + 2];
								if (trns && trns.length >= 6 && R === trns[1] && G === trns[3] && B === trns[5]) A = 0; break;
							case 0: R = G = B = px[s]; if (trns && trns.length >= 2 && R === trns[1]) A = 0; break;
							case 4: R = G = B = px[s]; A = px[s + 1]; break;
							case 3: v = px[s]; R = pal[v * 3]; G = pal[v * 3 + 1]; B = pal[v * 3 + 2]; A = trns && v < trns.length ? trns[v] : 255; break;
						}
					} else if (depth === 16) {
						var s2 = r + x * ch * 2;
						switch (ctype) {
							case 6: R = px[s2]; G = px[s2 + 2]; B = px[s2 + 4]; A = px[s2 + 6]; break;
							case 2: R = px[s2]; G = px[s2 + 2]; B = px[s2 + 4]; break;
							case 0: R = G = B = px[s2]; break;
							case 4: R = G = B = px[s2]; A = px[s2 + 2]; break;
						}
					} else { // 1, 2, 4 bit grey or palette
						var bit = x * depth, byte = px[r + (bit >> 3)], sh = 8 - depth - (bit & 7);
						v = (byte >> sh) & ((1 << depth) - 1);
						if (ctype === 3) { R = pal[v * 3]; G = pal[v * 3 + 1]; B = pal[v * 3 + 2]; A = trns && v < trns.length ? trns[v] : 255; }
						else { var tv = v; v = Math.round(v * 255 / ((1 << depth) - 1)); R = G = B = v; if (trns && trns.length >= 2 && tv === ((trns[0] << 8) | trns[1])) A = 0; }
					}
					if (A === 255) { out[oi] = R; out[oi + 1] = G; out[oi + 2] = B; out[oi + 3] = 255; }
					else if (A === 0) { out[oi] = out[oi + 1] = out[oi + 2] = out[oi + 3] = 0; }
					else { out[oi] = (R * A + 127) / 255 | 0; out[oi + 1] = (G * A + 127) / 255 | 0; out[oi + 2] = (B * A + 127) / 255 | 0; out[oi + 3] = A; }
				}
			}
		}

		if (!interlace) {
			var stride = (w * bitsPP + 7) >> 3;
			// Fast path: 8-bit RGBA
			if (ctype === 6 && depth === 8) {
				unfilter(raw, 0, out, 0, stride, h, bpp);
				for (var i = 0, n = out.length; i < n; i += 4) {
					var a = out[i + 3];
					if (a === 255) continue;
					if (a === 0) { out[i] = out[i + 1] = out[i + 2] = 0; continue; }
					out[i] = (out[i] * a + 127) / 255 | 0; out[i + 1] = (out[i + 1] * a + 127) / 255 | 0; out[i + 2] = (out[i + 2] * a + 127) / 255 | 0;
				}
			} else {
				var px = new Uint8Array(stride * h);
				unfilter(raw, 0, px, 0, stride, h, bpp);
				emit(px, w, h, stride, 0, 0, 1, 1);
			}
		} else {
			var passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
			var off = 0;
			for (var pi = 0; pi < 7; pi++) {
				var P = passes[pi];
				var pw = Math.ceil((w - P[0]) / P[2]), ph = Math.ceil((h - P[1]) / P[3]);
				if (pw <= 0 || ph <= 0) continue;
				var st = (pw * bitsPP + 7) >> 3;
				var pbuf = new Uint8Array(st * ph);
				off = unfilter(raw, off, pbuf, 0, st, ph, bpp);
				emit(pbuf, pw, ph, st, P[0], P[1], P[2], P[3]);
			}
		}
		return { width: w, height: h, data: out.buffer };
	}

	window.cneDecodePNG = function (u8) {
		try { return decode(u8); }
		catch (e) { console.warn("PNG decode failed", e); return null; }
	};
})();
