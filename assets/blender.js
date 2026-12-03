// WineDog Blender tab: real Blender (compiled to WebAssembly) lives at /blender/.
// It needs the whole browser tab to itself (its own headers and a big canvas), so this tab
// explains it and opens it. The Blender files themselves are in /blender/.
(() => {
  const ICON = '<svg viewBox="0 0 24 24"><path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z"/><path d="M3.5 7 12 11.5 20.5 7M12 11.5v10"/></svg>';

  function addTab() {
    if (document.querySelector('.rail .tab[data-tab="blender"]')) return;
    const a = document.createElement('a');
    a.className = 'tab';
    a.href = '#blender';
    a.dataset.tab = 'blender';
    a.innerHTML = ICON + '<span>Blender</span>';
    const after = document.querySelector('.rail .tab[data-tab="draw"]');
    if (after) after.after(a);
    else document.querySelector('.rail .rail-spacer')?.before(a);
  }

  function addView() {
    if (document.getElementById('view-blender')) return;
    const v = document.createElement('main');
    v.className = 'view';
    v.id = 'view-blender';
    v.hidden = true;
    v.dataset.extra = '';
    v.dataset.tab = 'blender';
    const gpu = !!navigator.gpu;
    v.innerHTML = `
      <div class="settings-wrap">
        <h1>Blender</h1>
        <p class="muted settings-note">The real Blender 3D app, running in your browser. Model, sculpt, animate and render, just like the desktop version.</p>
        <section class="panel">
          <h2>Open Blender</h2>
          <p class="muted small">Blender opens in its own tab so it gets the whole screen. The first time it downloads about 60 MB, then it starts faster.</p>
          <p class="row wrap-row">
            <button type="button" class="primary small" id="blender-open">Open Blender</button>
            <button type="button" class="small" id="blender-here">Open in this tab</button>
          </p>
          <p class="error small" ${gpu ? 'hidden' : ''}>This browser doesn't have WebGPU, which Blender needs. Use a recent Chrome or Edge.</p>
        </section>
        <section class="panel">
          <h2>Good to know</h2>
          <p class="muted small">Works best in Chrome or Edge on a computer or Chromebook. Phones are too small and usually too slow.</p>
          <p class="muted small">This is an early test build of Blender (5.3 alpha), so some things may be missing or crash. Save your work often with File, Save.</p>
          <p class="muted small">Blender in the browser by <a href="https://github.com/heyputer/blender-wasm" target="_blank" rel="noreferrer">Puter</a>. Blender is free software from <a href="https://www.blender.org" target="_blank" rel="noreferrer">blender.org</a> (GPL).</p>
        </section>
      </div>`;
    v.querySelector('#blender-open').addEventListener('click', () => {
      const w = window.open('/blender/', '_blank');
      if (w) w.opener = null; else location.href = '/blender/';
    });
    v.querySelector('#blender-here').addEventListener('click', () => { location.href = '/blender/'; });
    const draw = document.getElementById('view-draw');
    (draw || document.querySelector('.app .view:last-of-type')).after(v);
  }

  addTab();
  addView();
  window.WDExtraViews = window.WDExtraViews || {};
  window.WDExtraViews.blender = { id: 'view-blender' };
})();
