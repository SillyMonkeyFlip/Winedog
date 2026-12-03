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
        statusPicker(p.status),
      ),
    );
  }

  const STATUS_INFO = {
    online: 'Friends and others can see you online and what you\'re playing.',
    hidden: 'You show as online, but nobody can see what game you\'re playing.',
    offline: 'You look offline to everyone.',
  };
  function statusPicker(current) {
    const note = el('div', { class: 'muted small-text', textContent: STATUS_INFO[current] });
    const seg = el('div', { class: 'seg status-seg' });
    for (const [v, label] of [['online', 'Online'], ['hidden', 'Hidden'], ['offline', 'Offline']]) {
      const b = el('button', { type: 'button', className: v === current ? 'on' : '' }, el('i', { class: 'st-dot st-' + v }), label);
      b.addEventListener('click', async () => {
        try {
          await window.WDApi('/api/profile/status', { method: 'POST', body: JSON.stringify({ status: v }) });
          seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          note.textContent = STATUS_INFO[v];
        } catch (e) { window.WDPeople.toast(e.message); }
      });
      seg.append(b);
    }
    return el('div', { class: 'status-pick' }, el('span', { class: 'stat-label', textContent: 'Status' }), seg, note);
  }

  // Display name: shown as text with a pencil; tap it to change.
  function nameEditor(p, P) {
    const wrap = el('div', { class: 'profile-name' });
    const view = () => {
      const pen = el('button', { type: 'button', class: 'name-edit-btn', title: 'Change display name', textContent: '✎' });
      pen.addEventListener('click', edit);
      wrap.replaceChildren(el('span', { textContent: p.name }), pen, P.roleTag(p.role),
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
