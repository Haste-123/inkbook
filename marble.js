'use strict';
/* =====================================================================
   Inkbook v46 — Marble Drop: a small game on a picture of the page.
   Loaded only when it's opened (⋯ → Study). It works on its own copy of
   the page and never touches the notebook; closing it frees everything.
   While the marble rolls only one small element moves, and nothing at
   all runs while you draw or think.
   ===================================================================== */
const MB_LEVELS = { easy: ['Easy', 3], medium: ['Medium', 2.1], hard: ['Hard', 1.5] };
let mbOpen = null;

async function marbleDrop(page) {
  if (mbOpen) return;
  mbOpen = {};
  try { await flush(); await preloadPage(page); mbStart(page); }
  catch (e) { mbOpen = null; document.querySelector('.mb')?.remove(); throw e; }
}
function mbStart(page) {
  const W = page.w, H = page.h, mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ---------- the page as a playing field ----------
  // How big is the writing? The marble is a fraction of that, so it fits between words and through gaps.
  const hs = [...page.strokes.map(s => { const b = bbox(s); return b[3] - b[1]; }).filter(h => h > 4 && h < 90), ...page.texts.map(t => (t.s || 17) * .6)].sort((a, b) => a - b);
  const letter = hs.length > 5 ? hs[Math.floor(hs.length * .6)] : page.bgKey ? W / 95 : 16, r = clamp(letter * .16, W * .0022, W * .0045);
  const sc = Math.min(2, Math.sqrt(4e6 / (W * H))), MW = Math.round(W * sc), MH = Math.round(H * sc), rm = r * sc;
  const mask = (() => {
    const c = mk(MW, MH), x = c.getContext('2d', { willReadFrequently: true });
    renderPage(x, { ...page, template: 'blank' }, sc, { texts: true, sync: true });      // ruled lines and grids aren't walls
    // ink is whatever stands out from its surroundings, so dark paper, slides and photos work too
    const k = 14, s = mk(Math.max(2, Math.ceil(MW / k)), Math.max(2, Math.ceil(MH / k))), sx = s.getContext('2d'); sx.imageSmoothingQuality = 'high'; sx.drawImage(c, 0, 0, s.width, s.height);
    const b = mk(MW, MH), bx = b.getContext('2d', { willReadFrequently: true }); bx.imageSmoothingQuality = 'high'; bx.drawImage(s, 0, 0, MW, MH);
    const A = x.getImageData(0, 0, MW, MH).data, B = bx.getImageData(0, 0, MW, MH).data, m = new Uint8Array(MW * MH);
    for (let i = 0, j = 0; i < m.length; i++, j += 4) m[i] = Math.abs(A[j] - B[j]) + Math.abs(A[j + 1] - B[j + 1]) + Math.abs(A[j + 2] - B[j + 2]) > 100 ? 1 : 0;
    c.width = b.width = s.width = 0;
    // a printed line right across the page would be a floor nobody can pass
    for (let y = 0; y < MH; y++) { let run = 0; for (let i = 0; i <= MW; i++) { if (i < MW && m[y * MW + i]) run++; else { if (run > MW * .4) m.fill(0, y * MW + i - run, y * MW + i); run = 0; } } }
    return m;
  })();

  // ---------- levels ----------
  // A coarse map of where the marble fits. Falling is free, going sideways needs ink: the cheapest way down tells how much
  // ink a level needs, so every level can be won and a harder one simply has less to spare.
  const cell = Math.max(2, Math.round(rm * 1.5)), GW = Math.floor(MW / cell), GH = Math.floor(MH / cell), free = new Uint8Array(GW * GH);
  { const o = Math.ceil(rm * .6); for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) { const x0 = Math.max(0, gx * cell - o), x1 = Math.min(MW, (gx + 1) * cell + o), y0 = Math.max(0, gy * cell - o), y1 = Math.min(MH, (gy + 1) * cell + o); let n = 0; for (let y = y0; y < y1 && !n; y++) for (let x = x0; x < x1; x++) if (mask[y * MW + x]) { n = 1; break; } free[gy * GW + gx] = n ? 0 : 1; } }
  function costFrom(gx, gy) {                                      // row by row downwards; a ramp goes at most 4 across for 1 down
    const D = new Float32Array(GW * GH).fill(1e9); D[gy * GW + gx] = 0;
    for (let y = gy; y < GH; y++) {
      const o = y * GW, up = o - GW;
      for (let x = 0; x < GW; x++) {
        if (!free[o + x]) { D[o + x] = 1e9; continue; }
        if (y > gy) for (let d = -4; d <= 4; d++) {
          const q = x + d; if (q < 0 || q >= GW || D[up + q] >= 1e9) continue;
          let clear = true; for (let i = 1; i < Math.abs(d) && clear; i++) { const v = x + Math.sign(d) * i; if (!free[o + v] && !free[up + v]) clear = false; }
          if (clear) D[o + x] = Math.min(D[o + x], D[up + q] + (d ? Math.hypot(d, 1) : 0));
        }
      }
    }
    return D;
  }
  const S0 = { level: 'easy', inf: false, start: null, cup: null, max: 1, ramps: [], tool: 'draw' };
  const rnd = a => a[Math.floor(Math.random() * a.length)];
  function newLevel() {
    const top = Math.min(GH - 2, Math.ceil(H * .012 * sc / cell)), opts = [], cw = { easy: .11, medium: .08, hard: .06 }[S0.level] * W, ch = cw * .55, half = Math.ceil(cw / 2 * sc / cell);
    for (let i = 0; i < 5; i++) {
      const gx = Math.round(GW * (.08 + .84 * Math.random())); let gy = top; while (gy < GH / 3 && !free[gy * GW + gx]) gy++;
      if (!free[gy * GW + gx]) continue;
      const D = costFrom(gx, gy);
      for (let j = 0; j < 14; j++) {
        const low = S0.level !== 'hard' || j % 2, cx = Math.round(half + 1 + (GW - 2 * half - 3) * Math.random());
        const cy = low ? GH - 1 - Math.ceil(ch * sc / cell) : Math.round(GH * (.55 + .35 * Math.random()));
        const d = D[cy * GW + cx]; if (d >= 1e9) continue;
        if (!low) { let bad = false; for (let y = cy - 2; y < Math.min(GH, cy + ch * sc / cell) && !bad; y++) for (let x = cx - half; x <= cx + half; x++) if (!free[y * GW + x]) { bad = true; break; } if (bad) continue; }   // a cup in the middle needs an empty spot
        const need = d * cell / sc; if (need < W * .15) continue;
        opts.push({ need, start: [(gx + .5) * cell / sc, (gy + .5) * cell / sc], cup: [(cx + .5) * cell / sc - cw / 2, cy * cell / sc, cw, ch] });
      }
    }
    opts.sort((a, b) => a.need - b.need);
    const n = opts.length, third = { easy: [0, .34], medium: [.33, .67], hard: [.66, 1] }[S0.level], part = opts.slice(Math.floor(n * third[0]), Math.max(Math.floor(n * third[0]) + 1, Math.ceil(n * third[1])));
    const L = part.length ? rnd(part) : { need: W, start: [W * .1, r * 2], cup: [W * .8, H - ch - 4, cw, ch] };   // a completely full page: still playable
    S0.start = L.start; S0.cup = L.cup; S0.need = L.need + W * .05; S0.max = L.need * MB_LEVELS[S0.level][1] + W * .12; S0.ramps = [];
  }

  // ---------- screen ----------
  const el = document.createElement('div'); el.className = 'mb'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Marble Drop');
  el.innerHTML = `<div class="mb-top"><button class="icon-btn" data-x aria-label="Close">${icon('x')}</button><b>Marble Drop</b><span class="seg" data-lv>${segHtml(Object.entries(MB_LEVELS).map(([k, v]) => [k, v[0]]), S0.level)}</span>
      <span class="mb-ink"><i></i><small></small></span><button class="chip" data-inf aria-pressed="false">∞ Ink</button></div>
    <div class="mb-stage"><div class="mb-page"><canvas data-pg></canvas><canvas data-rp></canvas><div class="mb-ball"><i></i></div></div></div>
    <div class="mb-msg" aria-live="polite"></div>
    <div class="mb-bar"><button class="chip" data-undo>Undo</button><button class="chip" data-erase>Eraser</button><button class="chip" data-clear>Clear</button><button class="chip" data-new>New level</button><button class="btn primary" data-go>Drop</button></div>`;
  document.body.append(el);
  const q = s => el.querySelector(s), stage = q('.mb-stage'), pg = q('.mb-page'), cP = q('[data-pg]'), cR = q('[data-rp]'), ball = q('.mb-ball'), msg = q('.mb-msg'), go = q('[data-go]');
  const vis = Math.min(2.2, Math.sqrt(4e6 / (W * H)));
  for (const c of [cP, cR]) { c.width = Math.round(W * vis); c.height = Math.round(H * vis); }
  renderPage(cP.getContext('2d'), page, vis, { texts: true, sync: true });
  const g = cR.getContext('2d');
  let V = { k: 1, x: 0, y: 0 }, fit = 1, raf = 0, on = false, b = null, cur = null, last = 0, acc = 0, sticky = false;
  const place = () => { pg.style.transform = `translate(${V.x}px,${V.y}px) scale(${V.k})`; el.style.setProperty('--mbs', Math.max(1, 5 / (r * V.k))); el.style.setProperty('--mbc', Math.max(1, 2.4 / (r * V.k))); };
  const keepIn = () => { const R = stage.getBoundingClientRect(), w = W * V.k, h = H * V.k; V.x = w < R.width ? (R.width - w) / 2 : clamp(V.x, R.width - w, 0); V.y = h < R.height ? (R.height - h) / 2 : clamp(V.y, R.height - h, 0); };
  const fitView = () => { const R = stage.getBoundingClientRect(); fit = Math.min((R.width - 16) / W, (R.height - 8) / H); V = { k: fit, x: 0, y: 0 }; keepIn(); place(); };
  const zoomAt = (f, cx, cy) => { const k = clamp(V.k * f, fit, fit * 6); V.x = cx - (cx - V.x) * k / V.k; V.y = cy - (cy - V.y) * k / V.k; V.k = k; keepIn(); place(); };
  pg.style.width = W + 'px'; pg.style.height = H + 'px'; ball.style.setProperty('--r', r + 'px');
  const lenOf = a => { let n = 0; for (let i = 1; i < a.length; i++) n += Math.hypot(a[i][0] - a[i - 1][0], a[i][1] - a[i - 1][1]); return n; };
  const used = () => S0.ramps.reduce((n, a) => n + lenOf(a), 0) + (cur ? lenOf(cur) : 0);
  const TH = Math.max(W * .0034, r * .8), say = (t, cls = '') => { msg.textContent = t; msg.className = 'mb-msg ' + cls; };
  function ink() { const f = S0.inf ? 1 : clamp(1 - used() / S0.max, 0, 1); q('.mb-ink i').style.transform = `scaleX(${f})`; q('.mb-ink small').textContent = S0.inf ? 'No limit' : `Ink ${Math.round(f * 100)}%`; q('.mb-ink').classList.toggle('low', !S0.inf && f < .15); }
  function draw() {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cR.width, cR.height); g.setTransform(vis, 0, 0, vis, 0, 0); g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = '#e8590c'; g.lineWidth = TH; for (const a of cur ? [...S0.ramps, cur] : S0.ramps) { g.beginPath(); a.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); }
    const [x, y, w, h] = S0.cup; g.fillStyle = 'rgba(48,164,108,.18)'; g.strokeStyle = '#30a46c'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w * .1, y + h); g.lineTo(x + w * .9, y + h); g.lineTo(x + w, y); g.fill(); g.stroke();
    const [sx, sy] = S0.start; g.strokeStyle = 'rgba(91,108,255,.55)'; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.beginPath(); g.arc(sx, sy, 9, 0, 7); g.stroke(); g.setLineDash([]);
    ink();
  }
  const putBall = (x, y) => { ball.style.transform = `translate(${x}px,${y}px)`; };
  const rest = () => { on = false; cancelAnimationFrame(raf); raf = 0; b = null; go.textContent = 'Drop'; putBall(...S0.start); };

  // ---------- the marble ----------
  let segs = [], disc = [];
  { const R = Math.ceil(rm); for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y <= rm * rm) disc.push(x, y); }
  const [G, BOUNCE] = [H * .85, 1.3];
  function step(dt) {
    b.vy += G * dt; b.t += dt;
    const sp = Math.hypot(b.vx, b.vy), lim = H * 1.1; if (sp > lim) { b.vx *= lim / sp; b.vy *= lim / sp; }
    const n = Math.max(1, Math.ceil(Math.min(sp, lim) * dt / (r * .5))), h = dt / n;
    for (let k = 0; k < n; k++) {
      b.x += b.vx * h; b.y += b.vy * h;
      const mx = Math.round(b.x * sc), my = Math.round(b.y * sc); let nx = 0, ny = 0;
      for (let i = 0; i < disc.length; i += 2) { const x = mx + disc[i], y = my + disc[i + 1]; if (x >= 0 && y >= 0 && x < MW && y < MH && mask[y * MW + x]) { nx -= disc[i]; ny -= disc[i + 1]; } }
      const l = Math.hypot(nx, ny); if (l > .01) hit(nx / l, ny / l, r * .12);
      for (const s of segs) {
        if (b.x < s[4] || b.x > s[6] || b.y < s[5] || b.y > s[7]) continue;
        const c = s[2] - s[0], d = s[3] - s[1], u = clamp(((b.x - s[0]) * c + (b.y - s[1]) * d) / (c * c + d * d || 1), 0, 1), e = b.x - s[0] - u * c, f = b.y - s[1] - u * d, z = Math.hypot(e, f), R = r + TH / 2;
        if (z > 0 && z < R) hit(e / z, f / z, R - z);
      }
      if (b.x < r) { b.x = r; b.vx = Math.abs(b.vx) * .4; } else if (b.x > W - r) { b.x = W - r; b.vx = -Math.abs(b.vx) * .4; }
      const [x, y, w, ch] = S0.cup; if (b.x > x && b.x < x + w && b.y > y + ch * .25 && b.y < y + ch) return end('win');
      if (b.y > H + r * 3) return end('out');
    }
    if (Math.hypot(b.x - b.px, b.y - b.py) > r * .8) { b.px = b.x; b.py = b.y; b.still = 0; } else b.still += dt;
    if (b.still > 1.1 || b.t > 40) end('stuck');
  }
  function hit(nx, ny, d) { const v = b.vx * nx + b.vy * ny; if (v < 0) { const e = v < -H * .06 ? BOUNCE : 1; b.vx -= e * v * nx; b.vy -= e * v * ny; } b.x += nx * d; b.y += ny * d; }
  function end(why) {
    on = false; go.textContent = 'Drop again'; sticky = true;
    if (why === 'win') { const f = used() / S0.max, n = used() / S0.need, s = n < 1.25 ? 3 : n < 1.7 ? 2 : 1; say(S0.inf ? 'In the cup! Turn off ∞ Ink to play for stars.' : `In the cup!  ${'★'.repeat(s)}${'☆'.repeat(3 - s)}  ${Math.round((1 - f) * 100)}% ink left`, 'win'); }
    else say(why === 'out' ? 'Missed the cup. Your ramps are still there.' : 'Stuck! Cover that spot with ink and try again.');
  }
  function frame(t) {
    if (!on) { raf = 0; return; }
    acc = Math.min(.05, acc + Math.max(0, t - last) / 1000); last = t;
    while (acc >= 1 / 120 && on) { step(1 / 120); acc -= 1 / 120; }
    putBall(b.x, b.y); raf = on ? requestAnimationFrame(frame) : 0;
  }
  function drop() {
    if (on) { rest(); say('Draw ramps with your ink, then tap Drop.'); return; }
    cur = null; segs = []; const m = r + TH;
    for (const a of S0.ramps) for (let i = 1; i < a.length; i++) { const [x0, y0] = a[i - 1], [x1, y1] = a[i]; segs.push([x0, y0, x1, y1, Math.min(x0, x1) - m, Math.min(y0, y1) - m, Math.max(x0, x1) + m, Math.max(y0, y1) + m]); }
    b = { x: S0.start[0], y: S0.start[1], vx: 0, vy: 0, t: 0, still: 0, px: 0, py: 0 }; on = true; sticky = false; acc = 0; last = performance.now(); fitView(); go.textContent = 'Stop'; say(''); raf = requestAnimationFrame(frame);
  }

  // ---------- drawing, erasing, zooming ----------
  const pts = new Map(); let pinch = null, pen = false, rub = false, rq = 0;
  const redraw = () => { if (!rq) rq = requestAnimationFrame(() => { rq = 0; if (mbOpen) draw(); }); };
  const at = e => { const R = stage.getBoundingClientRect(); return [(e.clientX - R.left - V.x) / V.k, (e.clientY - R.top - V.y) / V.k]; };
  const rubAt = ([x, y]) => { const n = S0.ramps.length, R = 10 / V.k + TH; S0.ramps = S0.ramps.filter(a => !a.some((p, i) => i && segDist(x, y, a[i - 1][0], a[i - 1][1], p[0], p[1]) < R)); if (S0.ramps.length !== n) redraw(); };
  const add = p => {
    const l = cur.at(-1), d = Math.hypot(p[0] - l[0], p[1] - l[1]); if (d < 2) return;
    const left = S0.inf ? 1e9 : S0.max - used(); if (left <= 0) return;
    const f = Math.min(1, left / d); cur.push([l[0] + (p[0] - l[0]) * f, l[1] + (p[1] - l[1]) * f]); redraw(); if (f < 1) say('Out of ink. Erase something to get it back.');
  };
  const finish = keep => { if (cur) { if (keep && cur.length > 1) S0.ramps.push(cur); cur = null; redraw(); } rub = false; };
  stage.addEventListener('pointerdown', e => {
    if (on) return; e.preventDefault(); if (e.pointerType === 'pen') pen = true;
    if (e.pointerType === 'touch') { pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { finish(false); const [m, n] = [...pts.values()]; pinch = { d: Math.hypot(m[0] - n[0], m[1] - n[1]), x: (m[0] + n[0]) / 2, y: (m[1] + n[1]) / 2 }; return; } if (pen || pts.size > 2) return; }   // once you use the Pencil, a resting hand doesn't draw
    try { stage.setPointerCapture(e.pointerId); } catch { }
    if (sticky) { sticky = false; rest(); say(''); }
    if (S0.tool === 'erase') { rub = true; rubAt(at(e)); } else { cur = [at(e)]; cur.id = e.pointerId; }
  });
  stage.addEventListener('pointermove', e => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pts.size === 2) { const [m, n] = [...pts.values()], d = Math.hypot(m[0] - n[0], m[1] - n[1]), x = (m[0] + n[0]) / 2, y = (m[1] + n[1]) / 2, R = stage.getBoundingClientRect(); V.x += x - pinch.x; V.y += y - pinch.y; zoomAt(d / (pinch.d || 1), x - R.left, y - R.top); pinch = { d, x, y }; return; }
    if (rub) rubAt(at(e)); else if (cur && cur.id === e.pointerId) add(at(e));
  });
  const up = e => { pts.delete(e.pointerId); if (pinch) { if (!pts.size) pinch = null; return; } if (cur ? cur.id === e.pointerId : rub) finish(true); };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', e => { e.preventDefault(); if (on) return; const R = stage.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * .0015), e.clientX - R.left, e.clientY - R.top); }, { passive: false });

  // ---------- buttons ----------
  const tool = t => { S0.tool = t; q('[data-erase]').classList.toggle('on', t === 'erase'); };
  const start = () => { newLevel(); tool('draw'); rest(); sticky = false; fitView(); draw(); say('Get the marble into the green cup. Draw ramps, then tap Drop.'); };
  const change = f => () => { if (on || sticky) { sticky = false; rest(); say(''); } f(); draw(); };
  wireSeg(q('[data-lv]'), v => { S0.level = v; start(); });
  q('[data-undo]').onclick = change(() => S0.ramps.pop()); q('[data-clear]').onclick = change(() => { S0.ramps = []; });
  q('[data-erase]').onclick = () => tool(S0.tool === 'erase' ? 'draw' : 'erase'); q('[data-new]').onclick = start; go.onclick = drop;
  q('[data-inf]').onclick = e => { S0.inf = !S0.inf; e.currentTarget.classList.toggle('on', S0.inf); e.currentTarget.setAttribute('aria-pressed', S0.inf); draw(); };
  const key = e => { e.stopPropagation(); if (e.key === 'Escape') close(); else if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); drop(); } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); q('[data-undo]').click(); } };
  const hide = () => { if (document.hidden && on) { rest(); say('Paused. Tap Drop to go again.'); } };
  const size = () => fitView();
  function close() {
    on = false; cancelAnimationFrame(raf); cancelAnimationFrame(rq); removeEventListener('keydown', key, true); document.removeEventListener('visibilitychange', hide); removeEventListener('resize', size);
    cP.width = cR.width = 0; el.remove(); segs = []; S0.ramps = []; mbOpen = null;
  }
  q('[data-x]').onclick = close;
  addEventListener('keydown', key, true); document.addEventListener('visibilitychange', hide); addEventListener('resize', size);
  mbOpen = { S: S0, close, drop, step, draw, get b() { return b; }, get on() { return on; }, get view() { return V; }, stop() { cancelAnimationFrame(raf); raf = 0; }, r, W, H, mask, MW, MH, costFrom };
  start();
}
