// Game invites: send a friend (or a group chat) a link that drops them into the same game.
//
//   WDInvite.open({ kind, code })   invite to a live room: race (Zoomies), canvas, grapevine, sniff
//   WDInvite.open({ game, name })   invite to any game on the Games tab (game = its path)
//
// The invite is a normal chat message with a link in it:
//   https://winedog.site/1/#join/race/ABCDE      joins that room
//   https://winedog.site/1/#play/Hole.io         opens that game
// so it works in DMs and group chats with no server changes, and the link can be pasted anywhere.
// Chat shows invite links as a card with a Join button (WDInvite.card).
(() => {
  const P = () => window.WDPeople;
  const el = (...a) => window.WDPeople.el(...a);
  const api = (...a) => window.WDApi(...a);

  // Live rooms. tab = the Draw tab that hosts it; game = the Games tab path.
  const ROOMS = {
    race: { name: 'Zoomies', game: 'Zoomies' },
    canvas: { name: 'Shared Canvas', tab: 'together' },
    grapevine: { name: 'Grapevine', tab: 'grapevine' },
    sniff: { name: 'Sniff It Out', tab: 'sniff' },
  };
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const appUrl = () => location.origin + location.pathname;

  function linkFor(t) {
    if (t.kind) return `${appUrl()}#join/${t.kind}/${t.code}`;
    return `${appUrl()}#play/${enc(t.game)}`;
  }
  function nameFor(t) {
    if (t.kind) return ROOMS[t.kind]?.name || 'a game';
    return t.name || window.WineDogGames?.info?.(t.game)?.name || t.game.split('/').pop();
  }

  // ---------------------------------------------------------------- reading links back

  // Finds a WineDog invite link in some text. Answers { kind, code } or { game }, plus url.
  const LINK = /https?:\/\/([^\s/#]+)[^\s#]*#(join\/([a-z]+)\/([A-Z]{5})|play\/(\S+))/;
  function parse(text) {
    const m = LINK.exec(String(text || ''));
    if (!m) return null;
    const host = m[1].toLowerCase();
    if (host !== location.host.toLowerCase() && host !== 'winedog.site' && host !== 'www.winedog.site') return null;
    if (m[3]) return ROOMS[m[3]] ? { kind: m[3], code: m[4], url: m[0] } : null;
    let game;
    try { game = decodeURIComponent(m[5]); } catch { return null; }
    return { game, url: m[0] };
  }

  // Called by the router for #join/<kind>/<CODE>. Remembers the room so the game joins it
  // when it opens, and answers the address to go to instead.
  function arrive(kind, code) {
    const r = ROOMS[kind];
    code = String(code || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (!r || code.length !== 5) { P()?.toast('That invite link is broken.'); return '#games'; }
    try { sessionStorage.setItem('wd_room_' + kind, code); } catch {}
    if (r.tab) {
      const W = (window.WDDraw = window.WDDraw || {});
      W.wantTab = r.tab;
      (W.wantRoom = W.wantRoom || {})[kind] = code;
      return '#draw';
    }
    return '#play/' + enc(r.game);
  }

  // The card under an invite message in chat.
  function card(t, mine) {
    const name = nameFor(t);
    const info = t.game ? window.WineDogGames?.info?.(t.game) : null;
    const art = info?.icon
      ? el('img', { class: 'inv-icon', src: info.icon, alt: '' })
      : el('span', { class: 'inv-icon inv-emoji', textContent: t.kind === 'race' ? '🐕' : t.kind ? '🎨' : '🎮' });
    const go = () => { location.hash = t.kind ? `#join/${t.kind}/${t.code}` : '#play/' + enc(t.game); };
    return el('div', { class: 'inv-card' },
      art,
      el('div', { class: 'inv-text' },
        el('b', { textContent: name }),
        el('span', { class: 'muted', textContent: t.kind ? `Room ${t.code}` : 'Game invite' })),
      el('button', { type: 'button', class: 'small primary', textContent: mine ? 'Open' : 'Join', onclick: go }));
  }

  // ---------------------------------------------------------------- the invite window

  let dlg = null;
  function open(t) {
    if (!t || (!t.kind && !t.game)) return;
    if (t.kind && !/^[A-Z]{5}$/.test(t.code || '')) { P().toast('Make or join a room first, then invite friends.'); return; }
    const name = nameFor(t);
    const url = linkFor(t);
    const text = `🎮 Come play ${name} with me!${t.kind ? ` Room ${t.code}.` : ''}\n${url}`;

    dlg?.remove();
    const list = el('div', { class: 'inv-list' }, el('p', { class: 'muted small', textContent: 'Loading your friends…' }));
    const copy = el('button', { type: 'button', class: 'small', textContent: 'Copy link', onclick: () => {
      navigator.clipboard?.writeText(url).then(() => P().toast('Invite link copied'), () => P().toast(url));
    } });
    const share = navigator.share && matchMedia('(pointer: coarse)').matches
      ? el('button', { type: 'button', class: 'small', textContent: 'Share…', onclick: () => navigator.share({ title: 'WineDog', text: `Come play ${name} with me!`, url }).catch(() => {}) })
      : null;
    dlg = el('dialog', { class: 'inv-dlg' },
      el('h2', { textContent: `Invite friends to ${name}` }),
      el('p', { class: 'muted small', textContent: t.kind
        ? `They get a message with a link that takes them straight into room ${t.code}.`
        : 'They get a message with a link that opens this game.' }),
      list,
      el('div', { class: 'dialog-actions' }, copy, share,
        el('button', { type: 'button', class: 'small primary', textContent: 'Done', onclick: () => dlg.close() })));
    dlg.addEventListener('close', () => { dlg.remove(); dlg = null; });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    dlg.showModal();
    fill(list, text);
  }

  async function fill(list, text) {
    let friends = [], groups = [];
    try {
      const [f, g] = await Promise.all([api('/api/friends'), api('/api/groups').catch(() => ({ groups: [] }))]);
      friends = f.friends || [];
      groups = g.groups || [];
    } catch (e) {
      list.replaceChildren(el('p', { class: 'error', textContent: e.message || 'Could not load your friends.' }));
      return;
    }
    if (!friends.length && !groups.length) {
      list.replaceChildren(el('p', { class: 'muted small', textContent: 'No friends yet. Add some in the Chat tab, or copy the link and send it another way.' }));
      return;
    }
    // Online friends first.
    friends.sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || String(a.name).localeCompare(b.name));
    const sendBtn = (url) => {
      const b = el('button', { type: 'button', class: 'small primary', textContent: 'Send' });
      b.addEventListener('click', async () => {
        b.disabled = true;
        b.textContent = 'Sending…';
        try {
          await api(url, { method: 'POST', body: JSON.stringify({ body: text }) });
          b.textContent = 'Sent ✓';
          b.classList.remove('primary');
        } catch (e) {
          b.disabled = false;
          b.textContent = 'Send';
          P().toast(e.message);
        }
      });
      return b;
    };
    const rows = [];
    if (friends.length) rows.push(el('h3', { class: 'chat-h2', textContent: 'Friends' }));
    for (const u of friends) {
      rows.push(el('div', { class: 'person-row inv-row' },
        P().avatar(u, 36, true),
        el('div', { class: 'pr-text' }, P().nameLine(u), el('div', { class: 'pr-sub muted', textContent: P().statusText(u) })),
        sendBtn('/api/chat/' + u.id)));
    }
    if (groups.length) rows.push(el('h3', { class: 'chat-h2', textContent: 'Group chats' }));
    for (const g of groups) {
      rows.push(el('div', { class: 'person-row inv-row' },
        el('span', { class: 'inv-icon inv-emoji', textContent: '👥' }),
        el('div', { class: 'pr-text' }, el('span', { class: 'nm', textContent: g.name }), el('div', { class: 'pr-sub muted', textContent: `${g.memberCount} people` })),
        sendBtn(`/api/groups/${g.id}/messages`)));
    }
    list.replaceChildren(...rows);
  }

  window.WDInvite = { open, parse, card, arrive, link: linkFor, ROOMS };
})();
