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
    $('profile-card').replaceChildren(
      el('div', { class: 'avatar', textContent: initials(p.name) }),
      el('div', { class: 'profile-main' },
        el('div', { class: 'profile-name' },
          el('span', { textContent: p.name }),
          el('span', { class: 'tag ' + (ROLE_CLASS[p.role] || ''), textContent: p.role })),
        el('div', { class: 'profile-level' },
          el('span', { class: 'lvl', textContent: 'Level ' + p.level }),
          el('span', { class: 'muted', textContent: `${next} on WineDog to level ${p.level + 1}` })),
        el('div', { class: 'stat-bar lvl-bar' }, el('i', { style: `width:${Math.max(2, p.progress * 100)}%` })),
        el('div', { class: 'muted small-text', textContent: p.memberSince ? 'Member since ' + day(p.memberSince) : '' }),
      ),
    );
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

  window.WDStats = { show };
})();
