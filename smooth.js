'use strict';
/* =====================================================================
   Inkbook v50 — smooth zooming and fast scrolling on full notebooks.
   While you're not doing anything, a small picture of each page near you is
   made ready. It sits under the page's ink, so pages that slide into view
   show at once instead of white, and are sharpened one by one afterwards.
   ===================================================================== */
const MINI = { m: new Map(), t: null, busy: false, scrolled: 0 };
const miniReach = () => isPhone() ? 4 : 7;
const miniSig = p => [p.rev || 0, p.strokes.length, p.images.length, p.w, p.h, p.paperColor, p.template, p.bgKey, p.bgX, p.bgY, p.bgW, p.bgH].join();
function miniOf(p) { const m = MINI.m.get(p.id); return m && m.p === p && m.strokes === p.strokes && m.sig === miniSig(p) ? m : null; }
function miniDrop(id) { const m = MINI.m.get(id); if (!m) return; m.c.remove(); m.c.width = m.c.height = 0; MINI.m.delete(id); }
function miniCheck(p) { if (p && MINI.m.has(p.id) && !miniOf(p)) { miniDrop(p.id); miniSoon(900); } }      // the page changed: never show an old picture of it
function miniSoon(ms = 300) { clearTimeout(MINI.t); MINI.t = setTimeout(() => miniRun().catch(e => console.warn('mini', e)), ms); }
async function miniRun() {
  if (MINI.busy || !E.nb || !E.pages.length || document.hidden) return;
  if (inkBusy(900) || pinch || paintQ.size || E.moving || performance.now() - MINI.scrolled < 250) return miniSoon(400);
  const cur = currentIndex(), n = miniReach();
  for (const id of [...MINI.m.keys()]) { const i = E.pages.findIndex(p => p.id === id); if (i < 0 || Math.abs(i - cur) > n + 3) miniDrop(id); }
  let p = null; for (let d = 0; d <= n && !p; d++) p = [E.pages[cur + d], E.pages[cur - d]].find(q => q && !miniOf(q));
  if (!p) return;
  MINI.busy = true; const nb = E.nb;
  try {
    const sig = miniSig(p), strokes = p.strokes; await preloadPage(p);
    if (E.nb === nb && E.byId.get(p.id) === p && miniSig(p) === sig && !pinch && !inkBusy(300)) {
      const s = Math.min(0.5, 520 / p.w, 900 / p.h), c = document.createElement('canvas'); c.className = 'mini';
      c.width = Math.max(1, Math.round(p.w * s)); c.height = Math.max(1, Math.round(p.h * s));
      renderPage(c.getContext('2d', { alpha: false }), p, s, { sync: true });
      miniDrop(p.id); MINI.m.set(p.id, { c, p, strokes, sig, s }); E.els.get(p.id)?.prepend(c);
    }
  } finally { MINI.busy = false; }
  if (E.nb === nb) miniSoon(90);
}
function bootSmooth() {
  // zoomed far out, the small picture is already sharp enough: use it instead of drawing every stroke
  const _render = renderPage;
  renderPage = function (ctx, p, s, o = {}) {
    const m = o.view && !o.skip && !o.skipImg && !o.texts && !globalThis.PLAY_DIM && miniOf(p);
    if (!m || s > m.s * 0.8) return _render(ctx, p, s, o);
    ctx.setTransform(1, 0, 0, 1, -(o.ox || 0) * s, -(o.oy || 0) * s); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(m.c, 0, 0, p.w * s, p.h * s);
  };
  const _dirty = markDirty; markDirty = function (p) { const r = _dirty(p); miniCheck(p); return r; };
  const _refresh = refreshPage; refreshPage = function (p) { miniCheck(p); return _refresh(p); };
  const _build = buildPages;
  buildPages = function () { _build(); for (const [id, m] of [...MINI.m]) { const p = E.byId.get(id); if (p && miniOf(p)) E.els.get(id)?.prepend(m.c); else miniDrop(id); } miniSoon(700); };
  const _close = closeNotebook;
  closeNotebook = async function () { cancelPinch(); try { return await _close(); } finally { if (!E.nb) { clearTimeout(MINI.t); for (const id of [...MINI.m.keys()]) miniDrop(id); } } };
  scroller.addEventListener('scroll', () => { MINI.scrolled = performance.now(); miniSoon(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && E.nb) miniSoon(); });
}
