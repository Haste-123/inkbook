'use strict';
/* =====================================================================
   Inkbook v45 — sharp PDFs.
   An imported PDF keeps its original file. Each page still has a quick
   picture (for covers, scrolling and export); once you stop moving, the part
   on screen is drawn again from the PDF itself at full screen sharpness.
   ===================================================================== */
const PDF_KEEP_MAX = 30e6;                                         // bigger files keep only the pictures (storage and sync)
const SHARP = { docs: new Map(), tiles: new Map(), miss: new Map(), t: null, task: null, left: null, busy: false, again: false };

function sharpDoc(k) {
  let d = SHARP.docs.get(k); if (d) { SHARP.docs.delete(k); SHARP.docs.set(k, d); return d; }
  d = (async () => {
    const b = await db.get('blobs', k); if (!(b instanceof Blob)) throw new Error('not here yet');
    const lib = await loadPdfJs(); return lib.getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise;
  })();
  SHARP.docs.set(k, d); d.catch(() => { if (SHARP.docs.get(k) === d) SHARP.docs.delete(k); });
  while (SHARP.docs.size > 2) dropDoc(SHARP.docs.keys().next().value);
  return d;
}
function dropDoc(k) { const d = SHARP.docs.get(k); SHARP.docs.delete(k); d?.then(x => x.destroy()).catch(() => { }); }
function dropTile(id) { const t = SHARP.tiles.get(id); if (t) { t.c.width = t.c.height = 0; SHARP.tiles.delete(id); } }
const bgGeo = p => [p.bgX || 0, p.bgY || 0, p.bgW || p.w, p.bgH || p.h];
const tileFits = (t, p) => t && t.k === p.pdf.k && t.n === p.pdf.n && t.geo === bgGeo(p).join();

// called while a page is painted, right after its quick picture
function drawSharp(ctx, p, s) {
  const t = SHARP.tiles.get(p.id); if (!tileFits(t, p)) return;
  const f = s / t.s; ctx.drawImage(t.c, t.x * f, t.y * f, t.c.width * f, t.c.height * f);
}
function sharpSoon(ms = 160) { clearTimeout(SHARP.t); SHARP.t = setTimeout(() => sharpRun().catch(e => console.warn('sharp', e)), ms); }
// the part of a page to draw (in canvas pixels), or null when what's there is already sharp
function sharpNeed(p) {
  const el = E.els.get(p.id), s0 = el?._scale; if (!p.pdf || !s0 || !el._reg || (SHARP.miss.get(p.pdf.k) || 0) > Date.now()) return null;
  const [bx, by, bw, bh] = bgGeo(p); if (s0 <= 1400 / bw * 1.02) return null;     // zoomed out: the picture has enough detail
  const box = m => { const g = pageRegion(el, m); if (!g) return null; const u = E.unit; const b = [Math.max(g.x0 / u, bx), Math.max(g.y0 / u, by), Math.min(g.x1 / u, bx + bw), Math.min(g.y1 / u, by + bh)]; return b[2] - b[0] > 1 && b[3] - b[1] > 1 ? b : null; };
  const see = box(0), want = box(0.1); if (!see) return null;
  let s = s0; const area = (want[2] - want[0]) * (want[3] - want[1]) * s * s; if (area > 8e6) s *= Math.sqrt(8e6 / area);
  const t = SHARP.tiles.get(p.id), e = 2 / s;
  if (tileFits(t, p) && t.s >= s * 0.98 && t.s <= s * 1.6 && t.x / t.s <= see[0] + e && t.y / t.s <= see[1] + e && (t.x + t.c.width) / t.s >= see[2] - e && (t.y + t.c.height) / t.s >= see[3] - e) return null;
  const x = Math.floor(want[0] * s), y = Math.floor(want[1] * s);
  return { s, x, y, w: Math.ceil(want[2] * s) - x, h: Math.ceil(want[3] * s) - y };
}
async function sharpRun() {
  if (SHARP.busy) { SHARP.again = true; return; }
  if (!E.nb || E.nb === SHARP.left || document.hidden) return;
  for (const id of [...SHARP.tiles.keys()]) if (!E.visible.has(id)) dropTile(id);
  if (inkBusy(600) || pinch?.live) return sharpSoon(400);          // never compete with the pen or a pinch
  const mid = scroller.getBoundingClientRect().top + scroller.clientHeight / 2;
  const next = [...E.visible].map(id => E.byId.get(id)).filter(p => p?.pdf).map(p => { const r = E.els.get(p.id).getBoundingClientRect(); return [Math.max(0, r.top - mid, mid - r.bottom), p]; }).sort((a, b) => a[0] - b[0]);
  let p = null, n = null; for (const [, q] of next) { n = sharpNeed(q); if (n) { p = q; break; } }
  if (!p) return;
  SHARP.busy = true; const c = document.createElement('canvas'), ref = p.pdf, nb = E.nb, gone = () => E.nb !== nb || SHARP.left === nb; let ok = false;
  try {
    const pg = await (await sharpDoc(ref.k)).getPage(ref.n), [bx, by, bw] = bgGeo(p), geo = bgGeo(p).join(); if (gone()) return;
    c.width = n.w; c.height = n.h;
    const ctx = c.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, n.w, n.h);
    const w1 = pg.getViewport({ scale: 1 }).width;
    SHARP.task = pg.render({ canvasContext: ctx, viewport: pg.getViewport({ scale: bw * n.s / w1, offsetX: bx * n.s - n.x, offsetY: by * n.s - n.y }) });
    await SHARP.task.promise; SHARP.task = null;
    if (!gone() && E.byId.get(p.id) === p && E.visible.has(p.id)) { dropTile(p.id); SHARP.tiles.set(p.id, { k: ref.k, n: ref.n, geo, s: n.s, x: n.x, y: n.y, c }); ok = true; schedulePaint(p); }
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException' && !gone()) { console.warn('sharp', e?.message || e); SHARP.miss.set(ref.k, Date.now() + 30000); }   // e.g. the file is still syncing: try again later
  } finally {
    SHARP.busy = false; SHARP.task = null; if (!ok) c.width = c.height = 0;
    if (E.nb && E.nb !== SHARP.left) sharpSoon(SHARP.again || !ok ? 300 : 30); SHARP.again = false;       // the next page on screen, if any
  }
}

// an original file goes when no page uses it any more (copies of a notebook share it)
async function dropPdfs(pages) {
  const ks = new Set(pages.map(p => p.pdf?.k).filter(Boolean)); if (!ks.size) return;
  if (E.nb) for (const p of E.pages) ks.delete(p.pdf?.k);
  if (ks.size) for (const id of await db.keys('pages')) { const p = await db.get('pages', id); if (p?.pdf) ks.delete(p.pdf.k); if (!ks.size) return; }
  for (const k of ks) { dropDoc(k); await db.del('blobs', k); }
}

// ---------- PDFs imported before v45: pick the file again and its pages turn sharp ----------
const canSharpen = () => E.pages.some(p => p.bgKey && !p.pdf && (p.pdfWords || E.nb.imported));
async function sharpenFlow(file) {
  if (!file) return; if (file.size > PDF_KEEP_MAX) return toast('That PDF is larger than 30 MB, so it can’t be kept inside the notebook.', 4000);
  showProgress('Matching the pages…'); let pdf, n = 0; const key = 'pdf_' + uid();
  try {
    pdf = await (await loadPdfJs()).getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const todo = E.pages.filter(p => p.bgKey && !p.pdf), sig = ws => (ws || []).map(w => w.t).join(' ');
    // shrink step by step, so thin lines count the same in both pictures
    const tiny = src => {
      let c = src, w = src.width, h = src.height;
      for (;;) { const nw = Math.max(48, w >> 1), nh = Math.max(64, h >> 1), d = document.createElement('canvas'); d.width = nw; d.height = nh; const x = d.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, nw, nh); x.drawImage(c, 0, 0, nw, nh); if (c !== src) c.width = 0; c = d; w = nw; h = nh; if (w === 48 && h === 64) return x.getImageData(0, 0, 48, 64).data; }
    };
    const hits = [];
    for (let i = 1; i <= pdf.numPages && todo.length; i++) {
      setProgress(`Page ${i} of ${pdf.numPages}`, i / pdf.numPages);
      const pg = await pdf.getPage(i), v1 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 1400 / v1.width }), s = sig(await pdfWordsOf(pg, vp));
      const shape = p => Math.abs((p.bgH || p.h) / (p.bgW || p.w) - v1.height / v1.width) < 0.01;
      let j = -1;
      if (s) j = todo.findIndex(p => shape(p) && sig(p.pdfWords) === s);
      else {                                                       // a scanned page has no text: compare how it looks
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); await pg.render({ canvasContext: cx, viewport: vp }).promise;
        const a = tiny(c); let best = 5;
        for (const [k, p] of todo.entries()) {
          if (p.pdfWords || !shape(p)) continue;
          const im = await loadImg(p.bgKey); if (!im) continue; const b = tiny(im);
          let d = 0; for (let q = 0; q < a.length; q += 4) d += Math.abs(a[q + 1] - b[q + 1]); d /= a.length / 4; if (d < best) { best = d; j = k; }
        }
        c.width = 0;
      }
      if (j >= 0) hits.push([todo.splice(j, 1)[0], i]);
      pg.cleanup();
    }
    if (hits.length) {
      await db.put('blobs', new Blob([file], { type: 'application/pdf' }), key);
      for (const [p, i] of hits) { p.pdf = { k: key, n: i }; await db.put('pages', p); n++; }
    }
  } finally { closeProgress(); pdf?.destroy(); }
  toast(n ? `✨ ${n} page${n > 1 ? 's are' : ' is'} sharp now` : 'None of these pages match that PDF. Pick the same file you imported.', 4000); sharpSoon(50);
}

function bootSharp() {
  const _paint = paint;
  paint = function (p, how) { _paint(p, how); if (p?.pdf) sharpSoon(); };
  scroller.addEventListener('scroll', () => { if (E.nb && E.pages.some(p => p.pdf)) sharpSoon(); }, { passive: true });
  scroller.addEventListener('pointerdown', () => { SHARP.task?.cancel(); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && E.nb) sharpSoon(); });
  const _leave = globalThis.onLeaveNb;
  globalThis.onLeaveNb = async (...a) => { const r = await _leave?.(...a); SHARP.left = E.nb; clearTimeout(SHARP.t); SHARP.task?.cancel(); for (const id of [...SHARP.tiles.keys()]) dropTile(id); for (const k of [...SHARP.docs.keys()]) dropDoc(k); return r; };
}
