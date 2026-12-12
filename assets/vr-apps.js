// WineDog VR windows: the Videos, Music, Chat, Maps and Draw tabs as floating windows in WineDog VR Home.
// assets/vr.js builds each window (a flat panel with a grab bar under it) and calls these.
// Each app is { id, label, icon, w, h (meters), pxW, pxH, dock, create(kit, self) } and create returns
// { draw(p, ctx), tick?(now), stick?(x, y, hand), pointer?(type, x, y, hand), open?(), close?() }.
//   kit: drawing helpers, pictures, the VR keyboard and the WineDog connection (see makeKit in vr.js).
//   self: this window: redraw(), close(), dock(hand), undock(), docked, scale(f).
// Windows are drawn on canvases, because a VR headset can't show normal web page parts.
(() => {
  const apps = (window.WDVRApps = window.WDVRApps || []);
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const fmt = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  };

  // A picture that fills a box (cropped to cover it), with a colored stand-in until it loads.
  function cover(kit, ctx, src, x, y, w, h, r, seed) {
    const img = src ? kit.img(src) : null;
    ctx.save();
    kit.rr(ctx, x, y, w, h, r);
    ctx.clip();
    if (img) {
      const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      ctx.drawImage(img, x + (w - img.naturalWidth * s) / 2, y + (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    } else {
      ctx.fillStyle = `hsl(${kit.hue(seed || '?')} 30% 22%)`;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }

  // Previous / next page buttons with "2 / 5" between them.
  function pager(kit, p, ctx, x, y, page, pages, set, id) {
    kit.button(p, ctx, x, y, 90, 50, '◀', id + '-prev', () => set(page - 1), { disabled: page <= 0, size: 28 });
    kit.button(p, ctx, x + 200, y, 90, 50, '▶', id + '-next', () => set(page + 1), { disabled: page >= pages - 1, size: 28 });
    kit.text(ctx, `${page + 1} / ${pages}`, x + 145, y + 26, { size: 24, color: kit.C.muted, align: 'center' });
  }

  // A text box that opens the VR keyboard.
  function field(kit, p, ctx, x, y, w, h, id, value, placeholder, open) {
    const typing = kit.typing(id);
    const hov = p.hit(x, y, w, h, 'field-' + id, open);
    ctx.fillStyle = hov || typing != null ? kit.C.hover : kit.C.panel2;
    kit.rr(ctx, x, y, w, h, h / 2);
    ctx.fill();
    ctx.strokeStyle = typing != null ? kit.C.accent : kit.C.line;
    ctx.lineWidth = 3;
    ctx.stroke();
    const shown = typing != null ? typing + '|' : value;
    ctx.font = '500 26px system-ui, sans-serif';
    kit.text(ctx, kit.fitText(ctx, shown || placeholder, w - 48, true), x + 24, y + h / 2 + 1, { size: 26, color: shown ? kit.C.text : kit.C.muted });
  }

  // ================================================================ Videos
  apps.push({
    id: 'videos', label: 'Videos', icon: '🎬', w: 1.4, h: 0.86, pxW: 1400, pxH: 860, dock: true,
    create(kit, self) {
      const V = () => window.WDVideos?.vr;
      let side = 'queue', page = 0, note = '', sig = '', last = 0;
      const PER = 6;
      function playLink(text) {
        const v = window.WDVideos?.parse?.(text);
        if (!v) { note = "That doesn't look like a YouTube link."; self.redraw(); return; }
        note = '';
        V().play(v);
        self.redraw();
      }
      return {
        draw(p, ctx) {
          const { C } = kit;
          const s = V()?.state() || { queue: [], history: [] };
          kit.text(ctx, 'Videos', 36, 56, { size: 44, weight: 700 });
          kit.button(p, ctx, 520, 26, 200, 60, 'Type link', 'link', () => kit.type({ id: 'vlink', name: 'YouTube link', value: '', enter: playLink }), { size: 28 });
          kit.button(p, ctx, 736, 26, 160, 60, 'Paste', 'paste', async () => {
            try { playLink(await navigator.clipboard.readText()); } catch { note = "Couldn't read the clipboard. Use Type link."; self.redraw(); }
          }, { size: 28 });
          kit.button(p, ctx, 1110, 26, 254, 60, self.docked ? 'Undock' : 'Dock to hand', 'dock', (x, y, h) => (self.docked ? self.undock() : self.dock(h)), { size: 28, primary: !self.docked });

          // The picture: YouTube's own player can't be copied into VR, so its cover and the captions go here.
          const px = 36, py = 104, pw = 860, ph = 484;
          ctx.fillStyle = '#05070b';
          kit.rr(ctx, px, py, pw, ph, 20);
          ctx.fill();
          if (s.current?.id) cover(kit, ctx, V().thumb(s.current.id, 'hqdefault'), px, py, pw, ph, 20, s.current.id);
          if (s.current) {
            ctx.fillStyle = 'rgba(0,0,0,.35)';
            kit.rr(ctx, px, py, pw, ph, 20);
            ctx.fill();
            if (!s.playing) kit.text(ctx, s.buffering ? '…' : '▶', px + pw / 2, py + ph / 2, { size: 120, align: 'center', color: 'rgba(255,255,255,.9)' });
            if (s.line) {
              ctx.font = '600 34px system-ui, sans-serif';
              const lines = kit.wrap(ctx, s.line, pw - 80, 2);
              const bh = lines.length * 44 + 20;
              ctx.fillStyle = 'rgba(0,0,0,.75)';
              kit.rr(ctx, px + 24, py + ph - bh - 20, pw - 48, bh, 14);
              ctx.fill();
              lines.forEach((l, i) => kit.text(ctx, l, px + pw / 2, py + ph - bh - 20 + 32 + i * 44, { size: 34, weight: 600, align: 'center' }));
            }
          } else {
            kit.text(ctx, 'Nothing playing', px + pw / 2, py + ph / 2 - 24, { size: 40, weight: 600, align: 'center' });
            kit.text(ctx, 'Pick a video on the right, or use Type link.', px + pw / 2, py + ph / 2 + 30, { size: 26, align: 'center', color: C.muted });
          }
          ctx.font = '600 32px system-ui, sans-serif';
          kit.text(ctx, kit.fitText(ctx, s.title || (s.current ? 'YouTube video' : ''), pw), px, 626, { size: 32, weight: 600 });
          if (s.error || note) {
            ctx.font = '500 24px system-ui, sans-serif';
            kit.text(ctx, kit.fitText(ctx, s.error || note, pw), px, 662, { size: 24, color: C.gold });
          }
          // Progress bar (point and pull the trigger to jump).
          const by = 690, f = s.dur ? Math.min(1, s.time / s.dur) : 0;
          p.hit(px, by - 18, pw, 44, 'seek', (x) => { if (s.dur) V().seek(((x - px) / pw) * s.dur); });
          ctx.fillStyle = C.panel2;
          kit.rr(ctx, px, by, pw, 12, 6); ctx.fill();
          ctx.fillStyle = C.accent;
          kit.rr(ctx, px, by, Math.max(12, pw * f), 12, 6); ctx.fill();
          kit.text(ctx, fmt(s.time), px, by + 40, { size: 22, color: C.muted });
          kit.text(ctx, fmt(s.dur), px + pw, by + 40, { size: 22, color: C.muted, align: 'right' });
          const cy = 744;
          kit.button(p, ctx, px, cy, 130, 70, '−10s', 'back', () => V().seek(s.time - 10), { disabled: !s.current, size: 28 });
          kit.button(p, ctx, px + 144, cy, 200, 70, s.playing ? 'Pause' : 'Play', 'toggle', () => V().toggle(), { primary: true, disabled: !s.current, size: 30 });
          kit.button(p, ctx, px + 358, cy, 130, 70, '+10s', 'fwd', () => V().seek(s.time + 10), { disabled: !s.current, size: 28 });
          kit.button(p, ctx, px + 502, cy, 150, 70, 'Next', 'next', () => V().next(), { disabled: !s.queue.length, size: 28 });
          kit.button(p, ctx, px + 680, cy, 86, 70, '−', 'smaller', () => self.scale(1 / 1.2), { size: 36 });
          kit.button(p, ctx, px + 774, cy, 86, 70, '+', 'bigger', () => self.scale(1.2), { size: 36 });
          kit.text(ctx, 'Sound, captions and controls play here. YouTube doesn’t let its moving picture be shown in VR.', px, 838, { size: 21, color: C.muted });

          // Up next / History
          const sx = 930, sw = 434;
          const tabs = [['queue', `Up next${s.queue.length ? ` (${s.queue.length})` : ''}`], ['history', 'History']];
          tabs.forEach(([id, label], i) => kit.button(p, ctx, sx + i * (sw / 2 + 4), 104, sw / 2 - 4, 56, label, 'side-' + id,
            () => { side = id; page = 0; self.redraw(); }, { primary: side === id, size: 26 }));
          const list = side === 'queue' ? s.queue : s.history;
          const pages = Math.max(1, Math.ceil(list.length / PER));
          page = Math.min(page, pages - 1);
          list.slice(page * PER, page * PER + PER).forEach((v, n) => {
            const i = page * PER + n;
            const y = 176 + n * 96;
            const hov = p.hit(sx, y, sw, 88, 'row-' + i, () => V().play(v));
            ctx.fillStyle = hov ? C.hover : 'rgba(0,0,0,0)';
            kit.rr(ctx, sx, y, sw, 88, 14); ctx.fill();
            cover(kit, ctx, v.id ? V().thumb(v.id) : null, sx + 6, y + 6, 136, 76, 10, v.id || v.list);
            ctx.font = '500 23px system-ui, sans-serif';
            kit.wrap(ctx, V().title(v) || (v.id ? 'YouTube video' : 'YouTube playlist'), sw - 220, 2)
              .forEach((l, k) => kit.text(ctx, l, sx + 156, y + 30 + k * 30, { size: 23 }));
            if (side === 'queue') kit.button(p, ctx, sx + sw - 56, y + 20, 48, 48, '✕', 'rm-' + i, () => { V().unqueue(i); self.redraw(); }, { size: 24 });
            else kit.button(p, ctx, sx + sw - 56, y + 20, 48, 48, '+', 'q-' + i, () => { V().queue(v); self.redraw(); }, { size: 28 });
          });
          if (!list.length) kit.text(ctx, side === 'queue' ? 'Nothing queued.' : 'Videos you watch show up here.', sx + sw / 2, 300, { size: 24, color: C.muted, align: 'center' });
          pager(kit, p, ctx, sx + 72, 770, page, pages, (n) => { page = n; self.redraw(); }, 'vp');
        },
        tick(now) {
          if (now - last < 250) return;
          last = now;
          const s = V()?.state();
          if (!s) return;
          const k = [s.current?.id, s.title, s.playing, s.buffering, Math.floor(s.time), Math.floor(s.dur), s.line, s.queue.length, s.history.length, s.error].join('|');
          if (k !== sig) { sig = k; self.redraw(); }
        },
      };
    },
  });

  // ================================================================ Music
  apps.push({
    id: 'music', label: 'Music', icon: '🎵', w: 1.4, h: 0.86, pxW: 1400, pxH: 860,
    create(kit, self) {
      const M = () => window.WDMusic;
      let pane = 'list', page = 0, q = '', sig = '', last = 0;
      const PER = 8;
      return {
        open() { M()?.init(); },
        draw(p, ctx) {
          const { C } = kit;
          if (!M()) { kit.text(ctx, 'Music isn’t available.', 700, 430, { size: 32, align: 'center' }); return; }
          const s = M().state();
          kit.text(ctx, 'Music', 36, 56, { size: 44, weight: 700 });
          // Now playing
          const lx = 36, lw = 520;
          const cur = s.current;
          cover(kit, ctx, cur?.art, lx + (lw - 300) / 2, 104, 300, 300, 24, cur?.title);
          if (!cur) kit.text(ctx, '♪', lx + lw / 2, 254, { size: 120, align: 'center', color: C.muted });
          ctx.font = '700 34px system-ui, sans-serif';
          kit.text(ctx, kit.fitText(ctx, cur?.title || 'Pick a song', lw), lx + lw / 2, 446, { size: 34, weight: 700, align: 'center' });
          ctx.font = '500 25px system-ui, sans-serif';
          kit.text(ctx, kit.fitText(ctx, cur ? cur.artist + (cur.album ? ' · ' + cur.album : '') : '', lw), lx + lw / 2, 486, { size: 25, align: 'center', color: C.muted });
          if (cur && s.preview) kit.text(ctx, '30-second preview', lx + lw / 2, 520, { size: 22, align: 'center', color: C.gold });
          const by = 550, f = s.dur ? Math.min(1, s.pos / s.dur) : 0;
          p.hit(lx, by - 18, lw, 44, 'seek', (x) => { if (s.dur) M().seek(((x - lx) / lw) * s.dur); });
          ctx.fillStyle = C.panel2; kit.rr(ctx, lx, by, lw, 12, 6); ctx.fill();
          ctx.fillStyle = C.accent; kit.rr(ctx, lx, by, Math.max(12, lw * f), 12, 6); ctx.fill();
          kit.text(ctx, fmt(s.pos), lx, by + 40, { size: 22, color: C.muted });
          kit.text(ctx, fmt(s.dur), lx + lw, by + 40, { size: 22, color: C.muted, align: 'right' });
          const cy = 618;
          kit.button(p, ctx, lx, cy, 92, 76, '⤮', 'shuffle', () => { M().toggleShuffle(); self.redraw(); }, { primary: s.shuffle, size: 34 });
          kit.button(p, ctx, lx + 104, cy, 92, 76, '⏮', 'prev', () => M().prev(), { size: 30 });
          kit.button(p, ctx, lx + 208, cy, 104, 76, s.loading ? '…' : s.playing ? '❚❚' : '▶', 'toggle', () => M().toggle(), { primary: true, size: 34, disabled: !cur });
          kit.button(p, ctx, lx + 324, cy, 92, 76, '⏭', 'next', () => M().next(), { size: 30 });
          kit.button(p, ctx, lx + 428, cy, 92, 76, '⟳', 'repeat', () => { M().toggleRepeat(); self.redraw(); }, { primary: s.repeat, size: 34 });
          const ey = 716;
          kit.button(p, ctx, lx, ey, 120, 64, M().isLiked(cur) ? '♥' : '♡', 'like', () => { M().like(cur); self.redraw(); }, { disabled: !cur, size: 34 });
          kit.button(p, ctx, lx + 134, ey, 186, 64, 'Full songs', 'm-full', () => M().setMode('full'), { primary: s.mode === 'full', size: 24 });
          kit.button(p, ctx, lx + 334, ey, 186, 64, 'Previews', 'm-prev', () => M().setMode('preview'), { primary: s.mode === 'preview', size: 24 });
          kit.text(ctx, 'Full songs play from YouTube, previews from iTunes.', lx, 820, { size: 21, color: C.muted });

          // Lists
          const rx = 600, rw = 764;
          [['list', 'Songs'], ['liked', 'Liked'], ['recent', 'Recent']].forEach(([id, label], i) =>
            kit.button(p, ctx, rx + i * 132, 104, 124, 56, label, 'pane-' + id, () => { pane = id; page = 0; self.redraw(); }, { primary: pane === id, size: 24 }));
          field(kit, p, ctx, rx + 404, 104, rw - 404, 56, 'msearch', q, '🔍  Search songs', () => kit.type({
            id: 'msearch', name: 'Music search', value: q,
            enter: (v) => { q = v; pane = 'list'; page = 0; M().search(v); self.redraw(); },
          }));
          const items = pane === 'liked' ? s.liked : pane === 'recent' ? s.recent : s.list;
          kit.text(ctx, pane === 'liked' ? 'Liked songs' : pane === 'recent' ? 'Recently played' : s.listTitle, rx, 196, { size: 28, weight: 700 });
          const pages = Math.max(1, Math.ceil(items.length / PER));
          page = Math.min(page, pages - 1);
          items.slice(page * PER, page * PER + PER).forEach((song, n) => {
            const i = page * PER + n;
            const y = 220 + n * 70;
            const on = cur?.id === song.id;
            const hov = p.hit(rx, y, rw, 66, 'song-' + i, () => M().playFrom(items, i));
            ctx.fillStyle = on ? 'rgba(79,179,255,.18)' : hov ? C.hover : 'rgba(0,0,0,0)';
            kit.rr(ctx, rx, y, rw, 66, 12); ctx.fill();
            cover(kit, ctx, song.thumb, rx + 6, y + 5, 56, 56, 8, song.title);
            ctx.font = '600 25px system-ui, sans-serif';
            kit.text(ctx, kit.fitText(ctx, song.title, rw - 200), rx + 76, y + 22, { size: 25, weight: 600, color: on ? C.accent : C.text });
            ctx.font = '500 21px system-ui, sans-serif';
            kit.text(ctx, kit.fitText(ctx, song.artist, rw - 200), rx + 76, y + 50, { size: 21, color: C.muted });
            kit.text(ctx, fmt(song.ms / 1000), rx + rw - 16, y + 34, { size: 22, color: C.muted, align: 'right' });
          });
          if (!items.length) kit.text(ctx, pane === 'list' ? 'Loading…' : 'Nothing here yet.', rx + rw / 2, 400, { size: 26, color: C.muted, align: 'center' });
          pager(kit, p, ctx, rx + rw / 2 - 145, 790, page, pages, (n) => { page = n; self.redraw(); }, 'mp');
        },
        tick(now) {
          if (now - last < 400) return;
          last = now;
          const s = M()?.state();
          if (!s) return;
          const k = [s.current?.id, s.playing, s.loading, Math.floor(s.pos), Math.floor(s.dur), s.list.length, s.listTitle, s.liked.length, s.recent.length, s.mode, s.shuffle, s.repeat].join('|');
          if (k !== sig) { sig = k; self.redraw(); }
        },
      };
    },
  });

  // ================================================================ Chat
  apps.push({
    id: 'chat', label: 'Chat', icon: '💬', w: 1.4, h: 0.86, pxW: 1400, pxH: 860,
    create(kit, self) {
      const api = (...a) => window.WDApi(...a);
      const signedIn = () => !!localStorage.getItem('winedog_token') && !!window.WDApi;
      let friends = [], incoming = [], groups = [], err = '';
      let open = null;        // { type: 'dm' | 'group', id, name }
      let msgs = [], lastId = 0, people = new Map(), scroll = 0, draft = '', sending = false;
      let listPage = 0, lastList = 0, lastPoll = 0, polling = false;
      const ROWS = 8;

      async function loadList() {
        lastList = performance.now();
        if (!signedIn()) return;
        try {
          const [f, g] = await Promise.all([api('/api/friends'), api('/api/groups').catch(() => ({ groups }))]);
          friends = f.friends || [];
          incoming = f.incoming || [];
          groups = g.groups || [];
          err = '';
        } catch (e) { err = e.message; }
        self.redraw();
      }
      async function poll() {
        if (!open || polling) return;
        polling = true;
        lastPoll = performance.now();
        const cur = open;
        try {
          const r = await api(cur.type === 'dm' ? `/api/chat/${cur.id}?after=${lastId}` : `/api/groups/${cur.id}/messages?after=${lastId}`);
          if (cur !== open) return;
          for (const [id, u] of Object.entries(r.people || {})) people.set(Number(id), u);
          for (const m of r.messages || []) if (m.id > lastId) { msgs.push(m); lastId = m.id; }
          const gone = (r.deleted || []).map((d) => (typeof d === 'object' ? d.id : d));
          for (const m of msgs) if (gone.includes(m.id)) m.deleted = true;
          const old = Date.now() / 1000 - 86400;
          msgs = msgs.filter((m) => m.at >= old).slice(-200);
          self.redraw();
        } catch (e) {
          if (cur === open && (e.status === 403 || e.status === 404)) { open = null; err = e.message; self.redraw(); }
        } finally { polling = false; }
      }
      function openConvo(next) {
        open = next;
        msgs = []; lastId = 0; people = new Map(); scroll = 0; draft = '';
        self.redraw();
        poll().then(() => loadList());
      }
      async function send(text) {
        text = (text || '').trim();
        if (!text || !open || sending) return;
        sending = true;
        draft = '';
        kit.clearTyping('chat');
        self.redraw();
        try {
          const { message } = await api(open.type === 'dm' ? `/api/chat/${open.id}` : `/api/groups/${open.id}/messages`, { method: 'POST', body: JSON.stringify({ body: text }) });
          if (message && message.id > lastId) { msgs.push(message); lastId = message.id; }
          scroll = 0;
        } catch (e) { draft = text; err = e.message; }
        sending = false;
        self.redraw();
      }
      function avatar(ctx, name, x, y, r) {
        ctx.fillStyle = `hsl(${kit.hue(name || '?')} 45% 40%)`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        kit.text(ctx, (name || '?').trim().slice(0, 1).toUpperCase(), x, y + 1, { size: r, weight: 700, align: 'center' });
      }
      const status = (u) => (window.WDPeople?.statusText ? window.WDPeople.statusText(u) : u.online ? 'Online' : 'Offline');

      return {
        open() { loadList(); if (open) poll(); },
        draw(p, ctx) {
          const { C } = kit;
          kit.text(ctx, 'Chat', 36, 56, { size: 44, weight: 700 });
          if (!signedIn()) {
            kit.text(ctx, 'Sign in to WineDog to chat.', 700, 400, { size: 34, align: 'center' });
            kit.text(ctx, 'Exit VR and sign in on the Home tab, then come back.', 700, 450, { size: 26, align: 'center', color: C.muted });
            return;
          }
          // Left: groups, then friends.
          const lx = 24, lw = 420;
          const rows = [
            ...groups.map((g) => ({ key: 'g' + g.id, name: g.name, sub: g.last ? (g.last.system ? g.last.body : (g.last.mine ? 'You: ' : g.last.from + ': ') + g.last.body) : `${g.memberCount} people`, unread: g.unread, open: { type: 'group', id: g.id, name: g.name } })),
            ...friends.map((u) => ({ key: 'f' + u.id, name: u.name, sub: status(u), online: !!u.online, unread: u.unread, open: { type: 'dm', id: u.id, name: u.name } })),
          ];
          const pages = Math.max(1, Math.ceil(rows.length / ROWS));
          listPage = Math.min(listPage, pages - 1);
          rows.slice(listPage * ROWS, listPage * ROWS + ROWS).forEach((r, n) => {
            const y = 96 + n * 80;
            const on = open && (open.type === 'group' ? 'g' : 'f') + open.id === r.key;
            const hov = p.hit(lx, y, lw, 74, 'c-' + r.key, () => openConvo(r.open));
            ctx.fillStyle = on ? 'rgba(79,179,255,.18)' : hov ? C.hover : 'rgba(0,0,0,0)';
            kit.rr(ctx, lx, y, lw, 74, 14); ctx.fill();
            avatar(ctx, r.name, lx + 40, y + 37, 26);
            if (r.online) { ctx.fillStyle = '#3ecf6e'; ctx.beginPath(); ctx.arc(lx + 60, y + 56, 8, 0, Math.PI * 2); ctx.fill(); }
            ctx.font = '600 25px system-ui, sans-serif';
            kit.text(ctx, kit.fitText(ctx, r.name, lw - 140), lx + 80, y + 26, { size: 25, weight: 600 });
            ctx.font = '500 20px system-ui, sans-serif';
            kit.text(ctx, kit.fitText(ctx, r.sub || '', lw - 140), lx + 80, y + 54, { size: 20, color: C.muted });
            if (r.unread && !on) {
              ctx.fillStyle = C.danger; kit.rr(ctx, lx + lw - 58, y + 22, 44, 30, 15); ctx.fill();
              kit.text(ctx, String(r.unread), lx + lw - 36, y + 38, { size: 20, weight: 700, align: 'center' });
            }
          });
          if (!rows.length) kit.text(ctx, err || 'No friends yet.', lx + lw / 2, 200, { size: 24, color: C.muted, align: 'center' });
          if (incoming.length) kit.text(ctx, `${incoming.length} friend request${incoming.length === 1 ? '' : 's'}: answer them on the Chat tab.`, lx, 760, { size: 19, color: C.gold });
          pager(kit, p, ctx, lx + lw / 2 - 145, 784, listPage, pages, (n) => { listPage = n; self.redraw(); }, 'cl');

          // Right: the open conversation.
          const rx = 470, rw = 894;
          ctx.fillStyle = 'rgba(0,0,0,.18)';
          kit.rr(ctx, rx, 24, rw, 812, 22); ctx.fill();
          if (!open) {
            kit.text(ctx, 'Pick a friend or a group to start chatting.', rx + rw / 2, 420, { size: 28, color: C.muted, align: 'center' });
            return;
          }
          ctx.font = '700 32px system-ui, sans-serif';
          kit.text(ctx, kit.fitText(ctx, open.name, rw - 200), rx + 28, 64, { size: 32, weight: 700 });
          kit.button(p, ctx, rx + rw - 150, 36, 60, 56, '▲', 'up', () => { scroll = Math.min(msgs.length - 1, scroll + 3); self.redraw(); }, { size: 24 });
          kit.button(p, ctx, rx + rw - 80, 36, 60, 56, '▼', 'down', () => { scroll = Math.max(0, scroll - 3); self.redraw(); }, { size: 24, disabled: scroll === 0 });
          // Messages, newest at the bottom.
          const top = 108, bottom = 740, maxW = 560;
          ctx.save();
          ctx.beginPath(); ctx.rect(rx, top, rw, bottom - top); ctx.clip();
          let y = bottom;
          for (let i = msgs.length - 1 - scroll; i >= 0 && y > top; i--) {
            const m = msgs[i];
            ctx.font = '500 25px system-ui, sans-serif';
            if (m.system) {
              y -= 40;
              kit.text(ctx, kit.fitText(ctx, m.body, rw - 80), rx + rw / 2, y + 16, { size: 21, color: C.muted, align: 'center' });
              continue;
            }
            const body = m.deleted ? 'Message deleted' : [m.image ? '📷 Picture' : '', m.body || ''].filter(Boolean).join('  ');
            const lines = kit.wrap(ctx, body, maxW, 8);
            const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 36;
            const h = lines.length * 34 + 20;
            const who = open.type === 'group' && !m.mine ? (people.get(m.from)?.name || 'Someone') : '';
            y -= h + (who ? 28 : 0) + 12;
            const x = m.mine ? rx + rw - 28 - w : rx + 28;
            if (who) kit.text(ctx, who, x + 6, y + 12, { size: 20, color: C.muted });
            const by = y + (who ? 28 : 0);
            ctx.fillStyle = m.mine ? C.accent : C.panel2;
            kit.rr(ctx, x, by, w, h, 18); ctx.fill();
            lines.forEach((l, k) => kit.text(ctx, l, x + 18, by + 27 + k * 34, { size: 25, color: m.deleted ? C.muted : m.mine ? C.accentText : C.text }));
          }
          if (!msgs.length) kit.text(ctx, 'Say hi! Messages disappear after 24 hours.', rx + rw / 2, 420, { size: 24, color: C.muted, align: 'center' });
          ctx.restore();
          field(kit, p, ctx, rx + 24, 756, rw - 220, 64, 'chat', draft, open.type === 'group' ? 'Message the group' : 'Message', () => kit.type({
            id: 'chat', name: 'Message to ' + open.name, value: draft, keepOpen: true,
            change: (v) => { draft = v; },
            enter: (v) => send(v),
          }));
          kit.button(p, ctx, rx + rw - 180, 756, 156, 64, sending ? '…' : 'Send', 'send', () => send(kit.typing('chat') ?? draft), { primary: true, size: 28 });
          if (err) kit.text(ctx, kit.fitText(ctx, err, rw - 300), rx + 28, 96, { size: 20, color: C.gold });
        },
        stick(x, y) {
          if (!open || Math.abs(y) < 0.6) { this.flick = false; return; }
          if (this.flick) return;
          this.flick = true;
          scroll = y < 0 ? Math.min(msgs.length - 1, scroll + 3) : Math.max(0, scroll - 3);
          self.redraw();
        },
        tick(now) {
          if (now - lastList > 15000) loadList();
          if (open && now - lastPoll > (open.type === 'group' ? 2500 : 3000)) poll();
        },
      };
    },
  });

  // ================================================================ Maps
  apps.push({
    id: 'maps', label: 'Maps', icon: '🗺️', w: 1.4, h: 0.9, pxW: 1400, pxH: 900,
    create(kit, self) {
      const TILE = 256;
      const SOURCES = {
        map: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, max: 19, credit: '© OpenStreetMap contributors' },
        sat: { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, max: 19, credit: 'Imagery © Esri, Maxar, Earthstar Geographics' },
      };
      const box = { x: 24, y: 104, w: 1352, h: 690 };
      let type = 'map', z = 4, cx = 0, cy = 0, pin = null, q = '', note = '', drag = null, flick = false, started = false;
      const tiles = new Map();
      const project = (lat, lon, zz) => {
        const s = TILE * 2 ** zz;
        const r = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
        return { x: ((lon + 180) / 360) * s, y: (0.5 - Math.log((1 + r) / (1 - r)) / (4 * Math.PI)) * s };
      };
      function center(lat, lon, zz) { z = zz; const p = project(lat, lon, z); cx = p.x; cy = p.y; }
      function zoom(d) {
        const nz = Math.max(2, Math.min(SOURCES[type].max, z + d));
        if (nz === z) return;
        const f = 2 ** (nz - z);
        cx *= f; cy *= f; z = nz;
        self.redraw();
      }
      function tile(zz, x, y) {
        const n = 2 ** zz;
        if (y < 0 || y >= n) return null;
        x = ((x % n) + n) % n;
        const key = `${type}/${zz}/${x}/${y}`;
        let t = tiles.get(key);
        if (!t) {
          if (tiles.size > 400) tiles.delete(tiles.keys().next().value);
          t = new Image();
          t.crossOrigin = 'anonymous';
          t.decoding = 'async';
          t.onload = () => { t.ok = true; self.redraw(); };
          t.src = SOURCES[type].url(zz, x, y);
          tiles.set(key, t);
        }
        return t.ok ? t : null;
      }
      async function go(place) {
        place = (place || '').trim();
        if (!place) return;
        q = place;
        note = 'Searching…';
        self.redraw();
        try {
          const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`, { headers: { Accept: 'application/json' } });
          const [hit] = await r.json();
          if (!hit) { note = `Couldn't find "${place}".`; self.redraw(); return; }
          const lat = +hit.lat, lon = +hit.lon;
          let zz = 13;
          if (hit.boundingbox) {
            const [s, n, w, e] = hit.boundingbox.map(Number);
            const span = Math.max((n - s) / box.h * 1.4, (e - w) / box.w);
            zz = Math.max(3, Math.min(17, Math.floor(Math.log2(360 / (span * TILE) || 1) + 0.0)));
          }
          center(lat, lon, zz);
          pin = { lat, lon };
          note = '';
          const recent = read('wd_map_recent', []).filter((p) => p.key !== 'q:' + place);
          write('wd_map_recent', [{ key: 'q:' + place, label: place, q: place, from: '', to: '', mode: 'd' }, ...recent].slice(0, 12));
        } catch { note = "The place search isn't reachable right now."; }
        self.redraw();
      }
      return {
        open() {
          if (started) return;
          started = true;
          center(39.8, -98.6, 4);
          const st = read('wd_map_state', {});
          if (st.q) go(st.q);
        },
        draw(p, ctx) {
          const { C } = kit;
          kit.text(ctx, 'Maps', 36, 56, { size: 44, weight: 700 });
          field(kit, p, ctx, 190, 26, 560, 60, 'mapq', q, '🔍  Search a place or address', () => kit.type({ id: 'mapq', name: 'Map search', value: q, enter: go }));
          kit.button(p, ctx, 770, 26, 150, 60, 'Map', 't-map', () => { type = 'map'; self.redraw(); }, { primary: type === 'map', size: 26 });
          kit.button(p, ctx, 930, 26, 170, 60, 'Satellite', 't-sat', () => { type = 'sat'; self.redraw(); }, { primary: type === 'sat', size: 26 });
          kit.button(p, ctx, 1150, 26, 100, 60, '−', 'zout', () => zoom(-1), { size: 38 });
          kit.button(p, ctx, 1264, 26, 100, 60, '+', 'zin', () => zoom(1), { size: 38 });

          // The map
          ctx.save();
          kit.rr(ctx, box.x, box.y, box.w, box.h, 18);
          ctx.clip();
          ctx.fillStyle = type === 'sat' ? '#0a0f16' : '#aad3df';
          ctx.fillRect(box.x, box.y, box.w, box.h);
          const left = cx - box.w / 2, topY = cy - box.h / 2;
          const x0 = Math.floor(left / TILE), x1 = Math.floor((left + box.w) / TILE);
          const y0 = Math.floor(topY / TILE), y1 = Math.floor((topY + box.h) / TILE);
          for (let ty = y0; ty <= y1; ty++) {
            for (let tx = x0; tx <= x1; tx++) {
              const dx = box.x + tx * TILE - left, dy = box.y + ty * TILE - topY;
              const t = tile(z, tx, ty);
              if (t) { ctx.drawImage(t, dx, dy, TILE, TILE); continue; }
              // While a tile loads, stretch the one above it.
              if (z > 2) {
                const up = tile(z - 1, Math.floor(tx / 2), Math.floor(ty / 2));
                if (up) ctx.drawImage(up, (tx % 2 + 2) % 2 * 128, (ty % 2 + 2) % 2 * 128, 128, 128, dx, dy, TILE, TILE);
              }
            }
          }
          if (pin) {
            const pp = project(pin.lat, pin.lon, z);
            const px = box.x + pp.x - left, py = box.y + pp.y - topY;
            ctx.fillStyle = C.danger;
            ctx.beginPath(); ctx.arc(px, py - 34, 18, Math.PI, 0); ctx.lineTo(px, py); ctx.closePath(); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, py - 34, 7, 0, Math.PI * 2); ctx.fill();
          }
          ctx.fillStyle = 'rgba(0,0,0,.55)';
          ctx.font = '500 18px system-ui, sans-serif';
          const credit = SOURCES[type].credit;
          const cw = ctx.measureText(credit).width + 20;
          ctx.fillRect(box.x + box.w - cw, box.y + box.h - 30, cw, 30);
          kit.text(ctx, credit, box.x + box.w - 10, box.y + box.h - 14, { size: 18, color: '#fff', align: 'right' });
          ctx.restore();
          if (note) {
            ctx.font = '600 24px system-ui, sans-serif';
            const w = ctx.measureText(note).width + 40;
            ctx.fillStyle = 'rgba(10,14,20,.85)'; kit.rr(ctx, box.x + box.w / 2 - w / 2, box.y + 16, w, 46, 23); ctx.fill();
            kit.text(ctx, note, box.x + box.w / 2, box.y + 40, { size: 24, weight: 600, align: 'center' });
          }

          // Saved and recent places
          const places = [...read('wd_map_saved', []), ...read('wd_map_recent', [])].filter((pl) => pl.q && !pl.to);
          const seen = new Set();
          let x = 24;
          ctx.font = '600 22px system-ui, sans-serif';
          for (const pl of places) {
            if (seen.has(pl.q)) continue;
            seen.add(pl.q);
            const label = kit.fitText(ctx, pl.label || pl.q, 260);
            const w = ctx.measureText(label).width + 40;
            if (x + w > 1376) break;
            kit.button(p, ctx, x, 812, w, 60, label, 'pl-' + pl.q, () => go(pl.q), { size: 22 });
            x += w + 10;
          }
          if (!seen.size) kit.text(ctx, 'Point and pull the trigger to drag the map. Push the stick up or down to zoom.', 36, 842, { size: 22, color: C.muted });
        },
        pointer(kind, x, y) {
          if (kind === 'down') {
            if (x < box.x || y < box.y || x > box.x + box.w || y > box.y + box.h) return false;
            drag = { x, y, cx, cy };
            return true;
          }
          if (!drag) return false;
          cx = drag.cx - (x - drag.x);
          cy = Math.max(0, Math.min(TILE * 2 ** z, drag.cy - (y - drag.y)));
          if (kind === 'up') drag = null;
          self.redraw();
          return true;
        },
        stick(x, y) {
          if (Math.abs(y) < 0.6) { flick = false; return; }
          if (flick) return;
          flick = true;
          zoom(y < 0 ? 1 : -1);
        },
      };
    },
  });

  // ================================================================ Draw
  // Paints on the same picture as the Draw tab (assets/draw), with its own brushes and undo.
  apps.push({
    id: 'draw', label: 'Draw', icon: '🎨', w: 1.5, h: 0.92, pxW: 1500, pxH: 920,
    create(kit, self) {
      const W = () => window.WDDraw;
      const COLORS = ['#000000', '#ffffff', '#e0566b', '#f5a142', '#f5c451', '#4fcf6e', '#4fb3ff', '#7a6cff', '#c86cff', '#ff7ac8', '#8a5a3c', '#7f8a99'];
      const TOOLS = [['brush', 'Brush'], ['pencil', 'Pencil'], ['eraser', 'Eraser'], ['fill', 'Fill']];
      const area = { x: 250, y: 100, w: 1226, h: 690 };
      let ready = false, fit = null, painting = false, dirty = false, lastFrame = 0;
      const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 1];
      const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      function place() {
        const d = W().doc;
        const s = Math.min(area.w / d.w, area.h / d.h);
        fit = { s, x: area.x + (area.w - d.w * s) / 2, y: area.y + (area.h - d.h * s) / 2, w: d.w * s, h: d.h * s };
      }
      function pt(x, y, hand) {
        const pressure = hand?.source?.gamepad?.buttons?.[0]?.value || 0.5;
        return { x: (x - fit.x) / fit.s, y: (y - fit.y) / fit.s, button: 0, shift: false, alt: false, ctrl: false, pressure: Math.max(0.1, pressure), pointerType: 'pen' };
      }
      return {
        async open() {
          if (!W()?.showEditor) return;
          await W().showEditor();
          if (!W().tool || !TOOLS.some(([id]) => id === W().tool.id)) W().setTool('brush');
          ready = true;
          if (!this.hooked) { this.hooked = true; for (const ev of ['history', 'layers', 'resize', 'colors', 'tool']) W().on(ev, () => { dirty = true; }); }
          self.redraw();
        },
        close() { if (painting) { W()?.tool?.up?.(pt(0, 0)); painting = false; } W()?.finishTool?.(); },
        draw(p, ctx) {
          const { C } = kit;
          kit.text(ctx, 'Draw', 36, 56, { size: 44, weight: 700 });
          if (!ready) { kit.text(ctx, W() ? 'Loading…' : 'Draw isn’t available.', 750, 450, { size: 30, align: 'center', color: C.muted }); return; }
          const w = W();
          kit.text(ctx, kit.fitText(ctx, w.doc.name || 'Untitled', 500), 180, 56, { size: 26, color: C.muted });
          kit.button(p, ctx, 760, 26, 150, 60, 'Undo', 'undo', () => w.undo(), { size: 26, disabled: w.history.pos <= 1 });
          kit.button(p, ctx, 920, 26, 150, 60, 'Redo', 'redo', () => w.redo(), { size: 26, disabled: w.history.pos >= w.history.list.length });
          kit.button(p, ctx, 1080, 26, 150, 60, 'New', 'new', () => { w.finishTool(); w.newDoc(1280, 720, '#ffffff'); }, { size: 26 });
          kit.button(p, ctx, 1240, 26, 236, 60, 'Save picture', 'save', () => w.exportImage('image/png'), { size: 26, primary: true });

          // Tools, size and colors on the left.
          TOOLS.forEach(([id, label], i) => kit.button(p, ctx, 24, 100 + i * 70, 200, 60, label, 'tool-' + id, () => w.setTool(id), { primary: w.tool?.id === id, size: 26 }));
          const sy = 390;
          kit.text(ctx, `Size ${w.opts.size}`, 124, sy, { size: 24, align: 'center', color: C.muted });
          kit.button(p, ctx, 24, sy + 20, 96, 56, '−', 'size-', () => w.setOpt('size', Math.max(1, Math.round(w.opts.size / 1.3))), { size: 34 });
          kit.button(p, ctx, 128, sy + 20, 96, 56, '+', 'size+', () => w.setOpt('size', Math.min(400, Math.round(w.opts.size * 1.3) + 1)), { size: 34 });
          COLORS.forEach((c, i) => {
            const x = 24 + (i % 3) * 70, y = 500 + Math.floor(i / 3) * 70;
            const on = same(w.colors.primary, hex(c));
            const hov = p.hit(x, y, 60, 60, 'c' + i, () => w.setColor('primary', hex(c)));
            ctx.fillStyle = c;
            kit.rr(ctx, x, y, 60, 60, 14); ctx.fill();
            ctx.strokeStyle = on ? C.accent : hov ? '#fff' : C.line;
            ctx.lineWidth = on ? 6 : 3;
            ctx.stroke();
          });

          // The picture
          place();
          ctx.fillStyle = '#0b0e14';
          ctx.fillRect(area.x, area.y, area.w, area.h);
          // Checkerboard under see-through parts.
          ctx.save();
          ctx.beginPath(); ctx.rect(fit.x, fit.y, fit.w, fit.h); ctx.clip();
          ctx.fillStyle = '#ccc'; ctx.fillRect(fit.x, fit.y, fit.w, fit.h);
          ctx.fillStyle = '#fff';
          for (let yy = 0; yy < fit.h; yy += 16) for (let xx = (yy / 16) % 2 ? 16 : 0; xx < fit.w; xx += 32) ctx.fillRect(fit.x + xx, fit.y + yy, 16, 16);
          ctx.translate(fit.x, fit.y);
          ctx.scale(fit.s, fit.s);
          w.composite(ctx, true);
          ctx.restore();
          kit.text(ctx, `${w.doc.w} × ${w.doc.h}.  Pull the trigger harder for a thicker line.  The Draw tab has the same picture, with all its tools.`, area.x, 830, { size: 22, color: C.muted });
        },
        pointer(kind, x, y, hand) {
          if (!ready) return false;
          const w = W();
          if (kind === 'down') {
            if (!fit || x < fit.x || y < fit.y || x > fit.x + fit.w || y > fit.y + fit.h) return false;
            painting = true;
            w.pointer = pt(x, y, hand);
            w.tool?.down?.(pt(x, y, hand));
          } else if (painting) {
            w.pointer = pt(x, y, hand);
            if (kind === 'move') w.tool?.move?.(pt(x, y, hand));
            else { w.tool?.up?.(pt(x, y, hand)); painting = false; }
          } else return false;
          dirty = true;
          return true;
        },
        tick(now) {
          // Redraw at most 30 times a second while painting.
          if (dirty && now - lastFrame > 33) { dirty = false; lastFrame = now; self.redraw(); }
        },
      };
    },
  });
})();
