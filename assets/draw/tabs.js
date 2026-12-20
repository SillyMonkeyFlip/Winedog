// WineDog Draw: browser-style tabs at the top of the Draw page (Drawing, Jelly Maker, Image Modifier, Scribble Challenge,
// and the live ones: Shared Canvas, Grapevine, Sniff It Out, Corkboard).
(() => {
  const W = (window.WDDraw = window.WDDraw || {});
  const ICON = {
    draw: '<path d="M19.5 3.2a1.9 1.9 0 0 1 2.7 2.7L13 15l-2.7-2.7z"/><path d="M9.5 13.5c-2.3-.2-4.2 1.2-4.5 3.6-.2 1.6-1 2.6-2.2 3.2 3.4 1.2 8.6.5 9.2-3.8z"/>',
    jelly: '<path d="M4 15.5C4 9.5 7.6 5 12 5s8 4.5 8 10.5c0 2.5-1.6 3.5-3.2 3.5-1.3 0-1.8-1-2.8-1s-1.5 1-2 1-1-1-2-1-1.5 1-2.8 1C5.6 19 4 18 4 15.5z"/><circle cx="9.5" cy="12" r=".9" fill="currentColor"/><circle cx="14.5" cy="12" r=".9" fill="currentColor"/>',
    imagemod: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    scribble: '<path d="M3 16c2-6 4-9 5.5-8.5S7 15 9 15.5s3.5-9 6-9-1 9.5 1.5 10 3-4 4.5-5"/>',
    together: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 14c2-4 4-5 5-3s3 1 5-2"/><circle cx="8" cy="21" r="1.2" fill="currentColor"/><circle cx="12" cy="21" r="1.2" fill="currentColor"/><circle cx="16" cy="21" r="1.2" fill="currentColor"/>',
    grapevine: '<path d="M4 5c4-2 7 1 10 0s4-2 6 0"/><circle cx="9" cy="10" r="2.2"/><circle cx="14" cy="10" r="2.2"/><circle cx="11.5" cy="14" r="2.2"/><circle cx="11.5" cy="18.5" r="2"/>',
    sniff: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5.5 5.5"/><path d="M8.5 9a2 2 0 1 1 2.6 1.9c-.6.2-.6.6-.6 1.1M10.5 13.6v.1"/>',
    cork: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h3v3H7zM14 13h3v3h-3zM10 13h2v2h-2z" fill="currentColor"/>',
  };
  const TABS = [
    { id: 'draw', title: 'Drawing', show: () => W.showEditor(), hide: () => W.hideEditor?.() },
    { id: 'jelly', title: 'Jelly Maker', show: (p) => W.Jelly?.show(p), hide: () => W.Jelly?.hide() },
    { id: 'imagemod', title: 'Image Modifier', show: (p) => W.ImageMod?.show(p), hide: () => W.ImageMod?.hide() },
    { id: 'scribble', title: 'Scribble Challenge', show: (p) => W.Scribble?.show(p), hide: () => W.Scribble?.hide() },
    { id: 'together', title: 'Shared Canvas', show: (p) => W.Together?.show(p), hide: () => W.Together?.hide() },
    { id: 'grapevine', title: 'Grapevine', show: (p) => W.Grapevine?.show(p), hide: () => W.Grapevine?.hide() },
    { id: 'sniff', title: 'Sniff It Out', show: (p) => W.Sniff?.show(p), hide: () => W.Sniff?.hide() },
    { id: 'cork', title: 'Corkboard', show: (p) => W.Cork?.show(p), hide: () => W.Cork?.hide() },
  ];
  let shell = false, current = null, visibleNow = false;
  let saved = 'draw';
  try { saved = localStorage.getItem('wd_draw_tab') || 'draw'; } catch {}
  if (!TABS.some((t) => t.id === saved)) saved = 'draw';

  function ensureShell() {
    if (shell) return;
    shell = true;
    const view = document.getElementById('view-draw');
    view.innerHTML = '';
    view.classList.add('dwt');
    const strip = document.createElement('div');
    strip.className = 'dwt-strip';
    strip.setAttribute('role', 'tablist');
    const panes = document.createElement('div');
    panes.className = 'dwt-panes';
    TABS.forEach((t, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dwt-tab';
      b.dataset.tab = t.id;
      b.setAttribute('role', 'tab');
      b.title = `${t.title} (Alt+${i + 1})`;
      b.innerHTML = `<svg class="dw-i" viewBox="0 0 24 24">${ICON[t.id]}</svg><span></span>`;
      b.querySelector('span').textContent = t.title;
      b.addEventListener('click', () => W.openTab(t.id));
      strip.append(b);
      const p = document.createElement('div');
      p.className = 'dwt-pane';
      p.id = 'dw-pane-' + t.id;
      p.hidden = true;
      panes.append(p);
      t.pane = p;
    });
    view.append(strip, panes);
  }

  W.openTab = (id) => {
    ensureShell();
    const t = TABS.find((x) => x.id === id) || TABS[0];
    if (current && current !== t) { try { current.hide(); } catch (e) { console.error(e); } current.pane.hidden = true; }
    current = t;
    t.pane.hidden = false;
    document.querySelectorAll('.dwt-tab').forEach((b) => {
      const on = b.dataset.tab === t.id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    try { localStorage.setItem('wd_draw_tab', t.id); } catch {}
    t.show(t.pane);
  };
  W.show = () => {
    ensureShell();
    visibleNow = true;
    W.openTab(current?.id || saved);
  };
  W.hide = () => {
    if (!visibleNow) return;
    visibleNow = false;
    current?.hide();
  };
  // Alt+1 to Alt+8 switch tabs.
  document.addEventListener('keydown', (e) => {
    const v = document.getElementById('view-draw');
    if (!v || v.hidden || !e.altKey || e.ctrlKey || e.metaKey || W.dialogOpen?.()) return;
    const n = Number(e.key);
    if (n >= 1 && n <= TABS.length) { e.preventDefault(); W.openTab(TABS[n - 1].id); }
  });

  // These scripts load after the page router, so if the Draw page is already open, start now.
  const early = document.getElementById('view-draw');
  if (early && !early.hidden) W.show();
})();
