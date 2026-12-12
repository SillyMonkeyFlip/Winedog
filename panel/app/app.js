// WineDog Panel app. Talks to WineDogPanel.ps1 (local work: games, tabs, publishing)
// and, through it, to the WineDog Worker (categories and per-person blocks).
(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = new URLSearchParams(location.search).get('k') || '';
  const AUTH = 'wdpanel_admin';

  let data = { games: [], folders: [] };   // Games/games.json
  let cats = [];                            // categories from the Worker
  let accounts = [];
  let selected = null;                      // { kind: 'game' | 'folder', path }
  let person = null;

  // ---------------------------------------------------------------- helpers

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e[k] = v;
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
    return e;
  }
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const put = (box, ...kids) => box.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
  const catLabel = (c) => (c.emoji ? c.emoji + ' ' : '') + c.name;

  let toastTimer;
  function toast(msg, bad) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('bad', !!bad);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 12000 : 3000);
  }
  function showOutput(text) {
    if (!text) return;
    $('outlog-text').textContent = text;
    $('outlog').hidden = false;
  }

  let busyCount = 0;
  async function busy(text, fn) {
    busyCount++;
    $('busy-text').textContent = text;
    $('busy').hidden = false;
    try { return await fn(); }
    finally { if (--busyCount === 0) $('busy').hidden = true; }
  }

  async function call(url, opts = {}, auth) {
    const headers = { 'Content-Type': 'application/json', 'X-Panel-Key': KEY };
    if (auth) headers['X-Auth'] = 'Bearer ' + auth;
    const res = await fetch(url, { ...opts, headers });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || 'Something went wrong.'), { status: res.status });
    return body;
  }
  const local = (path, body) => call('/local/' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });

  // ---------------------------------------------------------------- admin sign-in (Worker)

  function token() {
    try {
      const t = JSON.parse(localStorage.getItem(AUTH) || 'null');
      if (t && t.exp > Date.now()) return t.token;
    } catch {}
    localStorage.removeItem(AUTH);
    return null;
  }
  function showSigned() {
    const on = !!token();
    $('signed').textContent = on ? 'Signed in to WineDog' : 'Not signed in';
    $('signout').hidden = !on;
    $('signout').textContent = on ? 'Sign out' : '';
    if (!on) { $('signout').hidden = false; $('signout').textContent = 'Sign in'; }
  }
  let loginWait = null;
  function askLogin() {
    if (loginWait) return loginWait;
    $('login-error').textContent = '';
    $('password').value = '';
    $('login').showModal();
    loginWait = new Promise((resolve) => {
      $('login').addEventListener('close', () => { loginWait = null; resolve(!!token()); }, { once: true });
    });
    return loginWait;
  }
  $('login-go').addEventListener('click', async (e) => {
    e.preventDefault();
    if (!$('password').value) return;
    try {
      const r = await call('/remote/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
      localStorage.setItem(AUTH, JSON.stringify({ token: r.token, exp: Date.now() + (r.expiresIn - 60) * 1000 }));
      $('login').close('ok');
      showSigned();
      await loadCats();
      renderAll();
    } catch (err) { $('login-error').textContent = err.message; }
  });
  $('signout').addEventListener('click', async () => {
    const t = token();
    if (!t) { askLogin(); return; }
    try { await call('/remote/api/admin/logout', { method: 'POST' }, t); } catch {}
    localStorage.removeItem(AUTH);
    cats = []; accounts = [];
    showSigned(); renderAll();
  });

  // Worker call with the admin sign-in. Asks to sign in when needed.
  async function remote(path, opts = {}) {
    let t = token();
    if (!t) { if (!(await askLogin())) throw new Error('Sign in to WineDog first.'); t = token(); }
    try { return await call('/remote' + path, opts, t); }
    catch (e) {
      if (e.status === 401) { localStorage.removeItem(AUTH); showSigned(); }
      throw e;
    }
  }

  // ---------------------------------------------------------------- loading

  async function loadGames() {
    data = await local('games');
    data.games = data.games || [];
    data.folders = data.folders || [];
  }
  async function loadCats() {
    if (!token()) { cats = []; return; }
    try { cats = (await remote('/api/admin/categories')).categories; }
    catch (e) { cats = []; toast(e.message, true); }
  }
  const catsOf = (path) => cats.filter((c) => c.games.includes(path));

  // ---------------------------------------------------------------- games

  const thumbUrl = (g) => (g.icon ? `/Games/${enc(g.path)}/${enc(g.icon)}` : null);
  function thumb(g, cls = 'thumb') {
    const src = thumbUrl(g);
    const letter = () => el('div', { class: cls + ' letter', textContent: (g.name || '?').trim().slice(0, 2).toUpperCase() });
    if (!src) return letter();
    const img = el('img', { class: cls, src, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => img.replaceWith(letter()), { once: true });
    return img;
  }
  const findItem = (sel) => sel && (sel.kind === 'folder' ? data.folders : data.games).find((x) => x.path === sel.path);
  const folderName = (p) => data.folders.find((f) => f.path === p)?.name || p;

  function renderGames() {
    const q = norm($('games-q').value);
    const filter = $('games-filter').value;
    $('games-count').textContent = `· ${data.games.length}`;
    const match = (x) => !q || norm(x.name).includes(q) || norm(x.path).includes(q);
    const folders = filter ? [] : data.folders.filter(match).map((f) => ({ kind: 'folder', item: f }));
    const games = data.games.filter(match).filter((g) => {
      if (filter === 'special') return !!g.special;
      if (filter === 'vr') return !!g.vr;
      if (filter === 'nocat') return catsOf(g.path).length === 0;
      return true;
    }).map((g) => ({ kind: 'game', item: g }));
    const rows = [...folders, ...games].map(({ kind, item }) => {
      const on = selected && selected.kind === kind && selected.path === item.path;
      return el('button', { class: 'item' + (on ? ' on' : ''), onclick: () => { selected = { kind, path: item.path }; renderGames(); renderEditor(); } },
        thumb(item),
        el('div', { class: 'item-text' },
          el('div', { class: 'item-name', textContent: item.name }),
          el('div', { class: 'item-sub muted' },
            kind === 'folder' ? el('span', { class: 'tag', textContent: 'Folder' }) : null,
            item.special ? el('span', { class: 'tag special', textContent: 'Special' }) : null,
            item.vr ? el('span', { class: 'tag vr', textContent: 'VR' }) : null,
            item.folder ? el('span', { textContent: 'in ' + folderName(item.folder) }) : null,
            kind === 'game' ? catsOf(item.path).map((c) => el('span', { class: 'tag cat' + (c.blockedDefault ? ' blocked' : ''), textContent: catLabel(c) })) : null)));
    });
    $('games-list').replaceChildren(...(rows.length ? rows : [el('p', { class: 'muted center-pad', textContent: 'Nothing matches.' })]));
  }

  async function saveGame(patch, msg) {
    const g = findItem(selected);
    if (!g) return;
    try {
      await local('game', { path: g.path, folder: selected.kind === 'folder', ...patch });
      await loadGames();
      renderGames(); renderEditor();
      if (msg) toast(msg);
    } catch (e) { toast(e.message, true); }
  }

  async function renderEditor() {
    const box = $('game-editor');
    const g = findItem(selected);
    if (!g) { box.replaceChildren(el('p', { class: 'muted center-pad', textContent: 'Pick a game to change it.' })); return; }
    const isFolder = selected.kind === 'folder';
    const name = el('input', { value: g.name, maxLength: 100 });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(); });
    const saveName = () => name.value.trim() && name.value.trim() !== g.name && saveGame({ name: name.value.trim() }, 'Name saved');

    const pics = el('div', { class: 'pics muted small', textContent: 'Looking for pictures…' });
    local('images?dir=' + encodeURIComponent(g.path)).then(({ images }) => {
      pics.classList.remove('muted', 'small');
      pics.replaceChildren(...images.map((p) => el('button', {
        class: 'pic' + (p === g.icon ? ' on' : ''), title: p,
        onclick: () => saveGame({ icon: p }, 'Picture saved'),
      }, el('img', { src: `/Games/${enc(g.path)}/${enc(p)}`, alt: '', loading: 'lazy' }))));
      if (!images.length) pics.append(el('span', { class: 'muted small', textContent: 'No pictures in this folder yet.' }));
    }).catch((e) => { pics.textContent = e.message; });

    // Move into a game folder (not into itself or a folder inside it).
    const move = el('select', {},
      el('option', { value: '', textContent: 'Top of the Games page' }),
      data.folders.filter((f) => !isFolder || (f.path !== g.path && !f.path.startsWith(g.path + '/')))
        .map((f) => el('option', { value: f.path, textContent: f.name + (f.folder ? ` (in ${folderName(f.folder)})` : '') })));
    move.value = g.folder || '';
    move.addEventListener('change', () => busy('Moving…', async () => {
      try {
        const r = await local('games/move', { path: g.path, into: move.value });
        showOutput(r.output);
        // Its categories follow it to its new address.
        if (!isFolder && r.path !== g.path && token()) {
          const ids = catsOf(g.path).map((c) => c.id);
          if (ids.length) {
            await remote('/api/admin/game-categories', { method: 'PUT', body: JSON.stringify({ path: r.path, categoryIds: ids }) });
            await remote('/api/admin/game-categories', { method: 'PUT', body: JSON.stringify({ path: g.path, categoryIds: [] }) });
            await loadCats();
          }
        }
        selected = { kind: selected.kind, path: r.path };
        await loadGames(); renderGames(); renderEditor(); refreshChanges();
        toast('Moved');
      } catch (e) { toast(e.message, true); move.value = g.folder || ''; }
    }));

    const catBox = el('div', { class: 'cat-checks' });
    if (isFolder) catBox.append(el('span', { class: 'muted small', textContent: 'Categories are set on games, not folders.' }));
    else if (!token()) catBox.append(el('button', { class: 'small', textContent: 'Sign in to set categories', onclick: () => askLogin() }));
    else if (!cats.length) catBox.append(el('span', { class: 'muted small', textContent: 'No categories yet. Make some on the Categories page.' }));
    else {
      const mine = new Set(catsOf(g.path).map((c) => c.id));
      catBox.append(...cats.map((c) => el('label', { class: 'check' + (c.blockedDefault ? ' blocked' : '') },
        el('input', { type: 'checkbox', checked: mine.has(c.id), onchange: async (e) => {
          e.target.checked ? mine.add(c.id) : mine.delete(c.id);
          try {
            await remote('/api/admin/game-categories', { method: 'PUT', body: JSON.stringify({ path: g.path, categoryIds: [...mine] }) });
            await loadCats(); renderGames();
            toast('Categories saved. They show on the site straight away.');
          } catch (err) { toast(err.message, true); e.target.checked = !e.target.checked; }
        } }),
        ' ' + catLabel(c),
        c.blockedDefault ? el('span', { class: 'muted small', textContent: ' (blocked by default)' }) : null)));
    }

    const field = (label, ...kids) => el('div', { class: 'field' }, el('div', { class: 'label', textContent: label }), ...kids);
    put(box,
      el('div', { class: 'ed-head' }, thumb(g, 'big'), el('div', {},
        el('div', { class: 'muted small', textContent: isFolder ? 'Game folder' : 'Game' }),
        el('div', { class: 'path', textContent: 'Games/' + g.path }))),
      field('Name', el('div', { class: 'row' }, name, el('button', { textContent: 'Save', onclick: saveName }))),
      field('Picture', pics, el('button', { class: 'small', textContent: 'Pick a picture from this computer…', onclick: () => busy('Waiting for you to pick a picture…', async () => {
        try {
          const r = await local('game/picture', { path: g.path, folder: isFolder });
          if (!r.cancelled) { await loadGames(); renderGames(); renderEditor(); refreshChanges(); toast('Picture saved'); }
        } catch (e) { toast(e.message, true); }
      }) })),
      isFolder ? null : field('Categories', catBox),
      isFolder ? null : field('Special', el('label', { class: 'check' },
        el('input', { type: 'checkbox', checked: !!g.special, onchange: (e) => saveGame({ special: e.target.checked }, e.target.checked ? 'Now a Special game' : 'No longer a Special game') }),
        ' Only accounts with Special games switched on in /dev see it')),
      isFolder ? null : field('VR', el('label', { class: 'check' },
        el('input', { type: 'checkbox', checked: !!g.vr, onchange: (e) => saveGame({ vr: e.target.checked }, e.target.checked ? 'Now a VR game' : 'No longer a VR game') }),
        ' A WebXR game: shows in the VR tab on headsets and opens on its own page')),
      field(isFolder ? 'Inside' : 'Folder', move),
      el('div', { class: 'row danger-row' },
        el('button', { class: 'danger', textContent: isFolder ? 'Delete folder and its games' : 'Delete game', onclick: () => removeItem(g, isFolder) }),
        el('span', { class: 'muted small', textContent: 'Goes to the Recycle Bin.' })),
    );
  }

  async function removeItem(g, isFolder) {
    if (!confirm(`Delete ${g.name}${isFolder ? ' and every game inside it' : ''}? The folder goes to the Recycle Bin.`)) return;
    await busy('Deleting…', async () => {
      try {
        const r = await local('games/delete', { path: g.path });
        showOutput(r.output);
        if (!isFolder && token() && catsOf(g.path).length) {
          await remote('/api/admin/game-categories', { method: 'PUT', body: JSON.stringify({ path: g.path, categoryIds: [] }) }).catch(() => {});
          await loadCats();
        }
        selected = null;
        await loadGames(); renderGames(); renderEditor(); refreshChanges();
        toast('Deleted');
      } catch (e) { toast(e.message, true); }
    });
  }

  const intoFolder = () => (selected?.kind === 'folder' ? selected.path : findItem(selected)?.folder) || '';

  $('add-game').addEventListener('click', () => busy('Pick the game\'s folder in the window that opened…', async () => {
    const into = intoFolder();
    try {
      const r = await local('games/add', { into });
      if (r.cancelled) return;
      showOutput(r.output);
      await loadGames();
      selected = data.games.some((x) => x.path === r.path) ? { kind: 'game', path: r.path }
        : (data.games.find((x) => x.path.startsWith(r.path + '/')) ? { kind: 'game', path: data.games.find((x) => x.path.startsWith(r.path + '/')).path } : null);
      renderGames(); renderEditor(); refreshChanges();
      toast(into ? `Game added to ${folderName(into)}` : 'Game added') + (r.link ? ' as a link' : '');
    } catch (e) { toast(e.message, true); }
  }));

  $('add-github').addEventListener('click', () => {
    $('gh-error').textContent = '';
    $('gh-url').value = ''; $('gh-name').value = ''; $('gh-vr').checked = false; $('gh-link').checked = false;
    $('gh').showModal();
  });
  $('gh-go').addEventListener('click', (e) => {
    e.preventDefault();
    const url = $('gh-url').value.trim();
    if (!url) { $('gh-error').textContent = 'Paste a GitHub link first.'; return; }
    const into = intoFolder();
    $('gh').close();   // the busy screen can't show over the dialog
    busy($('gh-link').checked ? 'Looking at the game on GitHub…' : 'Downloading the game from GitHub…', async () => {
      try {
        const r = await local('games/github', { url, name: $('gh-name').value.trim(), vr: $('gh-vr').checked, link: $('gh-link').checked, into });
        showOutput(r.output);
        await loadGames();
        if (data.games.some((x) => x.path === r.path)) selected = { kind: 'game', path: r.path };
        renderGames(); renderEditor(); refreshChanges();
        toast((into ? `Game added to ${folderName(into)}` : 'Game added') + (r.link ? ' as a link' : '') +
          (r.vrFound ? ' (found it\'s a VR game)' : r.vr ? ' as a VR game' : '') + '. Publish to put it online.');
      } catch (err) { $('gh-error').textContent = err.message; $('gh').showModal(); }
    });
  });

  $('add-folder').addEventListener('click', () => {
    const name = prompt('Name of the new game folder (it shows as one tile on the Games page):');
    if (!name) return;
    busy('Pick a cover picture in the window that opened (or Cancel)…', async () => {
      try {
        const r = await local('games/folder', { name: name.trim(), into: intoFolder() });
        showOutput(r.output);
        await loadGames(); renderGames(); refreshChanges();
        toast('Folder made. Move games into it from each game\'s Folder box.');
      } catch (e) { toast(e.message, true); }
    });
  });

  $('rescan').addEventListener('click', () => busy('Updating the games list…', async () => {
    try {
      const r = await local('games/scan', {});
      showOutput(r.output);
      await loadGames(); renderGames(); renderEditor(); refreshChanges();
      toast('Games list updated');
    } catch (e) { toast(e.message, true); }
  }));

  $('games-q').addEventListener('input', renderGames);
  $('games-filter').addEventListener('change', renderGames);

  // ---------------------------------------------------------------- categories

  function renderCats() {
    const list = $('cats-list');
    if (!token()) {
      list.replaceChildren(el('div', { class: 'card' }, el('p', { textContent: 'Sign in to WineDog to make and change categories.' }),
        el('button', { class: 'primary', textContent: 'Sign in', onclick: () => askLogin() })));
      return;
    }
    if (!cats.length) { list.replaceChildren(el('p', { class: 'muted', textContent: 'No categories yet. Add one above.' })); return; }
    list.replaceChildren(...cats.map((c, i) => el('div', { class: 'card cat-card' + (c.blockedDefault ? ' blocked' : '') },
      el('div', { class: 'cat-title' },
        el('span', { class: 'cat-emoji', textContent: c.emoji || '•' }),
        el('b', { textContent: c.name }),
        el('span', { class: 'muted small', textContent: `${c.games.length} game${c.games.length === 1 ? '' : 's'}` })),
      el('label', { class: 'check' },
        el('input', { type: 'checkbox', checked: c.blockedDefault, onchange: (e) => patchCat(c, { blockedDefault: e.target.checked },
          e.target.checked ? `${c.name} is now blocked for everyone except people you allow` : `${c.name} is now open to everyone except people you block`) }),
        ' Blocked by default'),
      el('div', { class: 'row wrap' },
        el('button', { class: 'small primary', textContent: 'Pick games…', onclick: () => openPicker(c) }),
        el('button', { class: 'small', textContent: 'Rename', onclick: () => {
          const n = prompt('New name:', c.name);
          if (n && n.trim() !== c.name) patchCat(c, { name: n.trim() }, 'Renamed');
        } }),
        el('button', { class: 'small', textContent: 'Emoji', onclick: () => {
          const n = prompt('Emoji (or leave empty for none):', c.emoji);
          if (n !== null) patchCat(c, { emoji: n.trim() }, 'Saved');
        } }),
        el('button', { class: 'small', textContent: '↑', title: 'Move up', disabled: i === 0, onclick: () => swap(i, i - 1) }),
        el('button', { class: 'small', textContent: '↓', title: 'Move down', disabled: i === cats.length - 1, onclick: () => swap(i, i + 1) }),
        el('button', { class: 'small danger', textContent: 'Delete', onclick: async () => {
          if (!confirm(`Delete the ${c.name} category? Its games stay, they just won't be in it any more.`)) return;
          try { await remote(`/api/admin/categories/${c.id}`, { method: 'DELETE' }); await loadCats(); renderAll(); toast('Deleted'); }
          catch (e) { toast(e.message, true); }
        } })))));
  }

  async function patchCat(c, body, msg) {
    try {
      await remote(`/api/admin/categories/${c.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await loadCats(); renderAll();
      if (msg) toast(msg);
    } catch (e) { toast(e.message, true); renderCats(); }
  }
  async function swap(i, j) {
    const order = cats.slice();
    [order[i], order[j]] = [order[j], order[i]];
    try {
      await Promise.all(order.map((c, n) => remote(`/api/admin/categories/${c.id}`, { method: 'PATCH', body: JSON.stringify({ sort: n + 1 }) })));
      await loadCats(); renderAll();
    } catch (e) { toast(e.message, true); }
  }

  $('cat-new').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await remote('/api/admin/categories', { method: 'POST', body: JSON.stringify({ name: $('cat-name').value, emoji: $('cat-emoji').value, blockedDefault: $('cat-blocked').checked }) });
      $('cat-name').value = ''; $('cat-emoji').value = ''; $('cat-blocked').checked = false;
      await loadCats(); renderAll();
      toast('Category added. Now pick its games.');
    } catch (err) { toast(err.message, true); }
  });

  // Tick the games in one category.
  let picking = null;
  let picked = new Set();
  function openPicker(c) {
    picking = c;
    picked = new Set(c.games);
    $('picker-title').textContent = 'Games in ' + catLabel(c);
    $('picker-q').value = '';
    renderPicker();
    $('picker').showModal();
    $('picker-q').focus();
  }
  function renderPicker() {
    const q = norm($('picker-q').value);
    const list = data.games.filter((g) => !q || norm(g.name).includes(q) || norm(g.path).includes(q));
    $('picker-list').replaceChildren(...list.map((g) => el('label', { class: 'pick-row' },
      el('input', { type: 'checkbox', checked: picked.has(g.path), onchange: (e) => { e.target.checked ? picked.add(g.path) : picked.delete(g.path); count(); } }),
      thumb(g), el('span', { textContent: g.name }),
      g.folder ? el('span', { class: 'muted small', textContent: ' in ' + folderName(g.folder) }) : null)));
    count();
  }
  const count = () => { $('picker-count').textContent = `${picked.size} picked`; };
  $('picker-q').addEventListener('input', renderPicker);
  $('picker-cancel').addEventListener('click', () => $('picker').close());
  $('picker-save').addEventListener('click', async () => {
    try {
      await remote(`/api/admin/categories/${picking.id}/games`, { method: 'PUT', body: JSON.stringify({ paths: [...picked] }) });
      $('picker').close();
      await loadCats(); renderAll();
      toast(`Saved. ${picked.size} game${picked.size === 1 ? '' : 's'} in ${picking.name}.`);
    } catch (e) { toast(e.message, true); }
  });

  // ---------------------------------------------------------------- people

  async function loadPeople() {
    if (!token()) return;
    try { accounts = (await remote('/api/admin/accounts')).accounts; } catch (e) { toast(e.message, true); }
  }
  const nameOf = (a) => a.display_name || a.name || a.email;
  function renderPeople() {
    const list = $('people-list');
    if (!token()) {
      list.replaceChildren(el('div', { class: 'card' }, el('p', { textContent: 'Sign in to WineDog to see people.' }),
        el('button', { class: 'primary', textContent: 'Sign in', onclick: () => askLogin() })));
      return;
    }
    const q = $('people-q').value.trim().toLowerCase();
    const shown = accounts.filter((a) => !q || [a.email, a.name, a.display_name].some((s) => String(s || '').toLowerCase().includes(q)));
    list.replaceChildren(...shown.map((a) => el('button', { class: 'item' + (person?.id === a.id ? ' on' : ''), onclick: () => { person = a; renderPeople(); renderPerson(); } },
      a.avatar ? el('img', { class: 'thumb round', src: a.avatar, alt: '' }) : el('div', { class: 'thumb round letter', textContent: nameOf(a).slice(0, 1).toUpperCase() }),
      el('div', { class: 'item-text' },
        el('div', { class: 'item-name', textContent: nameOf(a) + (a.admin ? ' 👑' : '') }),
        el('div', { class: 'item-sub muted', textContent: a.email + (a.disabled ? ' · disabled' : '') })))));
  }
  async function renderPerson() {
    const box = $('person-editor');
    if (!person) return;
    box.replaceChildren(el('p', { class: 'muted', textContent: 'Loading…' }));
    try {
      const { categories, admin } = await remote(`/api/admin/accounts/${person.id}/categories`);
      const rows = categories.map((c) => {
        const state = el('span', { class: 'state' });
        const show = (blocked) => { state.textContent = blocked ? 'Hidden from them' : 'They can see it'; state.className = 'state ' + (blocked ? 'no' : 'ok'); };
        show(c.blocked);
        const pick = el('select', { onchange: async () => {
          try {
            await remote(`/api/admin/accounts/${person.id}/categories/${c.id}`, { method: 'PUT', body: JSON.stringify({ mode: pick.value }) });
            show(pick.value === 'block' || (pick.value === 'default' && c.blockedDefault && !admin));
            toast('Saved. It changes for them the next time their Games page loads.');
          } catch (e) { toast(e.message, true); }
        } },
          el('option', { value: 'default', textContent: c.blockedDefault && !admin ? 'Default (blocked)' : 'Default (allowed)' }),
          el('option', { value: 'block', textContent: 'Block' }),
          el('option', { value: 'allow', textContent: 'Allow' }));
        pick.value = c.mode;
        return el('div', { class: 'person-cat' }, el('b', { textContent: catLabel(c) }),
          el('span', { class: 'muted small', textContent: `${c.games} game${c.games === 1 ? '' : 's'}` }), pick, state);
      });
      put(box,
        el('h2', { textContent: nameOf(person) }),
        el('p', { class: 'muted small', textContent: person.email }),
        admin ? el('p', { class: 'note', textContent: 'This is an Admin account: categories blocked by default still show for them, but one you Block here is hidden.' }) : null,
        ...(rows.length ? rows : [el('p', { class: 'muted', textContent: 'No categories yet.' })]));
    } catch (e) { box.replaceChildren(el('p', { class: 'error', textContent: e.message })); }
  }
  $('people-q').addEventListener('input', renderPeople);

  // ---------------------------------------------------------------- tabs

  let tabs = { presets: [], folders: [] };
  async function loadTabs() { tabs = await local('tabs'); }
  function renderTabs() {
    $('tabs-count').textContent = `· ${tabs.presets.length}`;
    const noPic = tabs.folders.filter((f) => !tabs.presets.some((p) => p.name === f));
    const doTab = (text, path, body, msg) => busy(text, async () => {
      try {
        const r = await local(path, body);
        if (r.cancelled) return;
        showOutput(r.output);
        await loadTabs(); renderTabs(); refreshChanges();
        toast(msg);
      } catch (e) { toast(e.message, true); }
    });
    $('tabs-list').replaceChildren(
      ...tabs.presets.map((p) => el('div', { class: 'tab-card' },
        el('img', { src: '/Tab Presets/' + enc(p.icon), alt: '' }),
        el('b', { textContent: p.name }),
        el('div', { class: 'row wrap center' },
          el('button', { class: 'small', textContent: 'Rename', onclick: () => {
            const n = prompt('New tab name:', p.name);
            if (n && n.trim() !== p.name) doTab('Renaming…', 'tabs/rename', { from: p.name, to: n.trim() }, 'Renamed');
          } }),
          el('button', { class: 'small', textContent: 'Icon…', onclick: () => doTab('Pick the new icon in the window that opened…', 'tabs/icon', { name: p.name }, 'Icon changed') }),
          el('button', { class: 'small danger', textContent: 'Delete', onclick: () => {
            if (confirm(`Delete the ${p.name} tab preset? Its folder goes to the Recycle Bin.`)) doTab('Deleting…', 'tabs/delete', { name: p.name }, 'Deleted');
          } })))),
      ...noPic.map((f) => el('div', { class: 'tab-card warn' },
        el('div', { class: 'noimg', textContent: '?' }), el('b', { textContent: f }),
        el('span', { class: 'muted small', textContent: 'No picture, so it isn\'t listed' }),
        el('button', { class: 'small', textContent: 'Add icon…', onclick: () => doTab('Pick the icon in the window that opened…', 'tabs/icon', { name: f }, 'Icon added') }))));
    renderTabs.doTab = doTab;
  }
  $('tab-new').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('tab-name').value.trim();
    if (!name) return;
    renderTabs.doTab('Pick the tab\'s icon in the window that opened…', 'tabs/add', { name }, 'Tab added').then(() => { $('tab-name').value = ''; });
  });
  $('tabs-rescan').addEventListener('click', () => renderTabs.doTab('Updating the tab list…', 'tabs/scan', {}, 'Tab list updated'));

  // ---------------------------------------------------------------- publish

  let gitOk = false;
  async function refreshChanges() {
    try {
      const r = await local('changes');
      gitOk = r.git;
      const n = r.files.length;
      const ahead = r.ahead || 0;
      $('change-count').hidden = !(n || ahead);
      $('change-count').textContent = n || ahead;
      const waiting = ahead ? el('div', { textContent: `${ahead} saved change${ahead === 1 ? ' is' : 's are'} waiting to go online (a publish that didn't finish). Publish sends ${ahead === 1 ? 'it' : 'them'}.` }) : null;
      if (!r.git) {
        $('changes').textContent = 'git wasn\'t found on this computer. Use GitHub Desktop to commit and push instead.';
      } else if (!n && !ahead) {
        $('changes').textContent = 'Nothing to publish. Everything is online.';
      } else if (!n) {
        $('changes').replaceChildren(waiting);
      } else {
        $('changes').replaceChildren(el('div', { textContent: `${n} changed file${n === 1 ? '' : 's'}:` }),
          el('ul', {}, r.files.slice(0, 40).map((f) => el('li', { textContent: f })), n > 40 ? el('li', { textContent: `…and ${n - 40} more` }) : null), waiting);
      }
      $('publish').disabled = !r.git || !(n || ahead);
      if (r.running && !publishing) watchPublish();
    } catch (e) { $('changes').textContent = e.message; }
  }

  // Publishing runs in the background on the app's side: this follows it until it's done.
  let publishing = false;
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  function watchPublish() {
    publishing = true;
    return busy('Publishing…', async () => {
      try {
        let s;
        for (;;) {
          try { s = await local('publish/status'); }
          catch (e) { if (e.status === 404) { s = { running: false, result: { ok: false, message: 'Restart WineDog Panel to finish updating it, then Publish again.' } }; break; } await wait(2000); continue; }
          if (s.text) $('busy-text').textContent = s.text;
          if (!s.running) break;
          await wait(1000);
        }
        const r = s.result || { ok: false, message: 'Publishing stopped without saying why.' };
        $('pub-log').hidden = !(r.message || r.output);
        $('pub-log').textContent = (r.message ? r.message + '\n\n' : '') + (r.output || '');
        if (r.ok) { toast((r.message || 'Published.') + ' The site updates in a minute or two.'); $('pub-msg').value = ''; }
        else toast(r.message || 'Publishing didn\'t work. See the details below.', true);
      } finally { publishing = false; refreshChanges(); }
    });
  }
  $('publish').addEventListener('click', async () => {
    try {
      await local('publish', { message: $('pub-msg').value });
      await watchPublish();
    } catch (e) { toast(e.message, true); }
  });
  $('open-ghd').addEventListener('click', () => local('github-desktop', {}).catch((e) => toast(e.message, true)));

  // ---------------------------------------------------------------- views

  function renderAll() {
    renderGames(); renderEditor(); renderCats(); renderPeople(); showSigned();
  }
  function showView(v) {
    document.querySelectorAll('.side nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    document.querySelectorAll('.view').forEach((s) => { s.hidden = s.id !== 'view-' + v; });
    if (v === 'people' && token() && !accounts.length) loadPeople().then(renderPeople);
    if (v === 'publish') refreshChanges();
    if ((v === 'cats' || v === 'people') && !token()) askLogin();
  }
  document.querySelectorAll('.side nav button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

  // Keeps the app's local server running while this window is open, and lets it stop when it closes.
  setInterval(() => local('ping').catch(() => {}), 30000);
  window.addEventListener('pagehide', () => {
    fetch('/local/bye', { method: 'POST', keepalive: true, headers: { 'X-Panel-Key': KEY } }).catch(() => {});
  });

  (async () => {
    if (!KEY) {
      document.body.replaceChildren(el('p', { class: 'center-pad', textContent: 'Open this with "WineDog Panel.bat" in your Winedog folder.' }));
      return;
    }
    showSigned();
    await busy('Loading…', async () => {
      try { await loadGames(); } catch (e) { toast(e.message, true); }
      try { await loadTabs(); } catch (e) { toast(e.message, true); }
      await loadCats();
    });
    renderAll(); renderTabs(); refreshChanges();
  })();
})();
