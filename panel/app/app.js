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

  // ---- the games tree: folders (inside folders too) that open and close, dragging, picking several

  const COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f', '#8a8a96'];
  const keyOf = (kind, path) => kind + ':' + path;
  const parseKey = (k) => ({ kind: k.slice(0, k.indexOf(':')), path: k.slice(k.indexOf(':') + 1) });
  let chosen = new Set();          // keys of the chosen rows (ctrl/shift click picks several)
  let anchor = null;               // where a shift-click range starts
  let shownKeys = [];              // the rows in the order they're shown
  let dragKeys = null;             // what's being dragged
  const OPEN = 'wdpanel_open';
  let openSet = new Set(JSON.parse(localStorage.getItem(OPEN) || '[]'));
  const saveOpen = () => localStorage.setItem(OPEN, JSON.stringify([...openSet]));
  const byOrder = (a, b) => ((a.order ?? 1e9) - (b.order ?? 1e9)) || a.name.localeCompare(b.name, undefined, { numeric: true });
  const kidsOf = (p) => ({
    folders: data.folders.filter((f) => (f.folder || '') === p).sort(byOrder),
    games: data.games.filter((g) => (g.folder || '') === p).sort(byOrder),
  });
  const under = (p, base) => p === base || p.startsWith(base + '/');
  const countIn = (p) => data.games.filter((g) => g.folder && under(g.folder, p)).length;
  const pickedItems = () => [...chosen].map(parseKey).filter((s) => findItem(s));

  function pickOnly(kind, path) {
    chosen = new Set([keyOf(kind, path)]); anchor = keyOf(kind, path);
    selected = { kind, path };
  }
  // Opens every folder above a path, so it can be seen in the tree.
  function reveal(p) {
    let changed = false;
    for (let f = p; f; f = data.folders.find((x) => x.path === f)?.folder || '') { if (!openSet.has(f)) { openSet.add(f); changed = true; } }
    if (changed) saveOpen();
  }

  function folderThumb(f, cls = 'thumb') {
    const t = f.icon ? thumb(f, cls) : el('div', { class: cls + ' letter emoji-tile', textContent: f.emoji || '📁' });
    if (f.color) t.style.boxShadow = `0 0 0 2px ${f.color}`;
    return t;
  }

  function renderGames() {
    const q = norm($('games-q').value);
    const filter = $('games-filter').value;
    $('games-count').textContent = `· ${data.games.length}`;
    const match = (x) => !q || norm(x.name).includes(q) || norm(x.path).includes(q);
    const rows = [];
    const flat = !!(q || filter);
    if (flat) {
      // Searching or filtering lists matches from every folder.
      if (!filter) data.folders.filter(match).sort(byOrder).forEach((f) => rows.push({ kind: 'folder', item: f, depth: 0 }));
      data.games.filter(match).filter((g) => {
        if (filter === 'special') return !!g.special;
        if (filter === 'vr') return !!g.vr;
        if (filter === 'nocat') return catsOf(g.path).length === 0;
        return true;
      }).sort(byOrder).forEach((g) => rows.push({ kind: 'game', item: g, depth: 0 }));
    } else {
      const walk = (p, depth) => {
        const k = kidsOf(p);
        for (const f of k.folders) {
          rows.push({ kind: 'folder', item: f, depth });
          if (openSet.has(f.path)) walk(f.path, depth + 1);
        }
        for (const g of k.games) rows.push({ kind: 'game', item: g, depth });
      };
      walk('', 0);
    }
    shownKeys = rows.map((r) => keyOf(r.kind, r.item.path));
    const top = el('div', { class: 'item top-drop', textContent: '⤒ Drop here to move to the top of the Games page' });
    dropTarget(top, () => ({ into: '' }));
    const list = rows.map(row);
    $('games-list').replaceChildren(top, ...(list.length ? list : [el('p', { class: 'muted center-pad', textContent: 'Nothing matches.' })]));
    $('games-list').classList.toggle('flat', flat);
  }

  function row({ kind, item, depth }) {
    const k = keyOf(kind, item.path);
    const isOpen = kind === 'folder' && openSet.has(item.path);
    const caret = kind === 'folder'
      ? el('span', { class: 'caret' + (isOpen ? ' open' : ''), textContent: '▸', title: isOpen ? 'Close' : 'Open',
        onclick: (e) => { e.stopPropagation(); toggleOpen(item.path); } })
      : el('span', { class: 'caret none' });
    const flat = !!(norm($('games-q').value) || $('games-filter').value);
    const r = el('div', {
      class: 'item' + (chosen.has(k) ? ' on' : '') + (kind === 'folder' ? ' is-folder' : ''),
      draggable: true, tabIndex: 0,
      onclick: (e) => clickRow(e, kind, item.path),
      ondblclick: () => kind === 'folder' && toggleOpen(item.path),
      oncontextmenu: (e) => { e.preventDefault(); if (!chosen.has(k)) { pickOnly(kind, item.path); renderGames(); renderEditor(); } openMenu(e.clientX, e.clientY); },
      ondragstart: (e) => {
        if (!chosen.has(k)) { pickOnly(kind, item.path); renderEditor(); }
        dragKeys = [...chosen];
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', dragKeys.join('\n'));
        // Only classes change here: redrawing the list would drop the row being dragged.
        $('games-list').classList.add('dragging');
        $('games-list').querySelectorAll('.item[data-key]').forEach((x) => x.classList.toggle('on', chosen.has(x.dataset.key)));
      },
      ondragend: () => { dragKeys = null; $('games-list').classList.remove('dragging'); clearDrop(); },
    },
    caret,
    kind === 'folder' ? folderThumb(item) : thumb(item),
    el('div', { class: 'item-text' },
      el('div', { class: 'item-name', textContent: item.name }),
      el('div', { class: 'item-sub muted' },
        kind === 'folder' ? el('span', { class: 'tag', textContent: `Folder · ${countIn(item.path)}` }) : null,
        item.special ? el('span', { class: 'tag special', textContent: 'Special' }) : null,
        item.vr ? el('span', { class: 'tag vr', textContent: 'VR' }) : null,
        flat && item.folder ? el('span', { textContent: 'in ' + folderName(item.folder) }) : null,
        kind === 'game' ? catsOf(item.path).map((c) => el('span', { class: 'tag cat' + (c.blockedDefault ? ' blocked' : ''), textContent: catLabel(c) })) : null)));
    r.dataset.key = k;
    r.style.paddingLeft = 6 + depth * 20 + 'px';
    if (kind === 'folder' && item.color) r.style.borderLeft = `3px solid ${item.color}`;
    // Over a folder's middle: drop into it. Near the top or bottom edge: drop before or after the row.
    dropTarget(r, (e) => {
      const b = r.getBoundingClientRect();
      const y = (e.clientY - b.top) / b.height;
      if (kind === 'folder' && y > 0.25 && y < 0.75) return { into: item.path, cls: 'drop-into' };
      return { into: item.folder || '', ref: { kind, path: item.path }, after: y >= 0.5, cls: y >= 0.5 ? 'drop-after' : 'drop-before' };
    });
    return r;
  }

  function clearDrop() { document.querySelectorAll('.drop-into,.drop-before,.drop-after,.drop-top').forEach((x) => x.classList.remove('drop-into', 'drop-before', 'drop-after', 'drop-top')); }
  function dropTarget(node, where) {
    node.addEventListener('dragover', (e) => {
      if (!dragKeys) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const w = where(e);
      clearDrop();
      node.classList.add(w.cls || 'drop-top');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop-into', 'drop-before', 'drop-after', 'drop-top'));
    node.addEventListener('drop', (e) => {
      if (!dragKeys) return;
      e.preventDefault();
      const w = where(e);
      const items = dragKeys.map(parseKey);
      dragKeys = null; clearDrop(); $('games-list').classList.remove('dragging');
      if (w.ref && items.some((s) => s.kind === w.ref.kind && s.path === w.ref.path)) return;   // dropped on itself
      moveItems(items, w.into, w.ref, w.after);
    });
  }

  function toggleOpen(p) {
    openSet.has(p) ? openSet.delete(p) : openSet.add(p);
    saveOpen(); renderGames();
  }

  function clickRow(e, kind, path) {
    const k = keyOf(kind, path);
    if (e.ctrlKey || e.metaKey) {
      chosen.has(k) ? chosen.delete(k) : chosen.add(k);
      anchor = k;
      if (chosen.has(k)) selected = { kind, path };
      else { const last = [...chosen].pop(); selected = last ? parseKey(last) : null; }
    } else if (e.shiftKey && anchor && shownKeys.includes(anchor)) {
      const a = shownKeys.indexOf(anchor), b = shownKeys.indexOf(k);
      chosen = new Set(shownKeys.slice(Math.min(a, b), Math.max(a, b) + 1));
      selected = { kind, path };
    } else pickOnly(kind, path);
    renderGames(); renderEditor();
  }

  // Games whose address changes when something moves: their categories go with them.
  function pathPairs(oldBase, newBase) {
    return data.games.filter((g) => under(g.path, oldBase)).map((g) => [g.path, newBase + g.path.slice(oldBase.length)]);
  }
  async function moveCats(pairs) {
    if (!token() || !cats.length) return;
    let changed = false;
    for (const [from, to] of pairs) {
      if (from === to) continue;
      const ids = catsOf(from).map((c) => c.id);
      if (!ids.length) continue;
      await remote('/api/admin/game-categories', { method: 'PUT', body: JSON.stringify({ path: to, categoryIds: ids }) });
      await remote('/api/admin/game-categories', { method: 'PUT', body: JSON.stringify({ path: from, categoryIds: [] }) });
      changed = true;
    }
    if (changed) await loadCats();
  }

  // Moves games and folders into a folder ('' is the top), and puts them before or after "ref" if given.
  async function moveItems(items, into, ref, after) {
    items = items.filter((s) => findItem(s));
    // Something inside a folder that's moving too just goes with its folder.
    items = items.filter((s) => !items.some((o) => o.kind === 'folder' && o.path !== s.path && under(s.path, o.path)));
    if (items.some((s) => s.kind === 'folder' && under(into, s.path))) { toast('A folder can\'t go inside itself.', true); return; }
    const toMove = items.filter((s) => (findItem(s).folder || '') !== into);
    await busy(toMove.length ? `Moving ${toMove.length > 1 ? toMove.length + ' things' : findItem(toMove[0]).name}…` : 'Saving the order…', async () => {
      const newPath = new Map(items.map((s) => [keyOf(s.kind, s.path), s.path]));
      try {
        if (toMove.length) {
          let r, err;
          try { r = await local('games/move', { paths: toMove.map((s) => s.path), into }); } catch (e) { err = e; }
          // Work out each moved thing's old and new address (a versions folder moves whole, so compare from the end).
          const pairs = [];
          for (const [from, to] of Object.entries(r?.moved || {})) {
            const a = from.split('/'), b = to.split('/');
            while (a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1] && a.length > 1) { a.pop(); b.pop(); }
            pairs.push(...pathPairs(a.join('/'), b.join('/')));
            const s = toMove.find((x) => x.path === from);
            if (s) newPath.set(keyOf(s.kind, s.path), to);
            // An open folder stays open (with the open folders inside it) at its new address.
            if (s?.kind === 'folder') openSet = new Set([...openSet].map((p) => (under(p, from) ? to + p.slice(from.length) : p)));
          }
          saveOpen();
          await moveCats(pairs).catch((e) => toast('Moved, but categories didn\'t follow: ' + e.message, true));
          if (r) showOutput(r.output);
          if (err) throw err;
        }
        await loadGames();
        // The new order of the place they went, if they were dropped before or after something.
        if (ref) {
          const kinds = [...new Set(items.map((s) => s.kind))];
          for (const kind of kinds) {
            if (kind !== ref.kind) continue;
            const mine = items.filter((s) => s.kind === kind).map((s) => newPath.get(keyOf(s.kind, s.path)));
            const list = kidsOf(into)[kind === 'folder' ? 'folders' : 'games'].map((x) => x.path).filter((p) => !mine.includes(p));
            let i = list.indexOf(ref.path);
            if (i < 0) i = list.length; else if (after) i++;
            list.splice(i, 0, ...mine);
            await local('games/order', { kind, paths: list });
          }
          await loadGames();
        }
        chosen = new Set(items.map((s) => keyOf(s.kind, newPath.get(keyOf(s.kind, s.path)))));
        if (selected) { const np = newPath.get(keyOf(selected.kind, selected.path)); if (np) selected = { kind: selected.kind, path: np }; }
        if (into) reveal(into);
        renderGames(); renderEditor(); refreshChanges();
        toast(toMove.length ? `Moved to ${into ? folderName(into) : 'the top'}` : 'Order saved');
      } catch (e) { await loadGames().catch(() => {}); renderGames(); renderEditor(); toast(e.message, true); }
    });
  }

  // ---- right-click menu

  function closeMenu() { $('ctx')?.remove(); }
  document.addEventListener('click', (e) => { if (!e.target.closest('#ctx')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  window.addEventListener('blur', closeMenu);

  function openMenu(x, y) {
    closeMenu();
    const items = pickedItems();
    if (!items.length) return;
    const one = items.length === 1 ? items[0] : null;
    const it = one && findItem(one);
    const isFolder = one?.kind === 'folder';
    const mi = (label, fn, cls) => el('button', { class: 'mi' + (cls ? ' ' + cls : ''), textContent: label, onclick: () => { closeMenu(); fn(); } });
    const sep = () => el('div', { class: 'sep' });
    const m = el('div', { id: 'ctx', class: 'ctx' },
      one ? null : el('div', { class: 'ctx-head muted small', textContent: `${items.length} picked` }),
      isFolder ? mi(openSet.has(it.path) ? 'Close folder' : 'Open folder', () => toggleOpen(it.path)) : null,
      one ? mi('Rename…', () => renameItem(one)) : null,
      mi(one ? 'Move to…' : `Move ${items.length} to…`, () => moveTo(items)),
      mi('Put in a new folder…', () => newFolderWith(items)),
      isFolder ? mi('New folder inside…', () => newFolder(it.path)) : null,
      isFolder ? sep() : null,
      isFolder ? mi('Emoji…', () => {
        const v = prompt('An emoji for this folder (shows when it has no picture). Leave empty for none:', it.emoji || '');
        if (v !== null) saveItem(one, { emoji: v.trim() }, 'Emoji saved');
      }) : null,
      isFolder ? el('div', { class: 'swatches' },
        COLORS.map((c) => el('button', { class: 'sw' + (it.color === c ? ' on' : ''), title: c, style: `background:${c}`, onclick: () => { closeMenu(); saveItem(one, { color: c }, 'Color saved'); } })),
        el('button', { class: 'sw none', title: 'No color', textContent: '×', onclick: () => { closeMenu(); saveItem(one, { color: '' }, 'Color removed'); } })) : null,
      sep(),
      isFolder ? mi('Delete folder, keep what\'s in it', () => unfolder(it), 'danger') : null,
      one ? mi(isFolder ? 'Delete folder and everything in it' : 'Delete game', () => removeItem(it, isFolder), 'danger') : null,
      one ? null : mi('Clear picking', () => { chosen.clear(); renderGames(); renderEditor(); }),
    );
    document.body.append(m);
    const b = m.getBoundingClientRect();
    m.style.left = Math.min(x, innerWidth - b.width - 8) + 'px';
    m.style.top = Math.min(y, innerHeight - b.height - 8) + 'px';
  }

  async function saveItem(sel, patch, msg) {
    try {
      await local('game', { path: sel.path, folder: sel.kind === 'folder', ...patch });
      await loadGames(); renderGames(); renderEditor(); refreshChanges();
      if (msg) toast(msg);
    } catch (e) { toast(e.message, true); }
  }
  function renameItem(sel) {
    const it = findItem(sel);
    const v = prompt('New name (shown on the Games page):', it.name);
    if (v && v.trim() && v.trim() !== it.name) saveItem(sel, { name: v.trim() }, 'Renamed');
  }

  // A list of every folder, indented, for "Move to".
  function folderOptions(skip) {
    const out = [el('option', { value: '', textContent: 'Top of the Games page' })];
    const walk = (p, depth) => kidsOf(p).folders.forEach((f) => {
      if (skip.some((s) => under(f.path, s))) return;
      out.push(el('option', { value: f.path, textContent: '   '.repeat(depth + 1) + (f.emoji ? f.emoji + ' ' : '📁 ') + f.name }));
      walk(f.path, depth + 1);
    });
    walk('', 0);
    return out;
  }
  function moveTo(items) {
    const skip = items.filter((s) => s.kind === 'folder').map((s) => s.path);
    const sel = el('select', { class: 'wide-select' }, folderOptions(skip));
    const first = findItem(items[0]);
    sel.value = first?.folder || '';
    const d = el('dialog', {},
      el('form', { method: 'dialog' },
        el('h2', { textContent: items.length > 1 ? `Move ${items.length} things to` : `Move ${first.name} to` }),
        sel,
        el('div', { class: 'row end' }, el('button', { value: 'no', textContent: 'Cancel' }), el('button', { class: 'primary', value: 'ok', textContent: 'Move' }))));
    document.body.append(d);
    d.addEventListener('close', () => { if (d.returnValue === 'ok') moveItems(items, sel.value); d.remove(); });
    d.showModal();
  }

  async function newFolder(into, then) {
    const name = prompt('Name of the new folder (it shows as one tile on the Games page):');
    if (!name || !name.trim()) return null;
    return busy('Making the folder…', async () => {
      try {
        const r = await local('games/folder', { name: name.trim(), into, pick: false });
        showOutput(r.output);
        await loadGames();
        if (into) reveal(into);
        if (then) { await then(r.path); return r.path; }
        pickOnly('folder', r.path);
        renderGames(); renderEditor(); refreshChanges();
        toast('Folder made. Drag games onto it to put them in.');
        return r.path;
      } catch (e) { toast(e.message, true); return null; }
    });
  }
  function newFolderWith(items) {
    // The new folder goes where the first chosen thing is.
    const into = findItem(items[0])?.folder || '';
    newFolder(into, async (p) => { reveal(p); await moveItems(items, p); });
  }

  async function unfolder(f) {
    const n = countIn(f.path) + data.folders.filter((x) => x.folder && under(x.folder, f.path)).length;
    if (!confirm(`Delete the folder ${f.name}? Everything in it (${n} thing${n === 1 ? '' : 's'}) moves up to ${f.folder ? folderName(f.folder) : 'the top of the Games page'}. The empty folder goes to the Recycle Bin.`)) return;
    await busy('Moving things out of the folder…', async () => {
      const parent = f.folder || '';
      const pairs = data.games.filter((g) => under(g.path, f.path)).map((g) => [g.path, (parent ? parent + '/' : '') + g.path.slice(f.path.length + 1)]);
      try {
        const r = await local('games/unfolder', { path: f.path });
        openSet = new Set([...openSet].filter((p) => p !== f.path).map((p) => (under(p, f.path) ? (parent ? parent + '/' : '') + p.slice(f.path.length + 1) : p))); saveOpen();
        showOutput(r.output);
        await moveCats(pairs).catch((e) => toast('Done, but categories didn\'t follow: ' + e.message, true));
        chosen.clear(); selected = null;
        await loadGames(); renderGames(); renderEditor(); refreshChanges();
        toast('Folder deleted. What was in it moved up a level.');
      } catch (e) { toast(e.message, true); }
    });
  }

  async function saveGame(patch, msg) {
    if (selected) await saveItem(selected, patch, msg);
  }

  async function renderEditor() {
    const box = $('game-editor');
    const many = pickedItems();
    const field = (label, ...kids) => el('div', { class: 'field' }, el('div', { class: 'label', textContent: label }), ...kids);
    if (many.length > 1) {
      const skip = many.filter((s) => s.kind === 'folder').map((s) => s.path);
      const sel = el('select', {}, folderOptions(skip));
      sel.value = findItem(many[0]).folder || '';
      put(box,
        el('h2', { textContent: `${many.length} picked` }),
        el('p', { class: 'muted small', textContent: 'Ctrl+click picks or unpicks one, Shift+click picks a run. Drag any chosen row to move them all, or right-click for more.' }),
        el('div', { class: 'chosen-list' }, many.map((s) => { const it = findItem(s); return el('div', { class: 'row' }, s.kind === 'folder' ? folderThumb(it, 'thumb tiny') : thumb(it, 'thumb tiny'), el('span', { textContent: it.name })); })),
        field('Move them to', el('div', { class: 'row' }, sel, el('button', { class: 'primary', textContent: 'Move', onclick: () => moveItems(many, sel.value) }))),
        el('div', { class: 'row' },
          el('button', { textContent: 'Put them in a new folder…', onclick: () => newFolderWith(many) }),
          el('button', { textContent: 'Clear picking', onclick: () => { chosen.clear(); selected = null; renderGames(); renderEditor(); } })));
      return;
    }
    const g = findItem(selected);
    if (!g) {
      box.replaceChildren(el('div', { class: 'center-pad muted' },
        el('p', { textContent: 'Pick a game to change it.' }),
        el('p', { class: 'small', textContent: 'Drag games onto a folder to put them in it, or between rows to change the order. Ctrl+click or Shift+click to pick several. Right-click for more.' })));
      return;
    }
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
      if (isFolder && g.icon) pics.append(el('button', { class: 'small', textContent: 'No picture (use the emoji)', onclick: () => saveGame({ icon: '' }, 'Picture removed') }));
    }).catch((e) => { pics.textContent = e.message; });

    // Move into a game folder (not into itself or a folder inside it).
    const move = el('select', {}, folderOptions(isFolder ? [g.path] : []));
    move.value = g.folder || '';
    move.addEventListener('change', () => moveItems([{ kind: selected.kind, path: g.path }], move.value));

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

    let look = null;
    if (isFolder) {
      const emoji = el('input', { class: 'emoji', value: g.emoji || '', maxLength: 16, placeholder: '📁' });
      const saveEmoji = () => emoji.value.trim() !== (g.emoji || '') && saveGame({ emoji: emoji.value.trim() }, 'Emoji saved');
      emoji.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveEmoji(); });
      emoji.addEventListener('blur', saveEmoji);
      const custom = el('input', { type: 'color', value: g.color || '#8a8a96', title: 'Any color', onchange: (e) => saveGame({ color: e.target.value }, 'Color saved') });
      look = [
        field('Emoji', el('div', { class: 'row' }, emoji, el('span', { class: 'muted small', textContent: 'Shows on the tile when the folder has no picture.' }))),
        field('Color', el('div', { class: 'swatches' },
          COLORS.map((c) => el('button', { class: 'sw' + (g.color === c ? ' on' : ''), title: c, style: `background:${c}`, onclick: () => saveGame({ color: c }, 'Color saved') })),
          custom,
          el('button', { class: 'sw none' + (g.color ? '' : ' on'), title: 'No color', textContent: '×', onclick: () => saveGame({ color: '' }, 'Color removed') }))),
      ];
    }

    put(box,
      el('div', { class: 'ed-head' }, isFolder ? folderThumb(g, 'big') : thumb(g, 'big'), el('div', {},
        el('div', { class: 'muted small', textContent: isFolder ? `Game folder · ${countIn(g.path)} game${countIn(g.path) === 1 ? '' : 's'}` : 'Game' }),
        el('div', { class: 'path', textContent: 'Games/' + g.path }))),
      field('Name', el('div', { class: 'row' }, name, el('button', { textContent: 'Save', onclick: saveName }))),
      look,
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
      isFolder ? el('div', { class: 'row' },
        el('button', { textContent: 'New folder inside…', onclick: () => newFolder(g.path) })) : null,
      el('div', { class: 'row danger-row wrap' },
        isFolder ? el('button', { class: 'danger', textContent: 'Delete folder, keep what\'s in it', onclick: () => unfolder(g) }) : null,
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
        selected = null; chosen.clear();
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
      const g = data.games.find((x) => x.path === r.path) || data.games.find((x) => x.path.startsWith(r.path + '/'));
      if (g) { pickOnly('game', g.path); if (g.folder) reveal(g.folder); }
      renderGames(); renderEditor(); refreshChanges();
      toast((into ? `Game added to ${folderName(into)}` : 'Game added') + (r.link ? ' as a link' : ''));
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
        if (data.games.some((x) => x.path === r.path)) { pickOnly('game', r.path); if (into) reveal(into); }
        renderGames(); renderEditor(); refreshChanges();
        toast((into ? `Game added to ${folderName(into)}` : 'Game added') + (r.link ? ' as a link' : '') +
          (r.vrFound ? ' (found it\'s a VR game)' : r.vr ? ' as a VR game' : '') + '. Publish to put it online.');
      } catch (err) { $('gh-error').textContent = err.message; $('gh').showModal(); }
    });
  });

  $('add-folder').addEventListener('click', () => newFolder(intoFolder()));

  $('expand-all').addEventListener('click', () => {
    const all = openSet.size < data.folders.length;
    openSet = new Set(all ? data.folders.map((f) => f.path) : []);
    saveOpen(); renderGames();
    $('expand-all').textContent = all ? 'Close all' : 'Open all';
  });

  $('rescan').addEventListener('click', () => busy('Updating the games list…', async () => {
    try {
      const r = await local('games/scan', {});
      showOutput(r.output);
      await loadGames(); chosen = new Set([...chosen].filter((k) => findItem(parseKey(k)))); renderGames(); renderEditor(); refreshChanges();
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
