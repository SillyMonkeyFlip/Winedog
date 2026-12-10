(() => {
  const API = window.WINEDOG_API;
  const KEY = 'winedog_admin';
  const $ = (id) => document.getElementById(id);
  let accounts = [];
  let emailConfigured = false;
  let editing = null;
  let sessionsFor = null;

  // ---------- api ----------
  function token() {
    try {
      const t = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (t && t.exp > Date.now()) return t.token;
    } catch {}
    localStorage.removeItem(KEY);
    return null;
  }

  async function api(path, opts = {}) {
    const t = token();
    const res = await fetch(API + path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/api/admin/login') {
      localStorage.removeItem(KEY);
      reauth();
    }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
    return data;
  }

  // ---------- helpers ----------
  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e[k] = v;
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function when(sec) {
    if (!sec) return 'Never';
    const diff = Date.now() / 1000 - sec;
    if (diff < 60) return 'Just now';
    if (diff < 3600) return Math.floor(diff / 60) + ' min ago';
    if (diff < 86400) return Math.floor(diff / 3600) + ' hr ago';
    if (diff < 86400 * 7) return Math.floor(diff / 86400) + ' days ago';
    return new Date(sec * 1000).toLocaleDateString();
  }

  function full(sec) { return sec ? new Date(sec * 1000).toLocaleString() : ''; }

  function device(ua) {
    if (!ua) return 'Unknown device';
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
      : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
      : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return br + ' on ' + os;
  }

  let toastTimer;
  function toast(msg) {
    document.querySelector('.toast')?.remove();
    const t = el('div', { class: 'toast', textContent: msg });
    document.body.append(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 4000);
  }

  function mailto(to, text) {
    location.href = 'mailto:' + encodeURIComponent(to) + '?subject=' + encodeURIComponent('Your WineDog code') + '&body=' + encodeURIComponent(text);
  }

  async function randomInto(input) {
    try { input.value = (await api('/api/admin/random-code')).code; } catch (e) { toast(e.message); }
  }

  // ---------- views ----------
  function showLogin() {
    $('panel').hidden = true;
    $('login').hidden = false;
    $('password').focus();
  }

  async function showPanel() {
    $('login').hidden = true;
    $('panel').hidden = false;
    await load();
  }

  async function load() {
    const data = await api('/api/admin/accounts');
    accounts = data.accounts;
    emailConfigured = data.emailConfigured;
    $('email-banner').hidden = emailConfigured;
    render();
    loadRequests();
    window.WDDevGroups?.load();
  }

  function render() {
    const rows = $('rows');
    rows.replaceChildren();
    $('count').textContent = `Accounts (${accounts.length})`;
    $('empty').hidden = accounts.length > 0;
    for (const a of accounts) {
      const tags = el('div', {},
        el('span', { class: 'tag' + (a.admin ? ' admin' : a.role === 'Special' ? ' special' : ''), textContent: roleOf(a) }),
        a.disabled ? el('span', { class: 'tag off', textContent: 'Disabled', style: 'margin-left:6px' }) : null,
        a.buddy ? el('span', { class: 'tag special', textContent: 'Buddies', style: 'margin-left:6px' }) : null,
        a.special_games ? el('span', { class: 'tag special', textContent: 'Special games', style: 'margin-left:6px' }) : null,
        a.dog_chat ? el('span', { class: 'tag special', textContent: 'Dog chat', style: 'margin-left:6px' }) : null,
      );
      rows.append(el('tr', {},
        el('td', {}, el('button', { class: 'name-link', textContent: displayName(a), onclick: () => openDetails(a) })),
        el('td', {}, tags),
        el('td', { textContent: when(a.last_login_at), title: full(a.last_login_at) }),
      ));
    }
    // keep an open details dialog in sync after a reload
    if (detailsFor && $('details').open) {
      const fresh = accounts.find((x) => x.id === detailsFor.id);
      if (fresh) openDetails(fresh); else $('details').close();
    }
  }

  function roleOf(a) {
    return a.admin ? 'Admin' : a.role;
  }

  function displayName(a) {
    return a.name || ('Account #' + a.id);
  }

  let detailsFor = null;
  function openDetails(a) {
    detailsFor = a;
    $('d-title').textContent = displayName(a);
    const hidden = '\u2022'.repeat(8);
    const codeEl = el('span', { class: 'code', textContent: hidden });
    const showBtn = el('button', { class: 'small', textContent: 'Show', onclick: () => {
      const showing = codeEl.textContent !== hidden;
      codeEl.textContent = showing ? hidden : a.code;
      showBtn.textContent = showing ? 'Show' : 'Hide';
    } });
    const row = (k, v) => [el('div', { class: 'k', textContent: k }), el('div', { class: 'v' }, v)];
    const statsBox = el('div', { class: 'muted', textContent: 'Loading…' });
    const catBox = el('div', { class: 'dev-cats muted', textContent: 'Loading…' });
    const levelNow = el('b', { textContent: '…' });
    const levelInput = el('input', { type: 'number', min: '0', value: '1', class: 'level-input', title: 'Number of levels' });
    const levelBtn = (label, action) => el('button', { type: 'button', class: 'small', textContent: label, onclick: () => changeLevel(a, action, levelInput.value) });
    const msgText = el('textarea', { placeholder: 'Send them a message. It shows in their Alerts and as a pop-up.', maxLength: 1000, rows: 2 });
    const msgImportant = el('input', { type: 'checkbox' });
    const notesBox = el('div', { class: 'dev-notes' });
    const msgBox = el('div', { class: 'dev-msg' },
      msgText,
      el('div', { class: 'row wrap-row' },
        el('label', { class: 'check' }, msgImportant, " Important (they can't dismiss it)"),
        el('button', { class: 'small primary', textContent: 'Send', onclick: () => sendNote(a, msgText, msgImportant) })),
      notesBox);
    const levelBox = el('div', { class: 'level-edit' }, levelNow, levelInput, levelBtn('Add', 'add'), levelBtn('Subtract', 'subtract'), levelBtn('Set', 'set'));
    // Shop points (worker/src/shop.js)
    const pointsInput = el('input', { type: 'number', min: '0', value: '100', class: 'level-input', title: 'Number of points' });
    const pointsBtn = (label, action) => el('button', { type: 'button', class: 'small', textContent: label, onclick: () => changePoints(a, action, pointsInput.value) });
    const pointsBox = el('div', { class: 'level-edit' }, el('b', { textContent: `${Number(a.points || 0).toLocaleString()} points` }),
      pointsInput, pointsBtn('Add', 'add'), pointsBtn('Subtract', 'subtract'), pointsBtn('Set', 'set'));
    $('d-body').replaceChildren(
      ...row('Email', a.email),
      ...row('Display name', a.display_name || '—'),
      ...row('Role', roleOf(a) + (a.disabled ? ' (disabled)' : '')),
      ...row('Code', el('div', { class: 'secret' }, codeEl, showBtn)),
      ...row('Buddies', el('label', { class: 'check', style: 'margin:0' },
        el('input', { type: 'checkbox', checked: !!a.buddy, onchange: (e) => setBuddy(a, e.target.checked) }),
        ' Can use the secret buddy page')),
      ...row('Special games', el('label', { class: 'check', style: 'margin:0' },
        el('input', { type: 'checkbox', checked: !!a.special_games, onchange: (e) => setSpecialGames(a, e.target.checked) }),
        ' Can see and play Special games (Changed and others)')),
      ...row('Dog chat', el('div', {},
        el('label', { class: 'check', style: 'margin:0' },
          el('input', { type: 'checkbox', checked: !!a.dog_chat, onchange: (e) => setDogChat(a, e.target.checked) }),
          ' Can talk to the WineDog chat bot (the round dog button in the corner)'),
        dogUsageLine())),
      ...row('Game categories', catBox),
      ...row('Last login', a.last_login_at ? full(a.last_login_at) : 'Never'),
      ...row('Code last emailed', a.code_sent_at ? full(a.code_sent_at) : 'Never'),
      ...row('Sessions', el('button', { class: 'small', textContent: String(a.session_count), onclick: () => openSessions(a) })),
      ...row('Notes', el('div', { class: 'notes', textContent: a.notes || '—' })),
      ...row('Level', levelBox),
      ...row('Shop points', el('div', {}, pointsBox,
        el('div', { class: 'muted small-text', textContent: `${Number(a.points_today || 0)} earned on ${a.points_day || '—'} (UTC) · ${Number(a.points_total || 0).toLocaleString()} earned in all` }))),
      ...row('Dragon crown', giftsBox(a)),
      ...row('Picture', a.avatar
        ? el('div', { class: 'secret' }, el('img', { src: a.avatar, alt: '', class: 'dev-pfp' }),
          el('button', { class: 'small danger', textContent: 'Remove picture', onclick: () => removePicture(a) }))
        : el('span', { class: 'muted', textContent: 'None' })),
      ...row('Status line', a.doing
        ? el('div', { class: 'secret' }, el('span', { textContent: a.doing + (a.doing_until ? ` (clears ${full(a.doing_until)})` : '') }),
          el('button', { class: 'small danger', textContent: 'Clear', onclick: () => clearDoing(a) }))
        : el('span', { class: 'muted', textContent: 'None' })),
      ...row('Play stats', statsBox),
      ...row('Message', msgBox),
      ...row('Chat', muteControl(a)),
    );
    loadNotes(a, notesBox);
    loadStats(a, statsBox);
    loadCategories(a, catBox);
    $('d-actions').replaceChildren(
      el('button', { class: 'small', textContent: 'Email code', onclick: () => sendEmail(a) }),
      el('button', { class: 'small', textContent: 'Edit', onclick: () => { $('details').close(); openEdit(a); } }),
      el('button', { class: 'small', textContent: a.disabled ? 'Enable' : 'Disable', onclick: () => toggle(a) }),
      el('button', { class: 'small danger', textContent: 'Delete', onclick: () => remove(a) }),
      el('button', { class: 'small', textContent: 'Close', onclick: () => $('details').close() }),
    );
    if (!$('details').open) $('details').showModal();
  }

  // Game categories for one person (worker/src/categories.js). Categories are made in the
  // WineDog Panel app. Here a dev can block one for this person, or let them see one that's blocked by default.
  async function loadCategories(a, box) {
    try {
      const { categories, admin } = await api(`/api/admin/accounts/${a.id}/categories`);
      if (!categories.length) {
        box.textContent = 'No categories yet. Make them in the WineDog Panel app.';
        return;
      }
      box.classList.remove('muted');
      const line = (c) => {
        const state = el('span', { class: 'muted small-text' });
        const show = (blocked) => { state.textContent = blocked ? 'Hidden from them' : 'They can see it'; };
        show(c.blocked);
        const pick = el('select', { class: 'small', onchange: async () => {
          try {
            await api(`/api/admin/accounts/${a.id}/categories/${c.id}`, { method: 'PUT', body: JSON.stringify({ mode: pick.value }) });
            const blocked = pick.value === 'block' || (pick.value === 'default' && c.blockedDefault && !admin);
            show(blocked);
            toast(blocked ? `${c.name} is hidden from them now` : `They can see ${c.name} now`);
          } catch (e) { toast(e.message); }
        } },
          el('option', { value: 'default', textContent: c.blockedDefault && !admin ? 'Default (blocked)' : 'Default (allowed)' }),
          el('option', { value: 'block', textContent: 'Block' }),
          el('option', { value: 'allow', textContent: 'Allow' }));
        pick.value = c.mode;
        return el('div', { class: 'dev-cat' },
          el('span', { class: 'dev-cat-name', textContent: `${c.emoji ? c.emoji + ' ' : ''}${c.name}` }),
          el('span', { class: 'muted small-text', textContent: `${c.games} game${c.games === 1 ? '' : 's'}` }),
          pick, state);
      };
      box.replaceChildren(...categories.map(line));
    } catch (e) { box.textContent = e.message; }
  }

  async function clearDoing(a) {
    if (!confirm(`Clear ${a.display_name || a.name || a.email}'s status line?`)) return;
    try {
      await api(`/api/admin/accounts/${a.id}/doing`, { method: 'DELETE' });
      a.doing = '';
      const acct = accounts.find((x) => x.id === a.id);
      if (acct) acct.doing = '';
      toast('Status cleared');
      $('details').close();
      window.WDDev.openDetails(a.id);
    } catch (e) { toast(e.message); }
  }

  // Mute: they can't send chat messages (friends or groups) or make groups until it runs out.
  const MUTE_CHOICES = [[60, '1 hour'], [1440, '1 day'], [10080, '1 week'], [52560000, 'Until I unmute']];
  function muteText(until) {
    if (!until || until * 1000 <= Date.now()) return null;
    return until * 1000 - Date.now() > 3650 * 86400000 ? 'Muted until you unmute them' : 'Muted until ' + full(until);
  }
  function muteControl(a, after) {
    const box = el('div', { class: 'row wrap-row' });
    const draw = () => {
      const t = muteText(a.chat_muted_until);
      const pick = el('select', {}, ...MUTE_CHOICES.map(([m, label]) => el('option', { value: m, textContent: label })));
      box.replaceChildren(
        t ? el('span', { class: 'tag muted-tag', textContent: t }) : el('span', { class: 'muted', textContent: 'Can chat' }),
        t ? null : pick,
        el('button', { type: 'button', class: 'small' + (t ? '' : ' danger'), textContent: t ? 'Unmute' : 'Mute', onclick: async () => {
          try {
            const r = await api(`/api/admin/accounts/${a.id}/chat-mute`, { method: 'POST', body: JSON.stringify({ minutes: t ? 0 : Number(pick.value) }) });
            a.chat_muted_until = r.until;
            const acct = accounts.find((x) => x.id === a.id);
            if (acct) acct.chat_muted_until = r.until;
            toast(t ? 'Unmuted' : 'Muted from chat');
            draw();
            after?.();
          } catch (e) { toast(e.message); }
        } }));
    };
    draw();
    return box;
  }

  function dur(sec) {
    sec = Math.round(sec || 0);
    if (sec < 60) return sec + 's';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  }

  async function loadStats(a, box) {
    try {
      const s = await api(`/api/admin/accounts/${a.id}/stats`);
      if (detailsFor?.id !== a.id) return;
      const t = s.totals;
      const pr = s.profile;
      const lv = document.querySelector('#d-body .level-edit b');
      if (lv) lv.textContent = 'Level ' + pr.level;
      const head = `${dur(pr.siteSeconds)} on WineDog`;
      if (!t.games) { box.textContent = head + ' · no games played yet'; return; }
      box.className = '';
      box.replaceChildren(
        el('div', { textContent: head }),
        el('div', { textContent: `${dur(t.seconds)} played · ${t.games} game${t.games === 1 ? '' : 's'} · ${t.plays} session${t.plays === 1 ? '' : 's'}` }),
        el('div', { class: 'muted small-text', textContent: 'Most played: ' + s.games.slice(0, 5).map((g) => `${g.name} (${dur(g.seconds)})`).join(', ') }),
      );
    } catch (e) { box.textContent = e.message; }
  }

  async function removePicture(a) {
    if (!confirm(`Remove ${displayName(a)}'s profile picture?`)) return;
    try {
      await api(`/api/admin/accounts/${a.id}/avatar`, { method: 'DELETE' });
      toast('Picture removed');
      await load();
    } catch (e) { toast(e.message); }
  }

  async function sendNote(a, text, important) {
    if (!text.value.trim()) { toast('Type a message first.'); return; }
    try {
      await api(`/api/admin/accounts/${a.id}/notify`, { method: 'POST', body: JSON.stringify({ body: text.value, important: important.checked }) });
      toast(important.checked ? 'Important message sent' : 'Message sent');
      text.value = '';
      important.checked = false;
      loadNotes(a, document.querySelector('#d-body .dev-notes'));
    } catch (e) { toast(e.message); }
  }

  async function loadNotes(a, box) {
    if (!box) return;
    try {
      const { notes } = await api(`/api/admin/accounts/${a.id}/notes`);
      box.replaceChildren(...notes.map((n) => el('div', { class: 'dev-note' + (n.pinned ? ' important' : '') },
        el('div', {},
          el('div', { textContent: n.body }),
          el('div', { class: 'muted small-text', textContent: `${n.pinned ? 'Important · ' : ''}${full(n.created_at)} · ${n.read_at ? 'Seen' : 'Not seen yet'}` })),
        el('button', { class: 'small', textContent: 'Remove', onclick: async () => {
          try { await api(`/api/admin/notes/${n.id}`, { method: 'DELETE' }); loadNotes(a, box); } catch (e) { toast(e.message); }
        } }))));
    } catch (e) { box.textContent = e.message; }
  }

  async function changeLevel(a, action, amount) {
    try {
      const r = await api(`/api/admin/accounts/${a.id}/level`, { method: 'POST', body: JSON.stringify({ action, amount: Number(amount) }) });
      toast(`${displayName(a)} is now level ${r.level}`);
      if (detailsFor?.id === a.id) openDetails(a);
    } catch (e) { toast(e.message); }
  }

  async function changePoints(a, action, amount) {
    try {
      const r = await api(`/api/admin/accounts/${a.id}/points`, { method: 'POST', body: JSON.stringify({ action, amount: Number(amount) }) });
      toast(`${displayName(a)} has ${r.points.toLocaleString()} points now`);
      a.points = r.points;
      if (detailsFor?.id === a.id) openDetails(a);
    } catch (e) { toast(e.message); }
  }

  // Staff-only cosmetics (the Dragon crown): give, take off, put back on, take away.
  // worker/src/shop.js adminGifts.
  function giftsBox(a) {
    const box = el('div', { class: 'muted small-text', textContent: 'Loading…' });
    const draw = (items) => {
      box.className = '';
      box.replaceChildren(...items.map((it) => {
        const act = (label, action, cls = 'small') => el('button', { type: 'button', class: cls, textContent: label, onclick: () => gift(a, it, action, draw) });
        const state = it.wearing ? 'Has it and is wearing it' : it.owned ? 'Has it, not wearing it' : "Doesn't have it";
        const btns = !it.owned ? [act('Give', 'give', 'small primary')]
          : [it.wearing ? act('Take it off (they keep it)', 'off') : act('Put it on', 'on'), act('Take it away', 'take', 'small danger')];
        return el('div', { class: 'level-edit' }, el('b', { textContent: it.name }), el('span', { class: 'muted small-text', textContent: state }), ...btns);
      }));
    };
    api(`/api/admin/accounts/${a.id}/gifts`).then((r) => draw(r.items)).catch((e) => { box.textContent = e.message; });
    return box;
  }

  async function gift(a, it, action, draw) {
    try {
      const r = await api(`/api/admin/accounts/${a.id}/gifts`, { method: 'POST', body: JSON.stringify({ item: it.id, action }) });
      const msg = { give: `Gave ${displayName(a)} the ${it.name}`, take: `Took the ${it.name} away from ${displayName(a)}`,
        off: `Took the ${it.name} off ${displayName(a)} (they still have it)`, on: `${displayName(a)} is wearing the ${it.name}` }[action];
      toast(msg);
      draw(r.items);
    } catch (e) { toast(e.message); }
  }

  // ---------- game requests ----------
  let requests = [];
  let reqFilter = 'open';
  const REQ_STATUS = { open: 'Open', added: 'Added', declined: 'Not adding' };

  async function loadRequests() {
    try {
      requests = (await api('/api/admin/requests')).requests;
      renderRequests();
    } catch (e) {
      $('req-list').replaceChildren(el('p', { class: 'error', textContent: e.message }));
    }
  }

  function renderRequests() {
    document.querySelectorAll('#req-filter button').forEach((b) => b.classList.toggle('on', b.dataset.v === reqFilter));
    const open = requests.filter((r) => r.status === 'open').length;
    $('req-count').textContent = `Game requests (${open} open)`;
    const shown = requests.filter((r) => reqFilter === 'all' || r.status === reqFilter);
    $('req-empty').hidden = shown.length > 0;
    const who = (v) => v.name || v.email || ('Account #' + v.id);
    $('req-list').replaceChildren(...shown.map((r) => el('div', { class: 'req-item' },
      el('div', { class: 'req-vote', title: 'Votes' }, el('span', { class: 'arrow', textContent: '▲' }), el('span', { textContent: String(r.voters.length) })),
      el('div', { class: 'req-body' },
        el('div', { class: 'req-title' },
          el('span', { textContent: r.title }),
          r.status !== 'open' ? el('span', { class: 'tag ' + r.status, textContent: REQ_STATUS[r.status] || r.status }) : null),
        r.details ? el('div', { class: 'req-details', textContent: r.details }) : null,
        el('div', { class: 'req-meta muted', textContent: `Asked by ${r.by_name || r.by_email || 'a deleted account'} · ${when(r.created_at)}` }),
        el('div', { class: 'req-voters' },
          r.voters.length ? 'Voted: ' : 'No votes',
          ...r.voters.flatMap((v, i) => [i ? ', ' : '', el('b', { textContent: who(v), title: `${v.email} · ${full(v.at)}` })])),
        el('div', { class: 'req-admin' },
          ...Object.keys(REQ_STATUS).filter((st) => st !== r.status).map((st) =>
            el('button', { class: 'small', textContent: st === 'open' ? 'Reopen' : 'Mark ' + REQ_STATUS[st].toLowerCase(), onclick: () => setRequest(r, st) })),
          el('button', { class: 'small danger', textContent: 'Delete', onclick: () => deleteRequest(r) })),
      ),
    )));
  }

  async function setRequest(r, status) {
    try {
      await api(`/api/admin/requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast(`"${r.title}" marked ${REQ_STATUS[status].toLowerCase()}`);
      loadRequests();
    } catch (e) { toast(e.message); }
  }

  async function deleteRequest(r) {
    if (!confirm(`Delete the request for "${r.title}" and its ${r.voters.length} vote(s)?`)) return;
    try {
      await api(`/api/admin/requests/${r.id}`, { method: 'DELETE' });
      toast('Request deleted');
      loadRequests();
    } catch (e) { toast(e.message); }
  }

  $('req-filter').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    reqFilter = b.dataset.v;
    renderRequests();
  });

  function hideSecrets() {
    for (const b of document.querySelectorAll('[data-reveal]')) {
      $(b.dataset.reveal).type = 'password';
      b.textContent = 'Show';
    }
  }

  // ---------- actions ----------
  async function sendEmail(a) {
    try {
      const r = await api(`/api/admin/accounts/${a.id}/email`, { method: 'POST' });
      if (r.sent) { toast('Code sent to ' + r.to); load(); }
      else { toast(r.reason); mailto(r.to, r.text); }
    } catch (e) { toast(e.message); }
  }

  // Buddy access: the secret #buddies page and walking buddies. Checked by the Worker.
  async function setBuddy(a, on) {
    try {
      await api(`/api/admin/accounts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ buddy: on }) });
      toast(on ? 'Buddies turned on for this account. They see them next time the page loads.' : 'Buddies turned off for this account');
      load();
    } catch (e) { toast(e.message); }
  }

  // Special games access: Changed and the other protected games. Checked by the Worker.
  async function setSpecialGames(a, on) {
    try {
      await api(`/api/admin/accounts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ specialGames: on }) });
      toast(on ? 'Special games turned on for this account. They see them next time the page loads.' : 'Special games turned off for this account');
      load();
    } catch (e) { toast(e.message); }
  }

  // Dog chat bot access (Ask WineDog tab). Without it, the dog just sleeps. Checked by the Worker.
  async function setDogChat(a, on) {
    try {
      await api(`/api/admin/accounts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ dogChat: on }) });
      toast(on ? 'Dog chat turned on for this account. The dog wakes up for them next time they open the tab.' : 'Dog chat turned off for this account');
      load();
    } catch (e) { toast(e.message); }
  }

  // "Today: 12 messages, 140 of 7,000 free units used" under the Dog chat switch.
  function dogUsageLine() {
    const line = el('div', { class: 'muted small', textContent: 'Checking today\'s use…' });
    api('/api/admin/dog').then((u) => {
      line.textContent = `Whole site today: ${u.messages} message${u.messages === 1 ? '' : 's'}, ${u.neurons.toLocaleString()} of ${u.cap.toLocaleString()} free AI units used `
        + `(stops for the day at the limit, never costs money). Each person gets ${u.perPerson} messages a day.`;
    }).catch(() => { line.textContent = ''; });
    return line;
  }

  async function toggle(a) {
    try {
      await api(`/api/admin/accounts/${a.id}`, { method: 'PATCH', body: JSON.stringify({ disabled: !a.disabled }) });
      toast(a.disabled ? 'Account enabled' : 'Account disabled and signed out everywhere');
      load();
    } catch (e) { toast(e.message); }
  }

  async function remove(a) {
    if (!confirm(`Delete ${displayName(a)} (${a.email})? This can't be undone.`)) return;
    try {
      await api(`/api/admin/accounts/${a.id}`, { method: 'DELETE' });
      if ($('details').open) $('details').close();
      toast('Account deleted');
      load();
    } catch (e) { toast(e.message); }
  }

  function openEdit(a) {
    editing = a;
    $('e-email').value = a.email;
    $('e-name').value = a.name;
    $('e-display').value = a.display_name || '';
    $('e-role').value = roleOf(a);
    $('e-code').value = a.code;
    $('e-notes').value = a.notes;
    $('edit-error').textContent = '';
    hideSecrets();
    $('edit').showModal();
  }

  async function openSessions(a) {
    sessionsFor = a;
    $('s-title').textContent = 'Sessions · ' + displayName(a);
    $('s-list').replaceChildren(el('p', { class: 'muted', textContent: 'Loading…' }));
    $('sessions').showModal();
    await renderSessions();
  }

  async function renderSessions() {
    const list = $('s-list');
    try {
      const { sessions } = await api(`/api/admin/accounts/${sessionsFor.id}/sessions`);
      list.replaceChildren();
      if (!sessions.length) list.append(el('p', { class: 'muted', textContent: 'Not signed in on any device.' }));
      for (const s of sessions) {
        list.append(el('div', { class: 'session' },
          el('div', {},
            el('div', { textContent: device(s.user_agent) + (s.location ? ' · ' + s.location : '') }),
            el('div', { class: 'ua', textContent: `Signed in ${full(s.created_at)} · Last seen ${when(s.last_seen_at)}${s.ip ? ' · ' + s.ip : ''}` }),
          ),
          el('button', { class: 'small danger', textContent: 'Sign out', onclick: async () => {
            try { await api(`/api/admin/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' }); await renderSessions(); load(); }
            catch (e) { toast(e.message); }
          } }),
        ));
      }
    } catch (e) {
      list.replaceChildren(el('p', { class: 'error', textContent: e.message }));
    }
  }

  // ---------- events ----------
  $('login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('login-error').textContent = '';
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
      localStorage.setItem(KEY, JSON.stringify({ token: r.token, exp: Date.now() + r.expiresIn * 1000 }));
      $('password').value = '';
      showPanel();
    } catch (e) {
      $('login-error').textContent = e.status ? e.message : 'Could not reach the server.';
    }
  });

  $('logout').addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch {}
    localStorage.removeItem(KEY);
    showLogin();
  });

  $('refresh').addEventListener('click', () => load().catch((e) => toast(e.message)));
  $('c-random').addEventListener('click', () => randomInto($('c-code')));
  $('e-random').addEventListener('click', () => randomInto($('e-code')));

  $('create-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('create-error').textContent = '';
    try {
      const r = await api('/api/admin/accounts', {
        method: 'POST',
        body: JSON.stringify({
          email: $('c-email').value,
          name: $('c-name').value,
          role: $('c-role').value,
          code: $('c-code').value.trim(),
          notes: $('c-notes').value,
          sendEmail: $('c-send').checked,
        }),
      });
      if (r.email && !r.email.sent) { toast(r.email.reason); mailto(r.email.to, r.email.text); }
      else toast(r.email?.sent ? 'Account created and code emailed' : 'Account created');
      ev.target.reset();
      hideSecrets();
      load();
    } catch (e) {
      $('create-error').textContent = e.message;
    }
  });

  $('edit-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const r = await api(`/api/admin/accounts/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          email: $('e-email').value,
          name: $('e-name').value,
          display_name: $('e-display').value,
          role: $('e-role').value,
          code: $('e-code').value.trim(),
          notes: $('e-notes').value,
        }),
      });
      $('edit').close();
      toast(r.loggedOut ? 'Saved. Code changed, so they were signed out everywhere.' : 'Saved');
      load();
    } catch (e) {
      $('edit-error').textContent = e.message;
    }
  });
  for (const b of document.querySelectorAll('[data-reveal]')) {
    b.addEventListener('click', () => {
      const input = $(b.dataset.reveal);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Hide' : 'Show';
    });
  }
  $('e-cancel').addEventListener('click', () => $('edit').close());

  $('s-close').addEventListener('click', () => $('sessions').close());
  $('s-all').addEventListener('click', async () => {
    try {
      await api(`/api/admin/accounts/${sessionsFor.id}/sessions`, { method: 'DELETE' });
      await renderSessions();
      load();
    } catch (e) { toast(e.message); }
  });

  // Shared with dev-groups.js (group chat moderation).
  window.WDDev = { api, el, toast, when, full, muteControl, muteText, accounts: () => accounts, openDetails: (id) => {
    const a = accounts.find((x) => x.id === id);
    if (a) openDetails(a);
  } };

  // ---------- start ----------
  // Signed in to WineDog with an Admin account? Open the panel without the password.
  async function accountAccess() {
    let userToken = null;
    try { userToken = localStorage.getItem('winedog_token'); } catch {}
    if (!userToken) return false;
    try {
      const res = await fetch(API + '/api/dev-access', { method: 'POST', headers: { Authorization: 'Bearer ' + userToken } });
      if (!res.ok) return false;
      const r = await res.json();
      localStorage.setItem(KEY, JSON.stringify({ token: r.token, exp: Date.now() + r.expiresIn * 1000 }));
      return true;
    } catch { return false; }
  }

  // Admin session ran out: get a new one from the account if possible, else ask for the password.
  let reauthing = null;
  function reauth() {
    if (!reauthing) {
      reauthing = accountAccess().then((ok) => (ok ? showPanel() : showLogin())).catch(() => showLogin())
        .finally(() => { setTimeout(() => { reauthing = null; }, 5000); });
    }
    return reauthing;
  }

  (async () => {
    if (token() || await accountAccess()) showPanel().catch(() => showLogin());
    else showLogin();
  })();
})();
