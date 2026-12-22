'use strict';
/* =====================================================================
   Inkbook v19 — sync between devices through a private GitHub repository.
   Every folder, notebook, page and file is one file in the repo:
     f/<id>.json  folders      n/<id>.json  notebooks     p/<id>.json  pages
     m/<key>.json app data (planner, stickers, layouts)
     b/<key>.txt  pictures, PDF pages, recordings ("<type>\n<base64>")
   Each sync compares three versions of every file (this device, GitHub,
   and how it was at the last sync) and only moves what changed. If both
   sides changed the same page, this device's version wins.
   The key stays on this device (localStorage, never in backups).
   ===================================================================== */

Object.assign(ICONS, {
  cloud: '<path d="M7 18.5a4.5 4.5 0 01-.5-8.97A6 6 0 0118 8.5a4.5 4.5 0 01-.5 10H7z"/>',
  cloudok: '<path d="M7 18.5a4.5 4.5 0 01-.5-8.97A6 6 0 0118 8.5a4.5 4.5 0 01-.5 10H7z"/><path d="M9.5 13.5l2 2 3.5-4"/>',
  sync: '<path d="M20 11a8 8 0 00-14.3-4.9L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0014.3 4.9L20 16"/><path d="M20 21v-5h-5"/>',
});

const SY_KEY = 'inkbook.sync', SY_DIRTY = 'inkbook.syncdirty', SY_STATE = 'sync:state';
let SY = (() => { try { return JSON.parse(localStorage.getItem(SY_KEY) || 'null'); } catch { return null; } })();
const sySave = () => { try { SY ? localStorage.setItem(SY_KEY, JSON.stringify(SY)) : localStorage.removeItem(SY_KEY); } catch { } };
let syDirty = new Set((() => { try { return JSON.parse(localStorage.getItem(SY_DIRTY) || '[]'); } catch { return []; } })());
let syTaken = new Set();                                          // what the running sync is sending right now (still counts as unsent until it's done)
let syDirtyT = null;
const syDirtyNow = () => { clearTimeout(syDirtyT); try { localStorage.setItem(SY_DIRTY, JSON.stringify([...new Set([...syDirty, ...syTaken])])); } catch { } };
const syDirtySave = () => { clearTimeout(syDirtyT); syDirtyT = setTimeout(syDirtyNow, 300); };

// ---------- notice every change (the sync engine itself writes through raw*) ----------
const rawPut = db.put, rawDel = db.del;
const SYNCED = new Set(['notebooks', 'pages', 'folders', 'blobs']);
const skipKey = (n, k) => n === 'blobs' && typeof k === 'string' && k.startsWith('sync:');
// marked before and after saving: a sync running at that moment neither misses the change nor writes over it
const syMark = (n, key) => { syDirty.add(n + '|' + key); syDirtySave(); if (!syncing) syncSoon(); };
db.put = async (n, v, k) => { const key = k ?? v?.id, on = SYNCED.has(n) && key != null && !skipKey(n, key); if (on) syMark(n, key); const r = await rawPut(n, v, k); if (on) syMark(n, key); return r; };
db.del = async (n, k) => { const on = SYNCED.has(n) && !skipKey(n, k); if (on) syMark(n, k); const r = await rawDel(n, k); if (on) syMark(n, k); return r; };

// ---------- paths, hashing, encoding ----------
const PFX = { folders: 'f/', notebooks: 'n/', pages: 'p/' };
const enc = k => encodeURIComponent(k).replace(/\./g, '%2E');
function pathsFor(store, key) {          // a blob key may be stored either as data (m/) or as a file (b/)
  if (store === 'blobs') return ['m/' + enc(key) + '.json', 'b/' + enc(key) + '.txt'];
  return [PFX[store] + enc(key) + '.json'];
}
function fromPath(p) {
  const pre = p.slice(0, 2), name = decodeURIComponent(p.slice(2).replace(/\.(json|txt)$/, ''));
  const store = { 'f/': 'folders', 'n/': 'notebooks', 'p/': 'pages', 'm/': 'blobs', 'b/': 'blobs' }[pre];
  return store ? { store, key: name, bin: pre === 'b/' } : null;
}
const te = new TextEncoder();
async function gitSha(str) {
  const body = te.encode(str), head = te.encode(`blob ${body.length}\0`), all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const blobB64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = rej; r.readAsDataURL(b); });
async function b64Blob(type, b64) { return (await fetch(`data:${type || 'application/octet-stream'};base64,${b64}`)).blob(); }

// What this device has for one record: { path, sha, content() } or null
async function localEntry(store, key, state) {
  const v = await db.get(store, key); if (v == null) return null;
  if (store === 'blobs' && v instanceof Blob) {
    const path = 'b/' + enc(key) + '.txt', fp = `${v.size}|${v.type}`, c = state.bfp[key];
    const content = async () => (v.type || 'application/octet-stream') + '\n' + await blobB64(v);
    if (c && c.fp === fp) return { path, sha: c.sha, content, size: v.size };
    const sha = await gitSha(await content()); state.bfp[key] = { fp, sha };
    return { path, sha, content, size: v.size };
  }
  const s = JSON.stringify(v), path = store === 'blobs' ? 'm/' + enc(key) + '.json' : PFX[store] + enc(key) + '.json';
  // read again when it's sent, so a full check never holds every page in memory at once
  return { path, sha: await gitSha(s), size: s.length, content: async () => { const x = await db.get(store, key); return x == null ? null : JSON.stringify(x); } };
}

// ---------- GitHub ----------
async function gha(path, opt = {}, raw = false) {
  let r;
  try { r = await fetch(`https://api.github.com/repos/${SY.repo}${path}`, { ...opt, cache: 'no-store', signal: AbortSignal.timeout?.(raw ? 600000 : 60000 + (opt.body?.length || 0) / 20),
    headers: { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', Authorization: 'Bearer ' + SY.token, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } }); }
  catch (e) { throw Object.assign(new Error('couldn’t reach GitHub. It will try again by itself'), { net: true }); }   // weak Wi-Fi: not a problem to fix
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).message || ''; } catch { }
    if (r.status === 429 || r.status >= 500 || (r.status === 403 && (r.headers?.get?.('x-ratelimit-remaining') === '0' || /rate limit/i.test(msg)))) throw Object.assign(new Error('GitHub is busy right now. It will try again by itself'), { status: 429, net: true });
    const e = new Error(r.status === 401 ? 'the sync key is wrong or has expired' : r.status === 403 || r.status === 404 ? 'the key can’t open this repository (check it has Contents: Read and write)' : `GitHub said ${r.status}${msg ? ': ' + msg : ''}`);
    e.status = r.status; e.ghMsg = msg; throw e;
  }
  if (raw) return r.text();
  return r.status === 204 ? null : r.json();
}
// st: if GitHub is still exactly where this device left it, one small request is enough
async function remoteState(st = null) {
  let ref;
  try { ref = await gha('/git/ref/heads/' + SY.branch); }
  catch (e) { if (e.status === 409 || e.status === 404) return { head: null, tree: null, files: {} }; throw e; }
  const head = ref.object.sha;
  if (st?.tree && st.head === head) return { head, tree: st.tree, files: { ...st.base }, same: true };
  const c = await gha('/git/commits/' + head);
  const t = await gha(`/git/trees/${c.tree.sha}?recursive=1`);
  if (t.truncated) throw new Error('the repository has too many files to read at once');
  const files = {}; for (const e of t.tree) if (e.type === 'blob' && fromPath(e.path)) files[e.path] = e.sha;
  return { head, tree: c.tree.sha, files };
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }

// ---------- combining two versions of the same record ----------
// Ordered lists without ids (a notebook's page order, pen strokes, photo lists): keep what either side added,
// drop what either side removed, and keep the order.
function mergeSeq(b, l, r, keyOf) {
  const ks = a => { const n = new Map(); return a.map(x => { const k = keyOf(x), c = n.get(k) || 0; n.set(k, c + 1); return k + '#' + c; }); };
  const bk = ks(b), lk = ks(l), rk = ks(r), B = new Set(bk), L = new Set(lk), R = new Set(rk);
  const keep = k => !(B.has(k) && !(L.has(k) && R.has(k)));
  const common = a => a.filter(k => B.has(k) && L.has(k) && R.has(k)).join();
  const mine = common(lk) !== common(bk);                         // this device reordered it: its order wins, otherwise the other device's does
  const [ak, a, ok, o] = mine ? [lk, l, rk, r] : [rk, r, lk, l];
  const out = []; ak.forEach((k, i) => { if (keep(k)) out.push([k, a[i]]); });
  const at = new Map(ak.map(k => [k, 1])); let prev = null;
  ok.forEach((k, i) => {
    if (!keep(k)) return;
    if (!at.has(k)) { const j = prev == null ? -1 : out.findIndex(x => x[0] === prev); out.splice(j + 1, 0, [k, o[i]]); }
    prev = k;
  });
  return out.map(x => x[1]);
}
const isIds = a => Array.isArray(a) && a.every(x => typeof x === 'string');
const isInk = a => Array.isArray(a) && a.every(x => x && typeof x === 'object' && Array.isArray(x.p) && x.id == null);
// b = how it was at the last sync, l = this device, r = the other device.
// Lists of things with ids (tasks, exams…) are combined item by item, objects key by key;
// only when the very same field changed on both sides does this device's value win.
function merge3(b, l, r) {
  const S = JSON.stringify, isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  if (S(l) === S(r)) return l;
  if (S(l) === S(b)) return r;
  if (S(r) === S(b)) return l;
  if (l === undefined) return r;                                   // deleted on one side, edited on the other: keep the edit
  if (r === undefined) return l;
  const idList = a => Array.isArray(a) && a.every(x => isObj(x) && x.id != null);
  if (idList(l) && idList(r)) {
    const bm = new Map((idList(b) ? b : []).map(x => [x.id, x])), lm = new Map(l.map(x => [x.id, x])), rm = new Map(r.map(x => [x.id, x]));
    const out = [];
    for (const id of new Set([...l.map(x => x.id), ...r.map(x => x.id)])) {
      const bv = bm.get(id), lv = lm.get(id), rv = rm.get(id);
      if (bv && (!lv || !rv)) { const kept = lv || rv; if (S(kept) === S(bv)) continue; }   // deleted on one side and untouched on the other: stays deleted
      const v = merge3(bv, lv, rv); if (v !== undefined) out.push(v);
    }
    return out;
  }
  if (isIds(l) && isIds(r)) return mergeSeq(isIds(b) ? b : [], l, r, x => x);
  if (isInk(l) && isInk(r)) return mergeSeq(isInk(b) ? b : [], l, r, S);
  if (isObj(l) && isObj(r)) {
    const o = {}, bo = isObj(b) ? b : {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) { const v = merge3(bo[k], l[k], r[k]); if (v !== undefined) o[k] = v; }
    return o;
  }
  return l;
}

// ---------- the sync ----------
let syncing = false, syncAgain = false, syncT = null;
function syncSoon(ms = 8000) { if (!SY?.on) return; clearTimeout(syncT); const go = () => { if (globalThis.inkBusy?.(3000)) { syncT = setTimeout(go, 2000); return; } syncNow().catch(() => { }); }; syncT = setTimeout(go, ms); }
async function loadState() { return (await db.get('blobs', SY_STATE)) || { head: null, base: {}, bfp: {} }; }
const saveState = async st => { if (SY?.on) await rawPut('blobs', st, SY_STATE); };

// ---------- the notebook you have open ----------
const openBusy = () => !!E.nb && (inkBusy(1500) || dirty.size > 0 || isTyping());
// Changed here since this sync looked, or being edited right now? Then leave it: the next round combines both versions.
function heldBack(store, key) {
  if (syDirty.has(store + '|' + key)) return true;
  if (!E.nb) return false;
  if (store === 'notebooks' && key === E.nb.id) return openBusy();
  if (store !== 'pages' || !E.byId.has(key)) return false;
  const p = E.byId.get(key);
  return dirty.has(p) || active?.page === p || (isTyping() && !!E.els.get(key)?.contains(document.activeElement));
}
// Write one record that came from the other device. A page you have open is updated on screen too, in the same step,
// so what you write next goes on top of the new version instead of replacing it.
// Returns false if it had to be left for later.
let syShown = new Set();
async function putRemote(store, key, v) {
  if (store === 'notebooks' && E.nb?.id === key) return putOpenNb(v);
  const p = store === 'pages' && E.nb ? E.byId.get(key) : null;
  let resized = false;
  if (p) {
    resized = p.w !== v.w || p.h !== v.h;
    if (E.sel?.page === p) clearSelection();
    for (const k of Object.keys(p)) delete p[k];
    Object.assign(p, normPage(structuredClone(v)));
    E.undo = E.undo.filter(u => u.id !== key && !u.group?.some(g => g.id === key)); E.redo = E.redo.filter(u => u.id !== key && !u.group?.some(g => g.id === key)); updateUndoBtns();
    syShown.add('pages|' + key);
  }
  await (store === 'blobs' ? rawPut('blobs', v, key) : rawPut(store, v));
  if (p && E.byId.get(key) === p) { if (resized) layout(); refreshPage(p); }
  return true;
}
// The open notebook's page list, lessons and saved items changed on the other device: swap them in, staying where you are
async function putOpenNb(v) {
  const stored = new Map((await db.pagesOf(v.id)).map(p => [p.id, normPage(p)]));
  if (heldBack('notebooks', v.id)) return false;
  const nb = structuredClone(v); nb.sections ||= []; nb.items ||= [];
  const pages = nb.pages.map(id => E.byId.get(id) || stored.get(id)).filter(Boolean); if (!pages.length) return false;
  clearSelection(); closePopover();
  const cur = E.pages[currentIndex()]?.id, off = scroller.scrollTop - (E.els.get(cur)?.offsetTop || 0), left = scroller.scrollLeft;
  const same = pages.map(p => p.id).join() === E.pages.map(p => p.id).join() && JSON.stringify(nb.sections) === JSON.stringify(E.nb.sections);
  E.nb = nb; E.pages = pages; E.byId = new Map(pages.map(p => [p.id, p])); lastNbSaved = JSON.stringify(nb);
  await rawPut('notebooks', v);
  if (E.nb !== nb) return true;
  syShown.add('notebooks|' + nb.id); for (const p of pages) syShown.add('pages|' + p.id);
  $('#nbTitle').textContent = nb.title;
  if (!same) { buildPages(); scroller.scrollTop = (E.els.get(cur)?.offsetTop || 0) + off; scroller.scrollLeft = left; }
  updateInd(); if (S.sideOpen) renderEdSide();
  return true;
}
async function reloadOpenNb() {
  const pageId = E.pages[currentIndex()]?.id, top = scroller.scrollTop, left = scroller.scrollLeft, z = E.zoom, wasReading = reading;
  await openNotebook(E.nb.id, { pageId }); setReading(wasReading);
  if (z !== 1) { E.zoom = z; layout(); updateZoomLabel(); }
  scroller.scrollTop = top; scroller.scrollLeft = left;
}

async function syncNow({ full = false, progress = null } = {}) {
  if (!SY?.on) return false;
  if (syncing) { syncAgain = true; return false; }
  if (!navigator.onLine) { setSyncStatus('offline'); return false; }
  syncing = true; setSyncStatus('syncing');
  const say = (msg, f) => progress?.(msg, f);
  let changedLocal = new Set(), conflicts = 0, held = 0, sent = false; syShown = new Set();
  try {
    if (E.nb) { await flush(); await saveNb(); }
    const st = await loadState(), dirtyNow = [...syDirty];
    syTaken = new Set(dirtyNow); syDirty.clear();                  // anything changed from here on belongs to the next round
    say('Checking GitHub…', 0.02);
    const R = await remoteState(st.partial || st.held || full ? null : st);
    if (R.same && !dirtyNow.length) { Object.assign(SY, { last: Date.now(), err: '' }); sySave(); say('Done', 1); sent = true; return { down: 0, up: 0, conflicts: 0 }; }
    // this device
    const local = {};
    const first = !st.head && !Object.keys(st.base).length;
    if (full || first || st.partial) {
      if (!st.partial) { st.partial = true; await saveState(st); }     // until a full round finishes, the next one looks at everything again (e.g. the app was closed halfway)
      say('Looking at your notes…', 0.05);
      const recs = [];
      for (const s of ['folders', 'notebooks', 'pages']) for (const k of await db.keys(s)) recs.push([s, k]);
      for (const k of await db.keys('blobs')) if (!skipKey('blobs', k)) recs.push(['blobs', k]);
      await pool(recs, 4, async ([s, k]) => { const e = await localEntry(s, k, st); if (e) local[e.path] = e; });
    } else {
      for (const [p, sha] of Object.entries(st.base)) local[p] = { path: p, sha };
      for (const d of dirtyNow) {
        const i = d.indexOf('|'), s = d.slice(0, i), k = d.slice(i + 1);
        for (const p of pathsFor(s, k)) delete local[p];
        const e = await localEntry(s, k, st); if (e) local[e.path] = e;
      }
    }
    let refused = false;
    // decide what moves
    const up = [], down = [], delRemote = [], delLocal = [], merge = [];
    for (const p of new Set([...Object.keys(local), ...Object.keys(R.files), ...Object.keys(st.base)])) {
      const L = local[p]?.sha, Rm = R.files[p], B = st.base[p];
      if (L === Rm) { if (L) st.base[p] = L; else delete st.base[p]; continue; }
      if (L !== B && Rm === B) (L ? up : delRemote).push(p);
      else if (Rm !== B && L === B) (Rm ? down : delLocal).push(p);
      else if (L && Rm) { if (p.endsWith('.json')) merge.push(p); else { up.push(p); if (B) conflicts++; } }   // both changed: combine them (files: this device wins)
      else if (L) up.push(p); else down.push(p);                     // one side deleted, the other edited: keep the edit
    }
    // 0. both devices changed the same record (e.g. the planner): combine the two instead of dropping one
    const openP = E.nb ? PFX.notebooks + enc(E.nb.id) + '.json' : '';
    const mergeOne = async p => {
      const f = fromPath(p), get = sha => gha('/git/blobs/' + sha, {}, true).then(JSON.parse);
      const [bv, rv] = await Promise.all([st.base[p] ? get(st.base[p]).catch(() => undefined) : undefined, get(R.files[p])]);
      const lv = JSON.parse(await local[p].content() || 'null');
      if (lv == null || heldBack(f.store, f.key)) { held++; syDirty.add(f.store + '|' + f.key); return; }
      const mv = merge3(bv, lv, rv);
      if (f.store === 'pages') mv.rev = Math.max(lv.rev || 0, rv.rev || 0) + 1;     // the page is new to both: read its handwriting again
      if (!await putRemote(f.store, f.key, mv)) { held++; syDirty.add(f.store + '|' + f.key); return; }
      local[p] = { ...local[p], sha: await gitSha(JSON.stringify(mv)) };
      changedLocal.add(f.store + '|' + f.key);
      if (local[p].sha === R.files[p]) st.base[p] = R.files[p]; else up.push(p);
    };
    for (const p of merge) if (p !== openP) await mergeOne(p);
    // 1. bring GitHub's changes here (the open notebook itself last, once its pages are here)
    let done = 0; const totalDown = down.length + delLocal.length;
    const bring = async p => {
      const f = fromPath(p); if (heldBack(f.store, f.key)) { held++; return; }
      const t = await gha('/git/blobs/' + R.files[p], {}, true);
      const nl = t.indexOf('\n'), v = f.bin ? await b64Blob(t.slice(0, nl), t.slice(nl + 1)) : JSON.parse(t);
      if (heldBack(f.store, f.key)) { held++; return; }                              // you changed it while it was downloading
      if (!await putRemote(f.store, f.key, v)) { held++; return; }
      if (f.bin) st.bfp[f.key] = { fp: `${v.size}|${v.type}`, sha: R.files[p] };
      st.base[p] = R.files[p]; changedLocal.add(f.store + '|' + f.key);
      say(`Downloading ${++done} of ${totalDown}…`, 0.1 + 0.4 * done / Math.max(1, totalDown));
    };
    await pool(down.filter(p => p !== openP), 6, bring);
    if (merge.includes(openP)) await mergeOne(openP); else if (down.includes(openP)) await bring(openP);
    for (const p of delLocal) {
      const f = fromPath(p); if (heldBack(f.store, f.key)) { held++; continue; }
      // only remove it here if it isn't still stored under the other kind of path for the same key
      if (!(f.store === 'blobs' && pathsFor('blobs', f.key).some(q => q !== p && (local[q] || R.files[q])))) await rawDel(f.store, f.key);
      delete st.base[p]; changedLocal.add(f.store + '|' + f.key);
    }
    if (syShown.size) toast('☁️ Updated from your other device', 1800);
    st.held = held > 0;                                             // something was left for the next round: don't take the shortcut then
    if (down.length || delLocal.length || merge.length) await saveState(st);
    // 2. send this device's changes (several small commits, so a big first upload can resume)
    if (up.length || delRemote.length) {
      let head = R.head, tree = R.tree;
      if (!head) { // an empty repository needs a first commit before the Git API works
        await gha('/contents/README.md', { method: 'PUT', body: JSON.stringify({ message: 'Inkbook sync', content: btoa('Private notes synced by the Inkbook app. Please don\'t edit these files by hand.\n'), branch: SY.branch }) });
        const r2 = await remoteState(); head = r2.head; tree = r2.tree;
      }
      const jobs = [...up.map(p => ({ p })), ...delRemote.map(p => ({ p, del: true }))];
      let i = 0, count = 0;
      while (i < jobs.length) {
        const entries = [], paths = []; let bytes = 0;
        while (i < jobs.length && (bytes < 3e6 || !entries.length) && entries.length < 400) {
          const j = jobs[i++];
          if (j.del) { entries.push({ path: j.p, mode: '100644', type: 'blob', sha: null }); paths.push([j.p, null]); continue; }
          const e = local[j.p], c = await e.content(); if (c == null) continue;       // deleted meanwhile: the next round sends that
          if (!j.p.startsWith('b/')) e.sha = await gitSha(c);
          if (c.length > 2.5e6) { const b = await gha('/git/blobs', { method: 'POST', body: JSON.stringify({ content: c, encoding: 'utf-8' }) }); entries.push({ path: j.p, mode: '100644', type: 'blob', sha: b.sha }); }
          else entries.push({ path: j.p, mode: '100644', type: 'blob', content: c });
          paths.push([j.p, e.sha]); bytes += c.length;
        }
        if (!entries.length) continue;
        const t = await gha('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: tree, tree: entries }) });
        const cm = await gha('/git/commits', { method: 'POST', body: JSON.stringify({ message: `Inkbook: ${SY.device || 'device'} (${entries.length} change${entries.length > 1 ? 's' : ''})`, tree: t.sha, parents: [head] }) });
        try { await gha('/git/refs/heads/' + SY.branch, { method: 'PATCH', body: JSON.stringify({ sha: cm.sha, force: false }) }); }
        catch (e) { if (e.status === 422) { refused = syncAgain = true; break; } throw e; }   // another device synced meanwhile: go round again
        head = cm.sha; tree = t.sha;
        for (const [p, sha] of paths) { if (sha) st.base[p] = sha; else delete st.base[p]; }
        st.head = head; st.tree = tree; await saveState(st);
        count += entries.length; say(`Uploading ${count} of ${jobs.length}…`, 0.5 + 0.5 * count / jobs.length);
      }
      if (!refused) { st.head = head; st.tree = tree; }
    } else { st.head = R.head; st.tree = R.tree; }
    if (!refused) delete st.partial;
    await saveState(st);
    sent = !refused;                                                // refused by GitHub (another device synced first)? they stay on the list for the retry
    if (!SY) return false;
    Object.assign(SY, { last: Date.now(), err: '', conflicts: (SY.conflicts || 0) + conflicts }); sySave();
    say('Done', 1);
    return { down: down.length + delLocal.length, up: up.length + delRemote.length, conflicts };
  } catch (e) {
    console.warn('sync', e); if (!SY) return false;                 // turned off while it was running
    SY.err = e.net ? '' : e.message; sySave();
    if (e.status === 401 || e.status === 403 || e.status === 404) toast('☁️ Sync stopped: ' + e.message + '. Tap the cloud to fix it.', 6000);
    throw e;
  } finally {
    if (!SY) syDirty.clear(); else if (!sent) for (const d of syTaken) syDirty.add(d);
    syTaken = new Set(); if (SY) syDirtyNow();
    syncing = false; setSyncStatus();
    if (changedLocal.size) await afterRemoteChanges(changedLocal).catch(console.warn);
    if (syncAgain || held) { syncAgain = false; syncSoon(held ? 10000 : 1500); }
    else if (syDirty.size && SY?.on) syncSoon();   // something changed while this sync was running
  }
}
// Show what arrived from the other device
async function afterRemoteChanges(changed) {
  if ([...changed].some(c => c.startsWith('pages|'))) globalThis.resetSearchIndex?.();   // pages arrived from the other device
  FOLDERS = await db.all('folders');
  if (REF?.nb && changed.has('notebooks|' + REF.nb.id) && !(await db.get('notebooks', REF.nb.id))) closeSplit();   // the notebook beside yours was deleted on the other device
  if (changed.has('blobs|meta:planner')) { await loadPlan(); remBadges?.(); globalThis.calSyncSoon?.(1500); REM?.redraw?.(); }
  if (E.nb) {
    const nbId = E.nb.id;
    if (!(await db.get('notebooks', nbId)) && !openBusy()) { dirty.clear(); io?.disconnect(); pagesEl.innerHTML = ''; E.els.clear(); E.visible.clear(); E.undo = []; E.redo = []; E.pages = []; E.byId = new Map(); E.nb = null; showLibrary(); toast('This notebook was deleted on another device'); return; }
    // anything of this notebook that isn't on screen yet (e.g. you opened it while the sync was running)
    const touched = [...changed].some(c => !syShown.has(c) && (c === 'notebooks|' + nbId || (c.startsWith('pages|') && E.byId.has(c.slice(6)))));
    if (touched && !openBusy()) { await reloadOpenNb(); toast('☁️ Updated from your other device', 1800); }
    if (S.sideOpen) renderEdSide();
  } else refreshLibraryQuietly();
}
// never redraw the library under your fingers while you're typing in it
let libWaitT = null;
function refreshLibraryQuietly() {
  clearTimeout(libWaitT); if (E.nb || $('#library').hidden) return;
  if (isTyping() && document.activeElement.id !== 'search' && $('#library').contains(document.activeElement) && (document.activeElement.value ?? document.activeElement.textContent)) { libWaitT = setTimeout(refreshLibraryQuietly, 2500); return; }
  showLibrary();
}

// ---------- status ----------
function setSyncStatus(s) {
  setTimeout(() => globalThis.refreshStatusChips?.(), 0);
  const st = s || (!SY?.on ? 'off' : SY.err ? 'error' : navigator.onLine ? 'ok' : 'offline');
  for (const b of $$('.sync-btn')) {
    b.dataset.state = st;
    b.innerHTML = icon(st === 'ok' ? 'cloudok' : st === 'syncing' ? 'sync' : 'cloud') + (st === 'error' ? '<i class="sync-bang">!</i>' : '');
    b.title = { off: 'Sync is off: tap to set up', ok: 'Synced ' + agoText(SY?.last), syncing: 'Syncing…', error: 'Sync problem: tap for details', offline: 'Offline: will sync when you’re back online' }[st];
  }
  const side = $('#syncSide small'); if (side) side.textContent = st === 'off' ? 'Off' : st === 'syncing' ? 'Syncing…' : st === 'error' ? 'Problem' : st === 'offline' ? 'Offline' : agoText(SY?.last);
}

// ---------- screens ----------
function defaultDevice() { const ua = navigator.userAgent; return /iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1 ? 'iPad' : /Android/.test(ua) ? 'Android' : 'Computer'; }
async function syncMenu() {
  if (!SY?.on) return syncSetup();
  const v = await menu('Sync between devices', [
    { head: SY.err ? '⚠️ ' + SY.err : `On · last synced ${agoText(SY.last)} · ${SY.repo}` },
    { label: 'Sync now', value: 'now', icon: 'sync' },
    { label: 'Set up another device', value: 'code', icon: 'link', hint: 'Copies a code to paste into Inkbook on your iPhone' },
    ...(SY.err ? [{ label: 'Paste a new key', value: 'key', icon: 'edit' }] : []),
    { label: 'Check everything again', value: 'full', icon: 'search', hint: 'Compares every page, if something seems missing' },
    { label: 'Turn off sync on this device', value: 'off', icon: 'x', danger: true, hint: 'Your notes stay on this device and on GitHub' }]);
  if (v === 'now' || v === 'full') await runSyncWithProgress(v === 'full');
  if (v === 'code') return copySetupCode();
  if (v === 'key') return syncSetup(true);
  if (v === 'off' && await confirmBox('Stop syncing on this device? Nothing is deleted: your notes stay here and in your GitHub repository.', 'Turn off')) {
    SY = null; sySave(); await rawDel('blobs', SY_STATE); syDirty.clear(); localStorage.removeItem(SY_DIRTY); setSyncStatus(); toast('Sync is off on this device');
  }
}
async function runSyncWithProgress(full = false) {
  showProgress('Syncing…');
  try {
    const r = await syncNow({ full, progress: (m, f) => setProgress(m, f) });
    closeProgress();
    if (r) toast(r.up || r.down ? `☁️ Synced · ${r.up} sent, ${r.down} received${r.conflicts ? ` · ${r.conflicts} edited on both devices (kept this one)` : ''}` : '☁️ Everything is up to date', 3500);
  } catch (e) { closeProgress(); toast('⚠️ Sync failed: ' + e.message, 6000); }
}
async function copySetupCode() {
  const code = `inkbook-sync:${SY.repo}:${SY.token}`;
  openModal(`<h2>Set up another device</h2>
    <ol class="cs-list"><li>Tap <b>Copy setup code</b> below.</li><li>On your iPhone, open Inkbook → tap the <b>cloud</b> (top right) → <b>Paste setup code</b>.</li><li>If both devices use the same Apple ID, it pastes straight across (Universal Clipboard). Otherwise send it to yourself in Notes and copy it there.</li></ol>
    <p class="hint">⚠️ The code contains your sync key. Don't send it to anyone else, and delete the note afterwards if you used one.</p>
    <div class="modal-actions"><button class="btn" data-close>Close</button><button class="btn primary" data-copy>Copy setup code</button></div>`, 'small');
  $('.modal-back:last-child [data-copy]').onclick = async e => { try { await navigator.clipboard.writeText(code); e.target.textContent = 'Copied ✓'; } catch { promptText('Setup code', code); } };
}
function syncSetup(keyOnly = false) {
  return new Promise(res => {
    const tokUrl = 'https://github.com/settings/personal-access-tokens/new?name=Inkbook%20sync&description=Lets%20Inkbook%20sync%20my%20notes&expires_in=none&contents=write';
    const m = openModal(`<h2>${keyOnly ? 'New sync key' : 'Sync between your devices'}</h2>
      ${keyOnly ? '' : `<p class="msg">Your notes, planner and recordings are kept in a <b>private</b> GitHub repository that only you can see. Every device signed in to it stays up to date. It's free.</p>
      <div class="seg sy-mode"><button class="chip on" data-mode="new">First device</button><button class="chip" data-mode="code">I have a setup code</button></div>`}
      <div data-new>
        ${keyOnly ? '' : `<h3 class="cs-step">1 · Make the private repository</h3>
        <ol class="cs-list"><li>Tap <b>Create repository</b> and sign in to GitHub.</li><li>Keep the name <b>inkbook-data</b>, make sure <b>Private</b> is selected, then tap <b>Create repository</b>.</li></ol>
        <a class="btn" href="https://github.com/new?name=inkbook-data&visibility=private&description=My%20Inkbook%20notes%20(private)" target="_blank" rel="noopener">${icon('go')}Create repository</a>`}
        <h3 class="cs-step">${keyOnly ? '' : '2 · '}Make a key for that repository only</h3>
        <ol class="cs-list"><li>Tap <b>Create key</b>. Set <b>Expiration</b> to <b>No expiration</b>.</li>
          <li>Under <b>Repository access</b> choose <b>Only select repositories</b> → <b>inkbook-data</b>.</li>
          <li>Under <b>Permissions → Repository permissions</b>, set <b>Contents</b> to <b>Read and write</b>.</li>
          <li>Tap <b>Generate token</b>, copy it (starts with <b>github_pat_</b>) and paste it below.</li></ol>
        <a class="btn" href="${tokUrl}" target="_blank" rel="noopener">${icon('go')}Create key</a>
        <div class="field" style="margin-top:12px"><label class="lbl">Key</label><input type="password" data-tok placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
        ${keyOnly ? '' : `<div class="field"><label class="lbl">Repository name</label><input type="text" data-repo value="inkbook-data" autocapitalize="off" spellcheck="false"></div>`}
      </div>
      <div data-code hidden><p class="hint">On the device that's already syncing: cloud → <b>Set up another device</b> → <b>Copy setup code</b>. Then paste it here.</p>
        <div class="field"><input type="password" data-scode placeholder="inkbook-sync:…" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
        <button class="btn" data-pastecode>${icon('copy')}Paste</button></div>
      <p class="hint">The key can only reach that one repository. It stays on this device and isn't included in backups.</p>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Connect</button></div>`, 'small');
    let mode = 'new', ok = false;
    m.el.addEventListener('click', async e => {
      const b = e.target.closest('[data-mode]');
      if (b) { mode = b.dataset.mode; $$('[data-mode]', m.el).forEach(x => x.classList.toggle('on', x === b)); $('[data-new]', m.el).hidden = mode !== 'new'; $('[data-code]', m.el).hidden = mode !== 'code'; }
      if (e.target.closest('[data-pastecode]')) { try { $('[data-scode]', m.el).value = (await navigator.clipboard.readText()).trim(); } catch { toast('Long-press the box and tap Paste'); } }
    });
    $$('input', m.el).forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
    $('[data-ok]', m.el).onclick = guard(async () => {
      let token, repo;
      if (mode === 'code') {
        const c = $('[data-scode]', m.el).value.trim(), mt = c.match(/^inkbook-sync:([\w.-]+\/[\w.-]+):(\S+)$/);
        if (!mt) return toast('That doesn’t look like a setup code');
        repo = mt[1]; token = mt[2];
      } else {
        token = $('[data-tok]', m.el).value.trim(); if (!token) return toast('Paste the key first');
        repo = keyOnly ? SY.repo : ($('[data-repo]', m.el).value.trim() || 'inkbook-data');
      }
      const btn = $('[data-ok]', m.el); btn.disabled = true; btn.textContent = 'Connecting…';
      try {
        const H = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token };
        if (!repo.includes('/')) { const u = await fetch('https://api.github.com/user', { headers: H, cache: 'no-store' }); if (!u.ok) throw new Error(u.status === 401 ? 'the key is wrong or has expired' : 'GitHub said ' + u.status); repo = (await u.json()).login + '/' + repo; }
        const r = await fetch('https://api.github.com/repos/' + repo, { headers: H, cache: 'no-store' });
        if (r.status === 404) throw new Error(`can’t find “${repo}”. Check the name, and that the key was given access to it`);
        if (!r.ok) throw new Error(r.status === 401 ? 'the key is wrong or has expired' : 'GitHub said ' + r.status);
        const info = await r.json();
        if (!info.private) throw new Error('that repository is public. Make it private first (repository Settings → Danger Zone → Change visibility)');
        if (info.permissions && !info.permissions.push) throw new Error('the key can only read. Give it Contents: Read and write');
        SY = { on: true, repo, token, branch: info.default_branch || 'main', device: SY?.device || defaultDevice(), last: SY?.last || 0, err: '' }; sySave();
        ok = true; m.close();
      } catch (e) { btn.disabled = false; btn.textContent = 'Connect'; toast('⚠️ Couldn’t connect: ' + e.message, 7000); }
    });
    m.onClose = async () => {
      res(ok); if (!ok) return;
      setSyncStatus();
      await runSyncWithProgress(true);
      if (!keyOnly && !SY.err) openModal(`<h2>Sync is on ☁️</h2><p class="msg">This ${esc(SY.device)} now syncs by itself: when you open Inkbook, a few seconds after you change something, and when you switch away.</p>
        <p class="hint">To add your iPhone: tap the cloud → <b>Set up another device</b>.</p><div class="modal-actions"><button class="btn primary" data-close>Done</button></div>`, 'small');
    };
  });
}

// ---------- boot ----------
function bootSync() {
  const mk = () => { const b = document.createElement('button'); b.className = 'icon-btn sync-btn'; b.onclick = () => guard(syncMenu)(); return b; };
  const slot = cls => { const s = document.createElement('span'); s.className = 'st-slot ' + cls; return s; };
  $('#remLibBtn')?.before(slot('lib'), mk());
  $('.tb-right')?.prepend(slot('mini'));      // in a notebook: just the icon, tap for details
  const side = document.createElement('button'); side.id = 'syncSide'; side.innerHTML = `<span data-icon="cloud">${icon('cloud')}</span>Sync<small></small>`; side.onclick = () => guard(syncMenu)();
  $('#settingsBtn')?.before(side);
  setSyncStatus(); setInterval(() => setSyncStatus(syncing ? 'syncing' : undefined), 60000);
  // while Inkbook is open, check for changes from your other device every minute
  setInterval(() => { if (SY?.on && !document.hidden && !syncing && navigator.onLine && !globalThis.inkBusy?.(3000)) syncNow().catch(() => { }); }, 60000);
  addEventListener('online', () => { setSyncStatus(); syncSoon(1000); });
  addEventListener('offline', () => setSyncStatus());
  document.addEventListener('visibilitychange', () => { if (!SY?.on) return; if (document.hidden) { syDirtyNow(); if (syDirty.size) syncNow().catch(() => { }); } else syncSoon(800); });
  if (SY?.on) setTimeout(() => syncNow().catch(() => { }), 1500);
  // leaving a notebook is a good moment to send it
  const _leave = leaveNotebook;
  leaveNotebook = async function (...a) { const r = await _leave(...a); if (SY?.on && syDirty.size) syncSoon(1500); return r; };
}
