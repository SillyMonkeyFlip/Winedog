// People: profile pictures, names with role and crown, the "person card", and "Playing now" on the Games tab.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = (...a) => window.WDApi(...a);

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

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3000);
  }

  function initials(name) {
    const w = String(name || '?').split(/[\s._-]+/).filter(Boolean);
    return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase();
  }
  function hue(name) {
    let h = 0;
    for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  }

  // Round picture, or colored initials. size in px. Green dot when online.
  // Admins wear the 👑 unless they took it off on the Profile tab (look.hideCrown).
  const crowned = (u) => u?.role === 'Admin' && !u.look?.hideCrown;

  function avatar(u, size = 40, dot = false) {
    const box = el('span', { class: 'pfp' + (crowned(u) ? ' is-admin' : '') });
    box.style.setProperty('--s', size + 'px');
    if (u.avatar) box.append(el('img', { src: u.avatar, alt: '' }));
    else {
      box.classList.add('letter');
      box.style.setProperty('--h', hue(u.name));
      box.append(el('span', { textContent: initials(u.name) }));
    }
    window.WDLook?.frame(box, u); // picture frame from the shop
    if (crowned(u)) box.append(el('i', { class: 'crown', textContent: '👑', title: 'Admin' }));
    if (dot && u.online) {
      const pr = u.presence && u.presence !== 'offline' ? u.presence : 'online';
      box.append(el('b', { class: 'online-dot pr-' + pr, title: PRESENCE[pr] }));
    }
    return box;
  }

  // Online / Away / Do not disturb, plus what they're playing or their status line.
  const PRESENCE = { online: 'Online', away: 'Away', busy: 'Do not disturb', offline: 'Offline' };
  function presenceText(u) {
    return u.online ? PRESENCE[u.presence] || 'Online' : 'Offline';
  }
  // A game blocked for this person (game categories) shows as "a game", with no link to it.
  const blockedGame = (u) => !!u.playing && !!window.WineDogGames?.isHidden?.(u.playing.path);
  const playingName = (u) => (blockedGame(u) ? 'a game' : u.playing.name);
  function statusText(u) {
    if (u.playing) return 'Playing ' + playingName(u);
    const p = presenceText(u);
    return u.doing ? (u.online && u.presence !== 'online' ? u.doing + ' · ' + p : u.doing) : p;
  }

  const ROLE_CLASS = { Admin: 'admin', Special: 'special' };
  // Pass the person too, so an Admin who took their crown off shows a plain "Admin" tag.
  function roleTag(role, u) {
    const crown = role === 'Admin' && !(u && u.look?.hideCrown);
    return el('span', { class: 'tag ' + (ROLE_CLASS[role] || ''), textContent: crown ? '👑 Admin' : role });
  }

  // "Name [role]" on one line.
  function nameLine(u, withLevel = false) {
    const nm = el('span', { class: 'nm', textContent: u.name });
    window.WDLook?.styleName(nm, u); // color, font and glow from the shop
    return el('span', { class: 'name-line' },
      nm,
      window.WDLook?.badge(u),
      roleTag(u.role, u),
      withLevel ? el('span', { class: 'lvl-chip', textContent: 'Lv ' + u.level }) : null);
  }

  // ---------------------------------------------------------------- person card

  async function openCard(id) {
    const dlg = $('person-card');
    $('pc-body').replaceChildren(el('p', { class: 'muted', textContent: 'Loading…' }));
    $('pc-actions').replaceChildren();
    if (!dlg.open) dlg.showModal();
    try {
      const { user, friend } = await api('/api/users/' + id);
      renderCard(user, friend);
    } catch (e) {
      $('pc-body').replaceChildren(el('p', { class: 'error', textContent: e.message }));
      $('pc-actions').replaceChildren(el('button', { class: 'small', textContent: 'Close', onclick: () => dlg.close() }));
    }
  }

  function renderCard(u, friend) {
    const dlg = $('person-card');
    const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
    $('pc-body').replaceChildren(...[
      el('div', { class: 'pc-top' },
        avatar(u, 88, true),
        el('div', { class: 'pc-name' }, window.WDLook ? window.WDLook.name(u, 'pc-nm') : u.name),
        u.username && u.username !== u.name ? el('div', { class: 'pc-user muted', textContent: '@' + u.username }) : null,
        el('div', { class: 'pc-tags' }, roleTag(u.role, u), el('span', { class: 'lvl-chip', textContent: 'Level ' + u.level })),
        el('div', { class: 'pc-presence muted small-text' }, el('i', { class: 'st-dot st-' + (u.online ? u.presence || 'online' : 'offline') }), presenceText(u)),
        u.doing ? el('div', { class: 'pc-doing', textContent: u.doing }) : null,
      ),
      u.playing && !blockedGame(u) ? el('a', { class: 'pc-playing', href: '#play/' + enc(u.playing.path), onclick: () => dlg.close() },
        el('span', { class: 'muted', textContent: 'Playing ' }), el('b', { textContent: u.playing.name })) : null,
      u.playing && blockedGame(u) ? el('div', { class: 'pc-playing muted', textContent: 'Playing a game' }) : null,
      u.mostPlayed ? el('div', { class: 'muted small-text pc-most', textContent: 'Most played: ' + u.mostPlayed }) : null,
    ].filter(Boolean));
    window.WDLook?.card($('pc-body').querySelector('.pc-top'), u); // profile background and effect from the shop
    const act = (label, cls, fn) => el('button', { type: 'button', class: 'small ' + cls, textContent: label, onclick: fn });
    const buttons = [];
    const change = async (method, msg) => {
      try {
        const r = await api('/api/friends/' + u.id, { method });
        toast(msg);
        renderCard(u, r.friend);
        window.WDChat?.refresh();
      } catch (e) { toast(e.message); }
    };
    if (friend === 'none') buttons.push(act('Add friend', 'primary', () => change('POST', 'Friend request sent')));
    if (friend === 'sent') buttons.push(act('Cancel request', '', () => change('DELETE', 'Request canceled')));
    if (friend === 'received') {
      buttons.push(act('Accept friend', 'primary', () => change('POST', `You and ${u.name} are friends now`)));
      buttons.push(act('Decline', '', () => change('DELETE', 'Request declined')));
    }
    if (friend === 'friends') {
      buttons.push(act('Message', 'primary', () => { dlg.close(); location.hash = '#chat/' + u.id; }));
      if (window.WDCalls) {
        buttons.push(act('📞 Call', '', () => { dlg.close(); window.WDCalls.start({ to: u.id, video: false, name: u.name }); }));
        buttons.push(act('🎥 Video', '', () => { dlg.close(); window.WDCalls.start({ to: u.id, video: true, name: u.name }); }));
      }
      buttons.push(act('Unfriend', 'danger', () => { if (confirm(`Remove ${u.name} from your friends?`)) change('DELETE', 'Removed from friends'); }));
    }
    buttons.push(act('Close', '', () => dlg.close()));
    $('pc-actions').replaceChildren(...buttons);
  }

  $('person-card').addEventListener('click', (e) => { if (e.target === $('person-card')) $('person-card').close(); });

  // ---------------------------------------------------------------- playing now

  let playersTimer = null;
  async function loadPlayers() {
    try {
      const { players } = await api('/api/players');
      $('players-section').hidden = players.length === 0;
      $('players-row').replaceChildren(...players.map((u) => el('button', {
        type: 'button', class: 'player-chip', title: u.name, onclick: () => openCard(u.id),
      },
        avatar(u, 48, true),
        window.WDLook ? el('span', { class: 'pl-name' }, window.WDLook.name(u, 'pl-nm')) : el('span', { class: 'pl-name', textContent: u.name }),
        el('span', { class: 'pl-game muted', textContent: u.playing ? playingName(u) : u.doing || presenceText(u) }),
      )));
    } catch {}
  }

  function showPlayers() {
    loadPlayers();
    clearInterval(playersTimer);
    playersTimer = setInterval(() => { if (document.visibilityState === 'visible') loadPlayers(); }, 30000);
  }
  function hidePlayers() { clearInterval(playersTimer); playersTimer = null; }

  // ---------------------------------------------------------------- picture upload (Profile tab)
  // The picture opens in the editor (assets/pfp-editor.js) to crop, rotate and adjust it,
  // which saves a small 256×256 JPEG.

  function pickAvatar() { $('avatar-file').click(); }

  async function editAndSave(src) {
    const data = await window.WDPfpEditor.open(src, { onNewFile: pickAvatar });
    if (!data) return;
    try {
      await api('/api/profile/avatar', { method: 'POST', body: JSON.stringify({ image: data }) });
      toast('Profile picture updated');
      window.WDStats?.show();
    } catch (err) { toast(err.message || 'Could not use that picture.'); }
  }

  $('avatar-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('That file is not a picture.'); return; }
    const url = URL.createObjectURL(file);
    try { await editAndSave(url); } finally { URL.revokeObjectURL(url); }
  });

  // Edit the picture you already have.
  function editAvatar(src) { if (src) editAndSave(src); else pickAvatar(); }

  async function removeAvatar() {
    try {
      await api('/api/profile/avatar', { method: 'POST', body: JSON.stringify({ image: '' }) });
      toast('Profile picture removed');
      window.WDStats?.show();
    } catch (e) { toast(e.message); }
  }

  window.WDPeople = { avatar, crowned, nameLine, roleTag, statusText, presenceText, openCard, showPlayers, hidePlayers, pickAvatar, editAvatar, removeAvatar, el, toast };
})();
