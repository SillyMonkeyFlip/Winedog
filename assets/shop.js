// Points shop (Shop tab), earning points while on the site, and showing what people wear.
//
//   window.WDLook   used by people.js, chat.js, calls.js and stats.js to draw names, frames and
//                   profile backgrounds the same way everywhere. A person object carries `look`
//                   (from the Worker's publicCard / profileOf): { color, font, glow, badge,
//                   badgeEmoji, frame, bg, fx, crown } plus the free Profile-tab style { nameColor,
//                   cardColor, hideCrown }. Each item id has a class lk-<id> in assets/shop.css.
//   window.WDShop   start() / stop() from home.js when someone signs in or out.
//
// Prices and the rules for earning live in worker/src/shop.js; the page only asks.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = (...a) => window.WDApi(...a);

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v; // only ever our own fixed strings
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e[k] = v;
    }
    for (const c of children) if (c != null && c !== false) e.append(c);
    return e;
  }
  const fmt = (n) => Number(n || 0).toLocaleString();
  const toast = (m) => window.WDPeople?.toast(m);

  // ---------------------------------------------------------------- WDLook: drawing what people wear

  const ID_OK = /^[a-z]{1,3}-[a-z0-9-]{1,20}$/;
  const ok = (id) => typeof id === 'string' && ID_OK.test(id);
  const HEX = /^#[0-9a-f]{6}$/i;

  // Name text: color, font and glow go on the element that holds the name.
  function styleName(node, u) {
    if (!node) return node;
    const l = u?.look;
    if (!l) return node;
    node.classList.add('lk-name');
    for (const slot of ['color', 'font', 'glow']) if (ok(l[slot])) node.classList.add('lk-' + l[slot]);
    if (ok(l.color) && l.color.startsWith('g-')) node.classList.add('lk-grad');
    // Free name color from the Profile tab. A Shop color, while worn, shows instead.
    else if (!ok(l.color) && HEX.test(l.nameColor || '')) node.style.color = l.nameColor;
    return node;
  }
  function badge(u) {
    const e = u?.look?.badgeEmoji;
    return e ? el('i', { class: 'lk-badge', textContent: String(e).slice(0, 4), title: 'Badge' }) : null;
  }
  // <span class="nm">Name</span> plus the badge, for places that just print a name.
  function name(u, cls = 'nm') {
    const frag = document.createDocumentFragment();
    frag.append(styleName(el('span', { class: cls, textContent: u?.name ?? '' }), u));
    const b = badge(u);
    if (b) frag.append(b);
    return frag;
  }
  // Ring around a profile picture (.pfp box from people.js), and a crown on top of it
  // (staff-only items like the Dragon crown).
  function frame(box, u) {
    const f = u?.look?.frame;
    if (ok(f)) {
      box.classList.add('has-frame');
      box.prepend(el('i', { class: 'pfp-frame lk-' + f }));
    }
    const c = u?.look?.crown;
    if (ok(c)) {
      box.classList.add('has-lk-crown');
      box.append(el('i', { class: 'pfp-crown lk-' + c, title: 'Dragon crown' }));
    }
    return box;
  }

  // Background and floating effect behind a profile (any box). Safe to call again on the same box.
  const FX_COLORS = ['#ff4d4d', '#ffb84d', '#fff04d', '#4dff88', '#4dc3ff', '#b84dff', '#ff7ad9'];
  function card(box, u, look = u?.look) {
    if (!box) return box;
    box.querySelectorAll(':scope > .lk-bg, :scope > .lk-fx').forEach((n) => n.remove());
    [...box.classList].filter((c) => c === 'lk-card' || c === 'has-bg' || c === 'has-fx').forEach((c) => box.classList.remove(c));
    const bg = ok(look?.bg) ? look.bg : null;
    const fx = ok(look?.fx) ? look.fx : null;
    // Free card color from the Profile tab. A Shop background, while worn, shows instead.
    const tint = !bg && HEX.test(look?.cardColor || '') ? look.cardColor : null;
    if (!bg && !fx && !tint) return box;
    box.classList.add('lk-card');
    if (bg) { box.classList.add('has-bg'); box.prepend(el('div', { class: 'lk-bg lk-' + bg })); }
    else if (tint) {
      const b = el('div', { class: 'lk-bg lk-tint' });
      b.style.setProperty('--tint', tint);
      box.classList.add('has-bg');
      box.prepend(b);
    }
    if (fx) {
      box.classList.add('has-fx');
      const layer = el('div', { class: 'lk-fx lk-' + fx });
      const n = fx === 'fx-confetti' ? 18 : 12;
      for (let i = 0; i < n; i++) {
        const p = el('i');
        const r = (a, b) => a + Math.random() * (b - a);
        p.style.left = r(2, 94) + '%';
        if (fx === 'fx-sparkles') p.style.top = r(5, 88) + '%';
        p.style.fontSize = r(fx === 'fx-fireflies' ? 14 : 9, fx === 'fx-bubbles' ? 22 : 17) + 'px';
        p.style.setProperty('--d', r(fx === 'fx-sparkles' ? 1.6 : 4, fx === 'fx-sparkles' ? 3.2 : 8).toFixed(2) + 's');
        p.style.setProperty('--w', (-r(0, 8)).toFixed(2) + 's');
        p.style.setProperty('--x', r(-40, 40).toFixed(0) + 'px');
        p.style.setProperty('--r', r(-540, 540).toFixed(0) + 'deg');
        if (fx === 'fx-confetti') p.style.setProperty('--c', FX_COLORS[i % FX_COLORS.length]);
        layer.append(p);
      }
      box.prepend(layer);
    }
    return box;
  }

  window.WDLook = { styleName, badge, name, frame, card };

  // ---------------------------------------------------------------- earning points
  // Once a minute, if the page is open, visible and being used, tell the Worker. The Worker
  // decides how many points that's worth (and ignores extra tabs or devices).

  const BEAT_MS = 60000;
  const IDLE_MS = 3 * 60000;       // no mouse/keys/touch for this long = away...
  const FOCUS_GAME_MS = 30 * 60000; // ...unless a game or video frame has focus (up to this long)
  let lastInput = Date.now();
  let beatTimer = null;
  let running = false;
  let wallet = null; // { points, earnedToday, dailyCap, streak }

  const touch = () => { lastInput = Date.now(); };
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll']) {
    addEventListener(ev, touch, { passive: true, capture: true });
  }
  // Games and other pages from our own site run in frames; listen inside them too where allowed.
  const hooked = new WeakSet();
  function hookFrames() {
    for (const f of document.querySelectorAll('iframe')) {
      try {
        const w = f.contentWindow;
        if (!w || hooked.has(w) || !w.document) continue;
        hooked.add(w);
        for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) w.addEventListener(ev, touch, { passive: true, capture: true });
      } catch { /* another site's frame: can't listen, see isActive() */ }
    }
  }

  function mediaPlaying() {
    for (const m of document.querySelectorAll('video, audio')) if (!m.paused && !m.muted && m.readyState > 2) return true;
    return false;
  }
  function isActive() {
    if (document.visibilityState !== 'visible') return false;
    const idle = Date.now() - lastInput;
    if (idle < IDLE_MS) return true;
    if (window.WDCalls?.inCall?.()) return true;
    if (mediaPlaying()) return idle < FOCUS_GAME_MS * 4;
    // Playing a game from another site: its frame has focus, so we can't see the keys.
    return document.hasFocus() && document.activeElement?.tagName === 'IFRAME' && idle < FOCUS_GAME_MS;
  }

  let pop = null;
  function showPop(text) {
    pop?.remove();
    pop = el('div', { class: 'shop-pop' }, el('i', { class: 'shop-coin' }), el('span', { textContent: text }));
    document.body.append(pop);
    const p = pop;
    setTimeout(() => p.remove(), 5000);
  }

  async function beat() {
    hookFrames();
    if (!running || !isActive()) return;
    try {
      const r = await api('/api/shop/beat', { method: 'POST', body: JSON.stringify({ active: true }) });
      wallet = r;
      if (r.bonus) showPop(`Daily bonus +${r.bonus} points` + (r.streak > 1 ? ` (${r.streak} days in a row!)` : ''));
      updateWalletUi();
    } catch { /* offline or signed out: try again next minute */ }
  }

  function start() {
    if (running) return;
    running = true;
    lastInput = Date.now();
    clearInterval(beatTimer);
    beatTimer = setInterval(beat, BEAT_MS);
    setTimeout(beat, 4000); // the daily bonus shows soon after opening the site
  }
  function stop() {
    running = false;
    clearInterval(beatTimer);
    beatTimer = null;
    wallet = null;
    data = null;
  }

  // ---------------------------------------------------------------- the Shop tab

  const CATS = [
    ['color', 'Name colors'], ['font', 'Fonts'], ['glow', 'Glows'], ['badge', 'Badges'],
    ['frame', 'Frames'], ['bg', 'Backgrounds'], ['fx', 'Effects'], ['crown', 'Crowns'],
  ];
  let data = null;        // GET /api/shop
  let me = null;          // my own card, for the preview
  let cat = 'color';
  let sel = null;         // item id picked in the grid (tried on in the preview)
  let busy = false;

  const view = el('main', { class: 'view', id: 'view-shop', hidden: true });
  view.dataset.extra = '';
  view.dataset.tab = 'shop';
  const wrap = el('div', { class: 'shop-wrap' });
  view.append(wrap);
  (document.getElementById('view-settings') || document.querySelector('.view:last-of-type'))?.after(view);

  const railTab = el('a', {
    class: 'tab', href: '#shop',
    html: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/></svg><span>Shop</span>',
  });
  railTab.dataset.tab = 'shop';
  const before = document.querySelector('.rail .tab[data-tab="profile"]') || document.querySelector('.rail .tab[data-tab="settings"]');
  if (before) before.before(railTab);
  else document.querySelector('.rail')?.append(railTab);
  if (location.hash === '#shop') railTab.classList.add('active');

  window.WDExtraViews = Object.assign(window.WDExtraViews || {}, { shop: { id: 'view-shop', show: showShop } });

  const byId = () => new Map((data?.items || []).map((i) => [i.id, i]));
  const owns = (id) => data?.owned.includes(id);
  const wearing = (id) => Object.values(data?.equipped || {}).includes(id);

  async function showShop() {
    if (!data) wrap.replaceChildren(el('p', { class: 'muted', textContent: 'Opening the shop…' }));
    try {
      const [shop, stats] = await Promise.all([api('/api/shop'), api('/api/stats').catch(() => null)]);
      data = shop;
      wallet = shop;
      if (stats?.profile) me = stats.profile;
      if (!data.items.some((i) => i.id === sel)) sel = null;
      render();
    } catch (e) {
      wrap.replaceChildren(el('p', { class: 'error', textContent: e.message }));
    }
  }

  function updateWalletUi() {
    if (!wallet) return;
    const b = $('shop-points');
    if (b) b.textContent = fmt(wallet.points);
    const t = $('shop-today');
    if (t) {
      t.querySelector('span').textContent = `${fmt(wallet.earnedToday)} / ${fmt(wallet.dailyCap)} earned today`;
      t.querySelector('.stat-bar i').style.width = Math.max(2, Math.min(100, (wallet.earnedToday / wallet.dailyCap) * 100)) + '%';
    }
    if (data) data.points = wallet.points;
    const pts = document.querySelector('.profile-points b');
    if (pts) pts.textContent = fmt(wallet.points);
  }

  // Me, wearing what I have on, plus whatever is picked in the grid.
  function previewLook() {
    const look = { ...(data.equipped || {}) };
    const item = sel && byId().get(sel);
    if (item) {
      look[item.slot] = item.id;
      if (item.slot === 'badge') look.badgeEmoji = item.emoji;
    }
    return look;
  }

  function avatarOf(u, size) {
    return window.WDPeople ? window.WDPeople.avatar(u, size) : el('span');
  }

  function renderPreview() {
    const look = previewLook();
    const u = { ...(me || { name: 'You', role: '' }), look };
    const cardBox = el('div', { class: 'shop-pv-card' },
      avatarOf(u, 88),
      el('div', { class: 'shop-pv-name' }, name(u)),
      el('div', { class: 'muted small-text', textContent: me ? 'Level ' + me.level : '' }));
    card(cardBox, u);
    const chat = el('div', { class: 'shop-pv-chat' }, avatarOf(u, 26), name(u), el('span', { class: 'muted', textContent: 'in chat' }));

    const item = sel && byId().get(sel);
    const info = el('div', { class: 'shop-pv-info' });
    if (item) {
      const have = owns(item.id);
      const on = wearing(item.id);
      const short = item.price - (data.points || 0);
      const buttons = [];
      if (!have && item.staffOnly) {
        // Can't be bought: only staff can give it out.
      } else if (!have) {
        buttons.push(el('button', {
          type: 'button', class: 'small primary', disabled: short > 0 || busy,
          onclick: () => buy(item),
        }, el('i', { class: 'shop-coin' }), ` Buy for ${fmt(item.price)}`));
      } else if (on) {
        buttons.push(el('button', { type: 'button', class: 'small', disabled: busy, textContent: 'Take off', onclick: () => equip(item.slot, null) }));
      } else {
        buttons.push(el('button', { type: 'button', class: 'small primary', disabled: busy, textContent: 'Wear it', onclick: () => equip(item.slot, item.id) }));
      }
      buttons.push(el('button', { type: 'button', class: 'small', textContent: 'Cancel', onclick: () => { sel = null; render(); } }));
      info.append(
        el('h3', { textContent: item.name }),
        el('p', { class: 'muted', textContent: data.slots[item.slot] + (item.animated ? ' · animated' : '') + (have ? (on ? ' · wearing it' : ' · you own this') : '') }),
        item.staffOnly ? el('p', { class: 'muted', textContent: have ? 'A gift from WineDog staff. Wear it or take it off whenever you like.' : 'Only WineDog staff can give this out. It can\'t be bought.' }) : '',
        !have && !item.staffOnly && short > 0 ? el('p', { class: 'muted', textContent: `You need ${fmt(short)} more points. That's about ${timeFor(short)} on WineDog.` }) : '',
        el('div', { class: 'row' }, ...buttons),
      );
    } else {
      const worn = Object.entries(data.equipped || {}).filter(([k]) => data.slots[k]);
      info.append(
        el('h3', { textContent: 'Preview' }),
        el('p', { class: 'muted', textContent: worn.length ? 'This is how other people see you. Pick something to try it on.' : 'Pick anything to try it on before you buy it.' }),
      );
      if (worn.length) {
        const m = byId();
        info.append(el('div', { class: 'row' }, ...worn.map(([slot, id]) => el('button', {
          type: 'button', class: 'small', title: 'Take off',
          textContent: `${m.get(id)?.name || id} ✕`, onclick: () => equip(slot, null),
        }))));
      }
    }
    return el('div', { class: 'panel' }, cardBox, chat, info);
  }

  function timeFor(points) {
    const mins = Math.ceil(points / (data.perMinute || 1));
    if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
    const h = Math.floor(mins / 60), m = mins % 60;
    return `${h}h${m ? ' ' + m + 'm' : ''}`;
  }

  // The little picture on each item tile.
  function sample(item) {
    const u = { ...(me || { name: 'You', role: '' }) };
    const s = el('div', { class: 'shop-sample' });
    if (['color', 'font', 'glow'].includes(item.slot)) {
      const look = { [item.slot]: item.id };
      s.append(styleName(el('span', { textContent: (me?.name || 'WineDog').slice(0, 12) }), { look }));
    } else if (item.slot === 'badge') {
      s.append(el('i', { class: 'lk-badge', textContent: item.emoji }));
    } else if (item.slot === 'frame' || item.slot === 'crown') {
      s.append(avatarOf({ ...u, role: '', look: { [item.slot]: item.id } }, 52));
    } else {
      card(s, u, { [item.slot]: item.id });
      if (item.slot === 'bg') s.append(avatarOf({ ...u, role: '' }, 36));
    }
    if (item.animated) s.append(el('span', { class: 'shop-anim', textContent: 'animated' }));
    return s;
  }

  function tile(item) {
    const have = owns(item.id);
    const on = wearing(item.id);
    const foot = on ? el('span', { class: 'shop-wear', textContent: 'WEARING' })
      : have ? el('span', { class: 'shop-own', textContent: 'Owned' })
      : item.staffOnly ? el('span', { class: 'shop-staff', textContent: 'Staff only' })
      : el('span', { class: 'shop-price' + (item.price > (data.points || 0) ? ' cant' : '') }, el('i', { class: 'shop-coin' }), fmt(item.price));
    return el('button', {
      type: 'button', class: 'shop-item' + (sel === item.id ? ' sel' : ''),
      onclick: () => { sel = sel === item.id ? null : item.id; render(); },
    }, sample(item), el('div', { class: 'shop-item-foot' }, el('span', { class: 'shop-item-name', textContent: item.name }), foot));
  }

  function render() {
    if (!data) return;
    const counts = Object.fromEntries(CATS.map(([k]) => [k, data.items.filter((i) => i.slot === k).length]));
    const items = data.items.filter((i) => i.slot === cat).sort((a, b) => a.price - b.price);
    const today = el('div', { class: 'shop-today', id: 'shop-today' },
      el('span', { class: 'muted small-text' }), el('div', { class: 'stat-bar' }, el('i')));
    wrap.replaceChildren(
      el('div', { class: 'shop-head' },
        el('div', {},
          el('h1', { textContent: 'Shop' }),
          el('p', { class: 'muted', textContent: `Earn ${data.perMinute || 1} point a minute while you're on WineDog, plus a daily bonus that grows each day in a row.` + (data.streak > 1 ? ` You're on a ${data.streak}-day streak 🔥` : '') })),
        el('div', { class: 'shop-balance' },
          el('i', { class: 'shop-coin' }), el('b', { id: 'shop-points', textContent: fmt(data.points) }), el('span', { class: 'muted', textContent: 'points' }),
          today)),
      el('div', { class: 'shop-body' },
        el('aside', { class: 'shop-preview' }, renderPreview()),
        el('div', {},
          el('div', { class: 'seg shop-cats' }, ...CATS.map(([k, label]) => el('button', {
            type: 'button', class: k === cat ? 'on' : '', onclick: () => { cat = k; render(); },
          }, label, el('span', { class: 'n', textContent: String(counts[k]) })))),
          items.length ? el('div', { class: 'shop-grid' }, ...items.map(tile)) : el('p', { class: 'muted shop-empty', textContent: 'Nothing here yet.' }),
          el('div', { class: 'muted shop-how' },
            el('b', { textContent: 'How points work' }),
            el('ul', {},
              el('li', { textContent: `You get ${data.perMinute || 1} point for every minute you're using WineDog (playing, chatting, drawing, watching).` }),
              el('li', { textContent: `Up to ${fmt(data.dailyCap)} points a day from time. The daily bonus is extra.` }),
              el('li', { textContent: 'Leaving a tab open in the background, or being away from the keyboard, doesn\'t count.' }),
              el('li', { textContent: 'What you wear shows on your name and picture everywhere: chats, friends, Playing now, calls and your profile card.' }))))),
    );
    updateWalletUi();
  }

  async function buy(item) {
    if (busy) return;
    busy = true;
    try {
      const r = await api('/api/shop/buy', { method: 'POST', body: JSON.stringify({ item: item.id }) });
      data.points = r.points;
      if (wallet) wallet.points = r.points;
      data.owned.push(item.id);
      toast(`You got ${item.name}!`);
      busy = false;
      await equip(item.slot, item.id, true);
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
      render();
    }
  }

  async function equip(slot, id, quiet = false) {
    if (busy) return;
    busy = true;
    try {
      const r = await api('/api/shop/equip', { method: 'POST', body: JSON.stringify({ slot, item: id }) });
      data.equipped = r.equipped || {};
      if (me) me.look = data.equipped;
      if (!quiet) toast(id ? 'Wearing it now' : 'Taken off');
      if (!id && sel && byId().get(sel)?.slot === slot) sel = null;
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
      render();
    }
  }

  window.WDShop = { start, stop, show: showShop, wallet: () => wallet };
})();
