// Profile tab: name, role, level, time on WineDog, and play stats saved on the account.
(() => {
  const $ = (id) => document.getElementById(id);

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else e[k] = v;
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function dur(sec) {
    sec = Math.round(sec || 0);
    if (sec < 60) return sec + 's';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  }

  function day(sec) {
    return sec ? new Date(sec * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  }

  function initials(name) {
    const w = String(name || '?').split(/[\s._-]+/).filter(Boolean);
    return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase();
  }

  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const ROLE_CLASS = { Admin: 'admin', Special: 'special' };

  function renderProfile(p) {
    const next = p.nextInMinutes >= 60 ? `${Math.floor(p.nextInMinutes / 60)}h ${p.nextInMinutes % 60}m` : `${p.nextInMinutes}m`;
    const P = window.WDPeople;
    const pic = el('button', { type: 'button', class: 'pfp-btn', title: 'Change profile picture' }, P.avatar(p, 80), el('span', { class: 'pfp-edit', textContent: '✎' }));
    pic.addEventListener('click', P.pickAvatar);
    const editBtn = p.avatar ? el('button', { type: 'button', class: 'linkbtn', textContent: 'Edit picture' }) : null;
    editBtn?.addEventListener('click', () => P.editAvatar(p.avatar));
    const removeBtn = p.avatar ? el('button', { type: 'button', class: 'linkbtn', textContent: 'Remove picture' }) : null;
    removeBtn?.addEventListener('click', P.removeAvatar);
    $('profile-card').replaceChildren(
      el('div', { class: 'pfp-col' }, pic, editBtn, removeBtn),
      el('div', { class: 'profile-main' },
        nameEditor(p, P),
        el('div', { class: 'profile-level' },
          el('span', { class: 'lvl', textContent: 'Level ' + p.level }),
          el('span', { class: 'muted', textContent: `${next} on WineDog to level ${p.level + 1}` })),
        el('div', { class: 'stat-bar lvl-bar' }, el('i', { style: `width:${Math.max(2, p.progress * 100)}%` })),
        el('div', { class: 'muted small-text', textContent: p.memberSince ? 'Member since ' + day(p.memberSince) : '' }),
        el('a', { class: 'profile-points', href: '#shop', title: 'Spend points in the Shop' },
          el('i', { class: 'shop-coin' }), el('b', { textContent: Number(p.points || 0).toLocaleString() }), el('span', { textContent: 'points · Shop' })),
        doingEditor(p),
        statusPicker(p.status),
      ),
    );
    window.WDLook?.card($('profile-card'), p); // profile background and effect from the shop
    renderStyle(p);
  }

  // ---------------------------------------------------------------- customize (free)
  // Name color, profile card color, and for Admins: wear or take off the 👑 crown.
  // Saved on the account (POST /api/profile/style), so everyone sees it.
  const NAME_COLORS = ['#ff5c8a', '#ff8a3d', '#ffd23f', '#7ee081', '#2ec4b6', '#4cc9f0', '#4895ef', '#9b5de5', '#f15bb5', '#ffffff', '#b8b8c4', '#c9a227'];
  const CARD_COLORS = ['#7a1f3d', '#b3261e', '#c2571a', '#a07b00', '#2e7d32', '#00796b', '#0277bd', '#283593', '#6a1b9a', '#ad1457', '#37474f', '#3e2723'];

  function renderStyle(p) {
    const body = $('profile-style-body');
    if (!body) return;
    const look = p.look || {};
    const P = window.WDPeople;
    const save = async (patch, msg) => {
      try {
        const r = await window.WDApi('/api/profile/style', { method: 'POST', body: JSON.stringify(patch) });
        p.look = r.look || {};
        P.toast(msg);
        renderProfile(p);
      } catch (e) { P.toast(e.message); }
    };

    // Live preview: your picture and name as others see them.
    const preview = el('div', { class: 'ps-preview' });
    const drawPreview = (over = {}) => {
      const u = { ...p, look: { ...look, ...over } };
      preview.replaceChildren(P.avatar(u, 44), el('div', { class: 'ps-pv-text' }, P.nameLine(u), el('div', { class: 'muted small-text', textContent: 'How others see you' })));
      window.WDLook?.card(preview, u);
    };
    drawPreview();

    const colorRow = (label, key, colors, savedMsg, note) => {
      const current = look[key] || '';
      const swatch = (c) => {
        const b = el('button', { type: 'button', class: 'ps-sw' + (c === current ? ' on' : '') + (c ? '' : ' none'), title: c || 'None' });
        if (c) b.style.background = c; else b.textContent = '∅';
        b.addEventListener('click', () => save({ [key]: c }, c ? savedMsg : 'Color removed'));
        return b;
      };
      const pick = el('input', { type: 'color', class: 'ps-pick', title: 'Pick any color', value: current || colors[0] });
      pick.addEventListener('input', () => drawPreview({ [key]: pick.value }));
      pick.addEventListener('change', () => save({ [key]: pick.value }, savedMsg));
      const custom = current && !colors.includes(current);
      return el('div', { class: 'ps-row' },
        el('span', { class: 'stat-label', textContent: label }),
        el('div', { class: 'ps-swatches' }, swatch(''), ...colors.map(swatch),
          el('label', { class: 'ps-sw ps-custom' + (custom ? ' on' : ''), title: 'Pick any color' }, pick, el('span', { textContent: '🎨' }))),
        note ? el('div', { class: 'muted small-text', textContent: note }) : null);
    };

    const rows = [
      preview,
      colorRow('Name color', 'nameColor', NAME_COLORS, 'Name color saved',
        p.look?.color ? 'You\'re wearing a Shop name color, so it shows instead. Take it off in the Shop to use this one.' : null),
      colorRow('Profile card color', 'cardColor', CARD_COLORS, 'Card color saved',
        p.look?.bg ? 'You\'re wearing a Shop background, so it shows instead.' : null),
    ];

    if (p.role === 'Admin') {
      const box = el('input', { type: 'checkbox', checked: !look.hideCrown });
      box.addEventListener('change', () => save({ hideCrown: !box.checked }, box.checked ? 'Crown is back on 👑' : 'Crown taken off'));
      rows.push(el('label', { class: 'ps-row ps-crown check' }, box,
        el('span', {}, el('b', { textContent: 'Wear my 👑 Admin crown' }),
          el('div', { class: 'muted small-text', textContent: 'Turn off to hide the crown and gold ring on your picture and name. You still have the Admin role.' }))));
    }
    body.replaceChildren(...rows);
  }

  const STATUS_INFO = {
    online: 'Friends and others can see you online and what you\'re playing.',
    away: 'You show as away. People can still message and call you.',
    busy: 'Do not disturb: no pop-ups and no ringing calls. Friends see you\'re busy.',
    hidden: 'You show as online, but nobody can see what game you\'re playing.',
    offline: 'You look offline to everyone.',
  };
  function statusPicker(current) {
    const note = el('div', { class: 'muted small-text', textContent: STATUS_INFO[current] });
    const seg = el('div', { class: 'seg status-seg' });
    for (const [v, label] of [['online', 'Online'], ['away', 'Away'], ['busy', 'Do not disturb'], ['hidden', 'Hidden'], ['offline', 'Offline']]) {
      const b = el('button', { type: 'button', className: v === current ? 'on' : '' }, el('i', { class: 'st-dot st-' + v }), label);
      b.addEventListener('click', async () => {
        try {
          await window.WDApi('/api/profile/status', { method: 'POST', body: JSON.stringify({ status: v }) });
          seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          note.textContent = STATUS_INFO[v];
          window.WDMyStatus = v;
        } catch (e) { window.WDPeople.toast(e.message); }
      });
      seg.append(b);
    }
    return el('div', { class: 'status-pick' }, el('span', { class: 'stat-label', textContent: 'Status' }), seg, note);
  }

  // Status line ("what I'm doing"): a short text with an emoji, shown under your name to everyone.
  const DOING_IDEAS = ['🎮 Gaming', '🎨 Drawing', '📺 Watching videos', '📚 Homework', '🍕 Eating', '💤 AFK', '🎧 Listening to music', '💬 Chatting'];
  const CLEAR_AFTER = [[0, "Don't clear"], [1, '1 hour'], [4, '4 hours'], [24, 'Today (24 hours)'], [168, 'This week']];
  function doingEditor(p) {
    const wrap = el('div', { class: 'doing' });
    const left = (until) => {
      if (!until) return '';
      const s = until - Date.now() / 1000;
      if (s <= 0) return '';
      return s < 3600 ? ` · clears in ${Math.ceil(s / 60)} min` : ` · clears in ${Math.round(s / 3600)} hr`;
    };
    const view = () => {
      const b = el('button', { type: 'button', className: 'doing-view' + (p.doing ? '' : ' empty'), title: 'Set your status',
        textContent: p.doing ? p.doing : '＋ Set a status' });
      b.addEventListener('click', edit);
      wrap.replaceChildren(b, p.doing && p.doingUntil ? el('span', { class: 'muted small-text', textContent: left(p.doingUntil).replace(' · ', '') }) : '');
    };
    const save = async (text, hours, err) => {
      try {
        const r = await window.WDApi('/api/profile/doing', { method: 'POST', body: JSON.stringify({ doing: text, hours }) });
        p.doing = r.doing;
        p.doingUntil = r.doingUntil;
        window.WDPeople.toast(r.doing ? 'Status set' : 'Status cleared');
        view();
      } catch (e) { if (err) err.textContent = e.message; else window.WDPeople.toast(e.message); }
    };
    const edit = () => {
      const input = el('input', { value: p.doing || '', maxLength: 60, placeholder: "What's happening? (emoji welcome)", spellcheck: true, className: 'name-input doing-input' });
      const when = el('select', { className: 'doing-when', title: 'Clear after' }, ...CLEAR_AFTER.map(([h, label]) => el('option', { value: h, textContent: label })));
      const err = el('div', { className: 'error small-text' });
      const ok = el('button', { type: 'button', className: 'small primary', textContent: 'Save' });
      const cancel = el('button', { type: 'button', className: 'small', textContent: 'Cancel' });
      const clear = p.doing ? el('button', { type: 'button', className: 'small', textContent: 'Clear' }) : null;
      ok.addEventListener('click', () => save(input.value, Number(when.value), err));
      cancel.addEventListener('click', view);
      clear?.addEventListener('click', () => save('', 0, err));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); if (e.key === 'Escape') view(); });
      const ideas = el('div', { className: 'doing-ideas' }, ...DOING_IDEAS.map((t) => {
        const c = el('button', { type: 'button', className: 'chip', textContent: t });
        c.addEventListener('click', () => { input.value = t; input.focus(); });
        return c;
      }));
      wrap.replaceChildren(el('div', { className: 'name-form' }, input, when, ok, cancel, clear), ideas, err);
      input.focus();
    };
    view();
    return wrap;
  }

  // Display name: shown as text with a pencil; tap it to change.
  function nameEditor(p, P) {
    const wrap = el('div', { class: 'profile-name' });
    const view = () => {
      const pen = el('button', { type: 'button', class: 'name-edit-btn', title: 'Change display name', textContent: '✎' });
      pen.addEventListener('click', edit);
      const nm = el('span', { textContent: p.name });
      window.WDLook?.styleName(nm, p); // color, font and glow from the shop
      wrap.replaceChildren(nm, window.WDLook?.badge(p) || '', pen, P.roleTag(p.role, p),
        p.username && p.username !== p.name ? el('div', { class: 'pc-user muted', textContent: '@' + p.username }) : '');
    };
    const edit = () => {
      const input = el('input', { value: p.displayName || p.name, maxLength: 24, placeholder: 'Display name', spellcheck: false, class: 'name-input' });
      const save = el('button', { type: 'button', class: 'small primary', textContent: 'Save' });
      const cancel = el('button', { type: 'button', class: 'small', textContent: 'Cancel' });
      const err = el('div', { class: 'error small-text' });
      const go = async () => {
        save.disabled = true;
        try {
          const r = await window.WDApi('/api/profile/name', { method: 'POST', body: JSON.stringify({ name: input.value }) });
          p.displayName = r.name;
          P.toast(r.name ? 'Display name saved' : 'Display name removed');
          show();
        } catch (e) { err.textContent = e.message; save.disabled = false; }
      };
      save.addEventListener('click', go);
      cancel.addEventListener('click', view);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); if (e.key === 'Escape') view(); });
      wrap.replaceChildren(el('div', { class: 'name-form' }, input, save, cancel), err,
        el('div', { class: 'muted small-text', textContent: 'This is the name other people see. 2 to 24 characters.' }));
      input.focus();
      input.select();
    };
    view();
    return wrap;
  }

  function render(s) {
    const t = s.totals;
    const top = s.games[0];
    window.WDMyStatus = s.profile.status;
    renderProfile(s.profile);
    const tile = (label, value, sub) => el('div', { class: 'stat-tile' },
      el('div', { class: 'stat-label', textContent: label }),
      el('div', { class: 'stat-value', textContent: value }),
      sub ? el('div', { class: 'stat-sub muted', textContent: sub }) : null);
    $('stat-tiles').replaceChildren(
      tile('Time on WineDog', dur(s.profile.siteSeconds), 'in total'),
      tile('Games played', String(t.games), `${t.plays} session${t.plays === 1 ? '' : 's'}`),
      tile('Time in games', dur(t.seconds)),
      tile('Most played', top ? top.name : '—', top ? dur(top.seconds) : null),
    );

    if (!s.games.length) {
      $('stat-games').replaceChildren(el('p', { class: 'muted small', textContent: 'Play a game and your time will show up here.' }));
      return;
    }
    const max = s.games[0].seconds || 1;
    $('stat-games').replaceChildren(...s.games.slice(0, 25).map((g, i) => {
      const a = el('a', { class: 'stat-row', href: '#play/' + enc(g.path) },
        el('span', { class: 'stat-rank muted', textContent: String(i + 1) }),
        el('span', { class: 'stat-name' },
          el('span', { textContent: g.name }),
          el('span', { class: 'stat-bar' }, el('i', { style: `width:${Math.max(2, (g.seconds / max) * 100)}%` }))),
        el('span', { class: 'stat-num', textContent: dur(g.seconds) }),
        el('span', { class: 'stat-num muted', textContent: `${g.plays}×` }),
      );
      a.title = `Last played ${day(g.last_played_at)}`;
      return a;
    }));
    $('stat-status').textContent = `${s.requests} game request${s.requests === 1 ? '' : 's'} made · ${s.votes} vote${s.votes === 1 ? '' : 's'} given`;
  }

  async function show() {
    if (!$('profile-card').children.length) $('stat-status').textContent = 'Loading…';
    try {
      render(await window.WDApi('/api/stats'));
    } catch (e) {
      $('stat-status').textContent = e.message || 'Could not load your profile.';
    }
  }

  $('profile-logout').addEventListener('click', () => $('logout').click());

  window.WDStats = { show };
})();
