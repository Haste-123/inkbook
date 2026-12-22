'use strict';
/* =====================================================================
   Inkbook v48 — select several things at once: Board notes, tasks and
   notebooks. Tap to pick, Select all, then delete (or tick off tasks).
   Only what you can see on screen is ever selected.
   ===================================================================== */
const PICK_KINDS = {
  notes: { sel: '[data-note]', id: e => e.dataset.note, one: 'note', many: 'notes', del: async ids => {
    await loadPlan(); const gone = notesOf().filter(n => ids.has(n.id)); PLAN.notes = notesOf().filter(n => !ids.has(n.id)); await savePlan();
    for (const k of gone.flatMap(n => n.imgs || [])) await db.del('blobs', k);
    return gone.length;
  } },
  tasks: { sel: '[data-task]', id: e => e.dataset.task, one: 'task', many: 'tasks', del: async ids => {
    await loadPlan(); const gone = PLAN.tasks.filter(t => ids.has(t.id)); PLAN.tasks = PLAN.tasks.filter(t => !ids.has(t.id)); await savePlan();
    for (const k of gone.flatMap(t => t.imgs || [])) await db.del('blobs', k);
    return gone.length;
  } },
  nbs: { sel: '[data-id]', id: e => e.dataset.id, one: 'notebook', many: 'notebooks', del: async ids => {
    const list = (await db.all('notebooks')).filter(n => ids.has(n.id)); if (list.length > 2) showProgress('Deleting…');
    try { for (const [i, n] of list.entries()) { setProgress(`${i + 1} of ${list.length}`, i / list.length); await deleteNotebook(n); } } finally { closeProgress(); }
    return list.length;
  } },
};
let PICK = null;
const pickPlace = () => [LIB.view, LIB.folderId, LIB.q].join('|');

// root: the box holding the list. redraw: draws the list again. inside: put the bar in this box (the Reminders panel) instead of the bottom of the screen
function pickStart(kind, root, redraw, { first = null, inside = null } = {}) {
  pickEnd();
  const K = PICK_KINDS[kind], ids = new Set(first ? [first] : []), place = pickPlace();
  const items = () => $$(K.sel, root).filter(e => !e.closest('details:not([open])'));
  const shown = () => new Set(items().map(K.id)), chosen = () => { const s = shown(); return new Set([...ids].filter(i => s.has(i))); };
  const bar = document.createElement('div'); bar.className = 'pick-bar' + (inside ? ' inside' : ''); bar.setAttribute('role', 'toolbar');
  bar.innerHTML = `<b aria-live="polite"></b><span></span><button class="chip" data-pall></button>${kind === 'tasks' ? '<button class="chip" data-pdone>Mark done</button>' : ''}<button class="chip danger" data-pdel>${icon('trash')}Delete</button><button class="btn small primary" data-px>Finish</button>`;
  (inside || document.body).appendChild(bar);
  root.classList.add('picking'); if (!inside) document.body.classList.add('pick-on');
  const paintPicks = () => {
    const c = chosen(), n = shown().size;
    for (const e of $$(K.sel, root)) { const on = c.has(K.id(e)); if (e.classList.contains('picked') !== on) e.classList.toggle('picked', on); }
    $('b', bar).textContent = c.size ? `${c.size} selected` : `Tap ${K.many} to select`;
    $('[data-pall]', bar).textContent = n && c.size === n ? 'Select none' : 'Select all'; $('[data-pall]', bar).disabled = !n;
    for (const b of $$('[data-pdel], [data-pdone]', bar)) b.disabled = !c.size;
  };
  const tap = e => {
    const it = e.target.closest(K.sel); if (!it || !root.contains(it)) return;
    e.preventDefault(); e.stopImmediatePropagation(); const i = K.id(it); if (ids.has(i)) ids.delete(i); else ids.add(i); paintPicks();
  };
  root.addEventListener('click', tap, true);
  // the list was drawn again (sync, a filter): keep the ticks. Somewhere else now: stop selecting.
  const mo = new MutationObserver(() => { if (!inside && place !== pickPlace()) pickEnd(); else paintPicks(); });
  mo.observe(root, { childList: true, subtree: true });
  root.addEventListener('toggle', paintPicks, true);             // opening "Done" adds those tasks to what's shown
  const key = e => { if (e.key === 'Escape' && !$('.confirm')) { e.preventDefault(); e.stopPropagation(); pickEnd(); } };
  document.addEventListener('keydown', key, true);
  let asking = false;
  bar.addEventListener('click', guard(async e => {
    e.stopPropagation(); const c = s => e.target.closest(s);
    if (c('[data-px]')) return pickEnd();
    if (c('[data-pall]')) { const s = shown(), all = chosen().size === s.size; for (const i of s) { if (all) ids.delete(i); else ids.add(i); } return paintPicks(); }
    const go = chosen(), n = go.size, what = n === 1 ? K.one : K.many; if (!n || asking) return;
    if (c('[data-pdone]')) {
      await loadPlan(); for (const t of PLAN.tasks) if (go.has(t.id) && !t.done) { t.done = true; t.doneAt = Date.now(); }
      await savePlan(); pickEnd(); remBadges(); await redraw(); return toast(`✓ ${n} ${what} done`, 1400);
    }
    if (c('[data-pdel]')) {
      const pages = kind === 'nbs' ? ` and all ${n === 1 ? 'its' : 'their'} pages` : '';
      asking = true; let yes = false; try { yes = await confirmBox(`Delete ${n === 1 ? 'this' : `these ${n}`} ${what}${pages}? This can’t be undone.`, n === 1 ? 'Delete' : `Delete ${n}`); } finally { asking = false; }
      if (!yes) return;
      pickEnd(); const k = await K.del(go); if (kind === 'tasks') remBadges(); await redraw(); toast(`${k} ${k === 1 ? K.one : K.many} deleted`, 1600);
    }
  }));
  PICK = { end() {
    mo.disconnect(); root.removeEventListener('click', tap, true); root.removeEventListener('toggle', paintPicks, true); document.removeEventListener('keydown', key, true); bar.remove();
    root.classList.remove('picking'); document.body.classList.remove('pick-on'); for (const e of $$('.picked', root)) e.classList.remove('picked');
  } };
  paintPicks();
}
function pickEnd() { const p = PICK; PICK = null; p?.end(); }

function bootSelect() {
  const _open = openNotebook;
  openNotebook = function (...a) { pickEnd(); return _open.apply(this, a); };
}
