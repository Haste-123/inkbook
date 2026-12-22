'use strict';
/* =====================================================================
   Inkbook v45 — Syllabus.
   A subject's syllabus is a normal notebook marked `syl`, so it opens in the
   same reader: sharp PDF, search, highlighting and sync all just work.
   iPad: one row on Home. iPhone: its own tab.
   ===================================================================== */
Object.assign(ICONS, { syllabus: '<path d="M6 2h9l5 5v13a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z"/><path d="M14.5 2v5.5H20"/><path d="M8 12h1M12 12h4M8 16h1M12 16h4"/>' });
const SYL_ACCEPT = '.pdf,.docx,application/pdf,image/*';
const sylOf = fid => NBS.filter(n => n.syl && (n.folderId || '') === (fid || ''));
const sylList = () => NBS.filter(n => n.syl).sort((a, b) => sylName(a).localeCompare(sylName(b)) || a.title.localeCompare(b.title));
const sylName = n => folderById(n.folderId)?.name || n.title;
const sylColor = n => folderById(n.folderId)?.color || S.accent;
const sylSub = n => { const f = folderById(n.folderId); return f && n.title !== f.name + ' syllabus' ? n.title : ''; };

async function importSyllabus(files, folderId) {
  files = [...files || []]; if (!files.length) return;
  const f = folderById(folderId), title = f ? f.name + ' syllabus' : '', made = [], bad = [], imgs = [];
  showProgress('Adding the syllabus…');
  try {
    for (const x of files) {
      const k = kindOf(x.name) || (x.type.startsWith('image/') ? 'img' : null);
      if (k === 'img') { imgs.push(x); continue; }
      try { const nb = (k === 'pdf' || k === 'docx') && await fileToNotebook(x, k, folderId || '', files.length === 1 ? title : ''); nb ? made.push(nb) : bad.push(x.name); }
      catch (e) { console.error(e); bad.push(x.name); }
    }
    if (imgs.length) { const nb = makeNotebook({ title: title || 'Syllabus', folderId: folderId || '' }), ps = await photosToPages(imgs, nb); nb.pages = ps.map(p => p.id); nb.coverKey = ps[0]?.bgKey || null; made.push(nb); }
    for (const nb of made) { nb.syl = true; await db.put('notebooks', nb); }
  } finally { closeProgress(); }
  if (made.length) toast('Syllabus added', 1500);
  if (bad.length) toast(`Couldn’t read ${bad[0]}. Use a PDF, a Word file or photos.`, 4500);
  if (!E.nb) await showLibrary();
}
function addSyllabus(folderId) {
  let sel = folderId ?? (FOLDERS.find(f => !sylOf(f.id).length)?.id || '');
  const fs = [...FOLDERS].sort((a, b) => a.name.localeCompare(b.name)), chips = () => [...fs.map(f => [f.id, f.name, f.color]), ['', 'No subject', '']].map(([id, n, c]) => `<button class="chip${id === sel ? ' on' : ''}" data-sf="${esc(id)}">${c ? `<i class="sdot" style="--c:${esc(c)}"></i>` : ''}${esc(n)}</button>`).join('');
  const m = openModal(`<h2>Add a syllabus</h2><div class="field"><label class="lbl">Subject</label><div class="seg syl-chips">${chips()}</div></div>
    <button class="btn primary block" data-file>${icon('file')}Choose a PDF, Word file or photos</button>
    <button class="btn block syl-old" data-old>Use a notebook I already have</button>
    <div class="modal-actions"><button class="btn" data-close>Cancel</button></div>`, 'small');
  m.el.addEventListener('click', guard(async e => {
    const c = s => e.target.closest(s);
    if (c('[data-sf]')) { sel = c('[data-sf]').dataset.sf; $('.syl-chips', m.el).innerHTML = chips(); return; }
    if (c('[data-file]')) { const f = pickFiles(SYL_ACCEPT, true), to = sel; const files = await f; if (!files.length) return; m.close(); return importSyllabus(files, to); }   // the picker opens straight from the tap
    if (c('[data-old]')) {
      const l = NBS.filter(n => !n.syl).sort((a, b) => ((b.folderId || '') === sel) - ((a.folderId || '') === sel) || (b.updated || 0) - (a.updated || 0)); if (!l.length) return toast('No notebooks yet');
      const id = await menu('Which notebook?', l.map(n => ({ label: n.title, value: n.id, hint: folderById(n.folderId)?.name || '' }))); if (!id) return;
      m.close(); await setSyllabus(id, true); showLibrary();
    }
  }));
}
async function setSyllabus(id, on) {
  const nb = await db.get('notebooks', id); if (!nb) return;
  if (on) nb.syl = true; else delete nb.syl;
  await db.put('notebooks', nb); toast(on ? 'Added to Syllabus' : 'Removed from Syllabus. The notebook is still there.', 2200);
}
async function sylMenu(id) {
  const n = NBS.find(x => x.id === id); if (!n) return;
  const v = await menu(sylName(n), [{ label: 'Open', value: 'open' }, { label: 'Add another file', value: 'add' }, { label: 'Remove from Syllabus', value: 'off', hint: 'Keeps the notebook' }, { label: 'Delete', value: 'del', danger: true }]);
  if (v === 'open') return openNotebook(id);
  if (v === 'add') return addSyllabus(n.folderId || '');
  if (v === 'off') await setSyllabus(id, false);
  if (v === 'del') { if (!await confirmBox(`Delete “${n.title}”? This can’t be undone.`)) return; await deleteNotebook(n); }
  if (v) showLibrary();
}

// ---------- iPhone: the Syllabus tab ----------
function renderSyllabus(box) {
  const list = sylList(), none = FOLDERS.filter(f => !sylOf(f.id).length && (!f.parentId || !folderById(f.parentId))).sort((a, b) => a.name.localeCompare(b.name));
  box.innerHTML = `<div class="syl-page">
    ${list.map(n => `<div class="syl-row" data-syl="${n.id}" role="button" tabindex="0" style="--c:${esc(sylColor(n))}"><span class="syl-thumb" data-sthumb="${esc(n.thumbKey || n.coverKey || '')}">${icon('syllabus')}</span><span class="syl-t"><b>${esc(sylName(n))}</b><small>${esc(sylSub(n) || `${n.pages.length} page${n.pages.length === 1 ? '' : 's'}`)}</small></span><button class="icon-btn" data-smore title="More">${icon('more')}</button></div>`).join('')}
    ${!list.length ? `<div class="rem-empty">${icon('syllabus')}<b>No syllabus yet</b><span>Add each course’s syllabus once, and it’s one tap away here.</span></div>` : ''}
    ${none.length ? `<div class="td-sec">${list.length ? 'Not added yet' : 'Your subjects'}</div>${none.map(f => `<button class="syl-row add" data-sadd="${f.id}" style="--c:${esc(f.color)}"><span class="syl-thumb">${icon('plus')}</span><span class="syl-t"><b>${esc(f.name)}</b><small>Add a PDF, Word file or photos</small></span></button>`).join('')}` : ''}
    <button class="btn block" data-sany>${icon('plus')}Add a syllabus</button></div>`;
  fillSylThumbs(box);
  $('.syl-page', box).onclick = guard(async e => {
    const c = s => e.target.closest(s), row = c('[data-syl]');
    if (c('[data-smore]')) return sylMenu(row.dataset.syl);
    if (row) return openNotebook(row.dataset.syl);
    if (c('[data-sadd]')) { const id = c('[data-sadd]').dataset.sadd; return importSyllabus(await pickFiles(SYL_ACCEPT, true), id); }
    if (c('[data-sany]')) addSyllabus();
  });
}
async function fillSylThumbs(box) {
  for (const el of $$('[data-sthumb]', box)) { const b = el.dataset.sthumb && await db.get('blobs', el.dataset.sthumb); if (b instanceof Blob) { const u = URL.createObjectURL(b); coverUrls.push(u); el.style.backgroundImage = `url("${u}")`; el.classList.add('img'); } }
}

// ---------- iPad and computer: one row on Home ----------
function homeSyllabus(box) {
  const head = box.querySelector(':scope > h3.lib-sec'), list = sylList(); if (!head || isPhone() || (!list.length && !FOLDERS.length)) return;
  const sec = document.createElement('div'); sec.className = 'home-syl';
  sec.innerHTML = `<span class="hs-l">${icon('syllabus')}Syllabus</span>${list.map(n => `<button class="hs-chip" data-syl="${n.id}" style="--c:${esc(sylColor(n))}" title="${esc(n.title)}"><i></i>${esc(sylName(n))}</button>`).join('')}<button class="hs-chip add" data-sany title="Add a syllabus">${icon('plus')}${list.length ? '' : 'Add'}</button>`;
  head.before(sec);
  sec.onclick = e => { const b = e.target.closest('[data-syl]'); if (b) return guard(openNotebook)(b.dataset.syl); if (e.target.closest('[data-sany]')) addSyllabus(); };
  sec.oncontextmenu = e => { const b = e.target.closest('[data-syl]'); if (b) { e.preventDefault(); guard(sylMenu)(b.dataset.syl); } };
}
// inside a notebook (⋯ → Study): jump to this subject's syllabus, with the usual Back button
const nbSyllabus = () => E.nb?.folderId ? NBS.find(n => n.syl && n.folderId === E.nb.folderId && n.id !== E.nb.id) : null;
const openNbSyllabus = () => { const n = nbSyllabus(); if (n) return followLink({ to: { nb: n.id, page: n.pages[Math.min(n.lastPage || 0, n.pages.length - 1)] } }); };

function bootSyllabus() {
  const _rc = renderCrumbs;
  renderCrumbs = function () { if (LIB.view === 'syllabus' && !LIB.q.trim()) { $('#crumbs').innerHTML = '<span class="crumb cur">Syllabus</span>'; return; } return _rc(); };
  const _rlc = renderLibContent;
  renderLibContent = function () { if (LIB.view === 'syllabus') { updateTabbar(); return renderSyllabus($('#libContent')); } const r = _rlc(); if (LIB.view === 'home' && !LIB.q.trim()) homeSyllabus($('#libContent')); return r; };
  PHONE_VIEWS.syllabus = 'syllabus';
  const tb = $('#tabbar');
  tb.querySelector('[data-pv="planner"]').insertAdjacentHTML('beforebegin', `<button data-pv="syllabus">${icon('syllabus')}<span>Syllabus</span></button>`);
  tb.addEventListener('click', e => { if (!e.target.closest('[data-pv="syllabus"]')) return; e.stopImmediatePropagation(); LIB.view = 'syllabus'; LIB.folderId = null; LIB.q = ''; const s = $('#search'); if (s) s.value = ''; showLibrary(); }, true);
  matchMedia('(max-width: 640px)').addEventListener('change', () => { if (!isPhone() && LIB.view === 'syllabus') { LIB.view = 'home'; if (!$('#library').hidden) showLibrary(); } });
}
