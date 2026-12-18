// Runs inside each game page (added by sw.js). Lets the WineDog player mute the game,
// and lets the VR big screen (assets/vr.js) drive the game while the headset is in VR.
(() => {
  if (window.__wdHook) return;
  window.__wdHook = true;

  // Fill screen: a game ticked "Fill screen" in WineDog Panel (a fill.txt in its folder) opens with
  // the default Unity WebGL page's box, logo, title and footer hidden, and the game stretched over
  // the whole player. The player marks its frame with data-wd-fill. Works for the Unity 2020+ page
  // (#unity-container, #unity-canvas) and the older UnityLoader page (#gameContainer, .webgl-content).
  let fill = false;
  try { fill = window.frameElement?.dataset.wdFill === '1'; } catch {}
  if (fill) {
    const css = `
      html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important;
        overflow: hidden !important; background: #000 !important; }
      #unity-container, #gameContainer, .webgl-content {
        position: fixed !important; left: 0 !important; top: 0 !important; right: 0 !important; bottom: 0 !important;
        width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important;
        margin: 0 !important; padding: 0 !important; transform: none !important; border: 0 !important; background: #000 !important; }
      #unity-canvas, #unity-container canvas, #gameContainer canvas, .webgl-content canvas, body > canvas {
        position: absolute !important; left: 0 !important; top: 0 !important;
        width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important;
        margin: 0 !important; display: block !important; }
      #unity-footer, #unity-logo-title-footer, #unity-build-title, #unity-webgl-logo, #unity-fullscreen-button,
      .webgl-content .footer, .webgl-content .logo, .webgl-content .fullscreen, .webgl-content .title { display: none !important; }`;
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).append(style);
    // Unity sizes its picture from the canvas size when the window resizes, so give it a nudge as it loads.
    const nudge = () => window.dispatchEvent(new Event('resize'));
    const nudges = () => { nudge(); [500, 1500, 4000].forEach((t) => setTimeout(nudge, t)); };
    if (document.readyState === 'complete') nudges(); else window.addEventListener('load', nudges);
  }

  let muted = false;
  try { muted = !!window.top.__wdMuted; } catch {}

  // VR big screen (assets/vr.js). A game shown on the big screen sits in an iframe marked
  // data-wd-big. While the headset is in VR the browser stops normal animation frames, so
  // here the game's requestAnimationFrame is queued and the VR page runs it once per VR frame
  // (window.__wdFrame). Outside VR the browser's own frames are used as usual.
  let bigScreen = false;
  try {
    for (let w = window; w !== w.top; w = w.parent) {
      if (w.frameElement && w.frameElement.hasAttribute('data-wd-big')) { bigScreen = true; break; }
    }
  } catch {}
  if (bigScreen && window.requestAnimationFrame) {
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const inVR = () => { try { return !!window.top.__wdXR; } catch { return false; } };
    let queue = new Map();
    let nextId = 1;
    let nativeId = 0;
    const run = () => {
      nativeId = 0;
      const due = queue;
      queue = new Map();
      const t = performance.now();
      for (const cb of due.values()) {
        try { cb(t); } catch (e) { setTimeout(() => { throw e; }); }
      }
    };
    const kick = () => { if (!nativeId && queue.size && !inVR()) nativeId = nativeRaf(run); };
    window.requestAnimationFrame = (cb) => { const id = nextId++; queue.set(id, cb); kick(); return id; };
    window.cancelAnimationFrame = (id) => { queue.delete(id); };
    window.__wdFrame = () => { if (queue.size) run(); };
    window.__wdKick = kick;
    try { (window.top.__wdBigFrames ||= new Set()).add(window); } catch {}
    // Keep WebGL pictures readable after drawing, so the big screen can copy them.
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, attrs) {
      if (/webgl/i.test(type)) attrs = Object.assign({}, attrs, { preserveDrawingBuffer: true });
      return getContext.call(this, type, attrs);
    };
  }

  const masters = new Set();
  const mutedByUs = new Set();

  // Web Audio: route everything that goes to the speakers through one volume knob per context.
  const proto = window.AudioNode && AudioNode.prototype;
  if (proto && proto.connect) {
    const origConnect = proto.connect;
    const byCtx = new WeakMap();
    const master = (ctx) => {
      let g = byCtx.get(ctx);
      if (!g) {
        g = ctx.createGain();
        origConnect.call(g, ctx.destination);
        g.gain.value = muted ? 0 : 1;
        byCtx.set(ctx, g);
        masters.add(g);
      }
      return g;
    };
    proto.connect = function (dest, ...rest) {
      const ctx = this.context;
      const offline = window.OfflineAudioContext && ctx instanceof OfflineAudioContext;
      if (dest && ctx && dest === ctx.destination && !offline) {
        return origConnect.call(this, master(ctx), ...rest);
      }
      return origConnect.call(this, dest, ...rest);
    };
  }

  // <audio> and <video>
  const media = window.HTMLMediaElement && HTMLMediaElement.prototype;
  if (media && media.play) {
    const origPlay = media.play;
    media.play = function (...args) {
      if (muted && !this.muted) { this.muted = true; mutedByUs.add(this); }
      return origPlay.apply(this, args);
    };
  }

  function apply(m) {
    muted = m;
    for (const g of masters) {
      try { g.gain.setValueAtTime(m ? 0 : 1, g.context.currentTime); } catch { g.gain.value = m ? 0 : 1; }
    }
    if (m) {
      document.querySelectorAll('audio,video').forEach((el) => {
        if (!el.muted) { el.muted = true; mutedByUs.add(el); }
      });
    } else {
      mutedByUs.forEach((el) => { el.muted = false; });
      mutedByUs.clear();
    }
    // Pass it on to any frames inside the game.
    for (let i = 0; i < window.frames.length; i++) {
      try { window.frames[i].postMessage({ __wdMute: m }, '*'); } catch {}
    }
  }

  window.addEventListener('message', (e) => {
    if (e.data && typeof e.data.__wdMute === 'boolean') apply(e.data.__wdMute);
  });
})();
