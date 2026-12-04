// Touch recorder (local testing only, not part of the app). Records every
// pointer event on the canvas (with coalesced samples) and the brush's state
// each frame, between Rec and Stop; Save downloads it as JSON.
(() => {
  'use strict';
  const style = document.createElement('style');
  style.textContent = `
    #recbar { position: fixed; top: max(14px, env(safe-area-inset-top)); left: max(14px, env(safe-area-inset-left)); z-index: 10; display: flex; gap: 10px; align-items: center; font: 15px system-ui, sans-serif; color: #ccc; }
    #recbar button { touch-action: manipulation; font: inherit; color: #ddd; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.25); border-radius: 22px; padding: 10px 16px; }
    #recbar button:disabled { opacity: .35; }
    #recbar button.on { background: #b3123a; color: #fff; border-color: #ff5a7a; }
    #recinfo { opacity: .8; font-variant-numeric: tabular-nums; }`;
  document.head.appendChild(style);
  const bar = document.createElement('div');
  bar.id = 'recbar';
  bar.innerHTML = '<button id="recbtn">● Rec</button><button id="dlbtn" disabled>⬇ Save</button><span id="recinfo"></span>';
  document.body.appendChild(bar);
  const recBtn = bar.querySelector('#recbtn'), dlBtn = bar.querySelector('#dlbtn'), info = bar.querySelector('#recinfo');
  // which build is running (set by build-recorder.sh), so a stale tab shows
  const build = window.__recBuild || '?';
  info.textContent = `build ${build}`;

  let rec = null, done = null, timer = 0;
  const r2 = (v) => Math.round(v * 100) / 100, r4 = (v) => Math.round(v * 10000) / 10000;
  const canvas = () => document.getElementById('c');
  const meta = () => {
    const c = canvas(), b = c.getBoundingClientRect();
    return { ua: navigator.userAgent, dpr: devicePixelRatio, screen: [screen.width, screen.height], inner: [innerWidth, innerHeight],
      canvasCss: [b.left, b.top, b.width, b.height], canvasPx: [c.width, c.height], maxTouchPoints: navigator.maxTouchPoints,
      date: new Date().toISOString(), href: location.href, build, perfStart: performance.now() };
  };

  const onEvent = (e) => {
    if (!rec || e.target !== canvas()) return;
    const row = { type: e.type.slice(7), id: e.pointerId, pt: e.pointerType, t: r2(e.timeStamp), x: r2(e.clientX), y: r2(e.clientY), w: r2(e.width), h: r2(e.height), p: r2(e.pressure) };
    if (e.type === 'pointermove' && e.getCoalescedEvents) {
      const co = e.getCoalescedEvents();
      if (co.length > 1) row.co = co.map((k) => [r2(k.timeStamp), r2(k.clientX), r2(k.clientY), r2(k.width), r2(k.height)]);
    }
    rec.events.push(row);
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
    window.addEventListener(type, onEvent, true);

  // Called by main.js once per finger per frame, after the brush is updated
  window.__brushLog = (p, o) => {
    if (!rec) return;
    rec.frames.push({ now: r2(performance.now()), t: r4(o.time), id: p.id, still: o.still ? 1 : 0, net: r4(o.net), dist: r4(o.dist),
      speed: r4(p.speed), calm: r4(p.calm || 0), sizeF: r4(p.sizeF), dwell: r4(p.dwell), bloom: r4(p.bloom), carry: r4(p.carry || 1),
      look: r4(p.look || 1), taper: r4(p.taper ?? -1), r: r4(p.r), wash: r4(o.washNow), contact: r4(p.contact),
      x: r4(o.lastPt[0]), y: r4(o.lastPt[1]), anchor: p.anchor ? [r4(p.anchor[0]), r4(p.anchor[1])] : null,
      segs: o.segs.map((s) => [r4(s[0]), r4(s[1])]) });
  };

  const show = () => {
    if (!rec) return;
    info.textContent = `${((performance.now() - rec.meta.perfStart) / 1000).toFixed(0)} s · ${rec.events.length} events`;
  };
  recBtn.addEventListener('click', () => {
    if (!rec) {
      rec = { meta: meta(), events: [], frames: [] };
      recBtn.textContent = '■ Stop'; recBtn.classList.add('on'); dlBtn.disabled = true;
      timer = setInterval(show, 250); show();
    } else {
      rec.meta.perfEnd = performance.now();
      done = rec; rec = null; clearInterval(timer);
      recBtn.textContent = '● Rec'; recBtn.classList.remove('on'); dlBtn.disabled = false;
      info.textContent = `${((done.meta.perfEnd - done.meta.perfStart) / 1000).toFixed(1)} s · ${done.events.length} events · ready to save`;
    }
  });
  dlBtn.addEventListener('click', () => {
    if (!done) return;
    const d = new Date(), pad = (n) => String(n).padStart(2, '0');
    const name = `nightbloom-touch-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(done)], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    info.textContent = `saved ${name}`;
  });
})();
