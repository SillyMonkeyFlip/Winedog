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
  function avatar(u, size = 40, dot = false) {
    const box = el('span', { class: 'pfp' + (u.role === 'Admin' ? ' is-admin' : '') });
    box.style.setProperty('--s', size + 'px');
    if (u.avatar) box.append(el('img', { src: u.avatar, alt: '' }));
    else {
      box.classList.add('letter');
      box.style.setProperty('--h', hue(u.name));
      box.append(el('span', { textContent: initials(u.name) }));
    }
    if (u.role === 'Admin') box.append(el('i', { class: 'crown', textContent: '👑', title: 'Admin' }));
    if (dot && u.online) box.append(el('b', { class: 'online-dot', title: 'Online' }));
    return box;
  }

  const ROLE_CLASS = { Admin: 'admin', Special: 'special' };
  function roleTag(role) {
    return el('span', { class: 'tag ' + (ROLE_CLASS[role] || ''), textContent: role === 'Admin' ? '👑 Admin' : role });
  }

  // "Name [role]" on one line.
  function nameLine(u, withLevel = false) {
    return el('span', { class: 'name-line' },
      el('span', { class: 'nm', textContent: u.name }),
      roleTag(u.role),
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
        el('div', { class: 'pc-name', textContent: u.name }),
        u.username && u.username !== u.name ? el('div', { class: 'pc-user muted', textContent: '@' + u.username }) : null,
        el('div', { class: 'pc-tags' }, roleTag(u.role), el('span', { class: 'lvl-chip', textContent: 'Level ' + u.level })),
        el('div', { class: 'muted small-text', textContent: u.playing ? '' : u.online ? 'Online' : 'Offline' }),
      ),
      u.playing ? el('a', { class: 'pc-playing', href: '#play/' + enc(u.playing.path), onclick: () => dlg.close() },
        el('span', { class: 'muted', textContent: 'Playing ' }), el('b', { textContent: u.playing.name })) : null,
      u.mostPlayed ? el('div', { class: 'muted small-text pc-most', textContent: 'Most played: ' + u.mostPlayed }) : null,
    ].filter(Boolean));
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
        el('span', { class: 'pl-name', textContent: u.name }),
        el('span', { class: 'pl-game muted', textContent: u.playing ? u.playing.name : 'Online' }),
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
  // Shrinks the picture to 160×160 in the browser before sending, so it stays small.

  function pickAvatar() { $('avatar-file').click(); }

  $('avatar-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('That file is not a picture.'));
        i.src = URL.createObjectURL(file);
      });
      const S = 160;
      const c = document.createElement('canvas');
      c.width = c.height = S;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
      URL.revokeObjectURL(img.src);
      let data = c.toDataURL('image/jpeg', 0.85);
      if (data.length > 55000) data = c.toDataURL('image/jpeg', 0.6);
      await api('/api/profile/avatar', { method: 'POST', body: JSON.stringify({ image: data }) });
      toast('Profile picture updated');
      window.WDStats?.show();
    } catch (err) { toast(err.message || 'Could not use that picture.'); }
  });

  async function removeAvatar() {
    try {
      await api('/api/profile/avatar', { method: 'POST', body: JSON.stringify({ image: '' }) });
      toast('Profile picture removed');
      window.WDStats?.show();
    } catch (e) { toast(e.message); }
  }

  window.WDPeople = { avatar, nameLine, roleTag, openCard, showPlayers, hidePlayers, pickAvatar, removeAvatar, el, toast };
})();
