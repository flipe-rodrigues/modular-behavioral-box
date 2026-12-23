// Module editor for the v3 box: add holes to a module's pieces (face disc, spring plate, outer
// plate, back plates) on a 2D drawing of each piece, with live checks and a 3D preview, then
// save the module file (docs/data/v3/modules/*/*.json).
//
// A module can only add holes ("features") to the template's pieces, so it can't change how it
// fits in its slot or locks. The checks are checkModule in lib/geometry.js, the same ones the
// model build runs; the 3D preview is built by the same code as the published model.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { addOrientation } from './orient.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as G from './lib/geometry.js';
import { toThree, modelsPending, modelsLoaded, flatLighting } from './preview3d.js';
import { componentNodes, scoreNodes, withMechanism } from './lib/assembly.js';
import { prepareMechanisms, applyMechanisms, showBeams, PressControl } from './mechanisms.js';
import { prepareExplode, applyExplode, placeSection } from './explode.js';
import { SectionCaps } from './section-caps.js';
import { readMine, writeMine, onMineChange } from './mymodules.js';

const DATA = 'data/v3/';
const STORE = 'mbb-module-editor-v3';
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const getJSON = async (p) => { const r = await fetch(DATA + p, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const r3 = (v) => Math.round(v * 1000) / 1000;

/* ------------------------------------------------------------------- data */

const [template, fasteners, index] = await Promise.all([getJSON('template.json'), getJSON('fasteners.json'), getJSON('modules/index.json')]);
const library = [];
for (const dir of ['core', 'community']) for (const id of index[dir] || []) library.push({ dir, id, file: await getJSON(`modules/${dir}/${id}.json`) });
const CORE = new Set(index.core || []);
const LIB_IDS = new Set(library.map((m) => m.id));
const PIECES = template.pieces; // in stacking order, inside of the box first
const FITS = ['tap', 'snug', 'clearance', 'joint', 'lid'];
const FIT_TEXT = { tap: 'the screw cuts its own thread', snug: 'a close fit', clearance: 'the screw passes freely', joint: 'as in the wall joints', lid: 'as in the lid screws' };

function blankModule() {
  const mine = readMine();
  let n = 1, id = 'my-module';
  while (mine[id] || LIB_IDS.has(id)) id = `my-module-${++n}`;
  return {
    schema: 'mbb-module/1', id, name: n > 1 ? `My module ${n}` : 'My module', template: template.id, origin: 'community',
    pieces: Object.fromEntries(PIECES.map((p) => [p.id, { features: [] }])),
  };
}

/* ------------------------------------------------------------------ state */

const state = { mod: null, myId: null, piece: 'face', sel: null, sheet: 5, ghost: true, explode: 0.5, section: { on: false, axis: 'x', t: 0.5, flip: false } };
const history = { undo: [], redo: [] };

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (s?.mod?.pieces) Object.assign(state, { mod: s.mod, myId: s.myId ?? null, piece: s.piece || 'face', sheet: s.sheet || 5 });
  } catch { /* ignore */ }
  if (!state.mod) state.mod = blankModule();
}
function save() { try { localStorage.setItem(STORE, JSON.stringify({ mod: state.mod, myId: state.myId, piece: state.piece, sheet: state.sheet })); } catch { /* private mode */ } }

// Keeps the module among your modules (for the box editor) whenever it passes its checks.
// state.myId is the id it is kept under, so a renamed module moves rather than copies.
let mineStatus = '';
function syncMine() {
  const m = state.mod, id = m.id || '', mine = readMine();
  let dirty = false;
  if (state.myId && state.myId !== id) { if (mine[state.myId]) { delete mine[state.myId]; dirty = true; } state.myId = null; }
  if (!/^[a-z][a-z0-9-]*$/.test(id)) mineStatus = 'badid';
  else if (LIB_IDS.has(id)) mineStatus = 'library';
  else if (mine[id] && state.myId !== id) mineStatus = 'taken';
  else if (!hasWork()) { // a module with no holes yet isn't worth keeping (nor offering)
    if (mine[id] && state.myId === id) { delete mine[id]; dirty = true; }
    state.myId = null;
    mineStatus = 'empty';
  } else if (checks.some((x) => x.level === 'error')) mineStatus = mine[id] ? 'stale' : 'errors';
  else {
    if (JSON.stringify(mine[id]) !== JSON.stringify(m)) { mine[id] = clone(m); dirty = true; }
    state.myId = id;
    mineStatus = 'kept';
  }
  if (dirty) writeMine(mine);
}

const ctx = () => G.sheetContext({ thickness: state.sheet }, fasteners);
const own = (id = state.piece) => state.mod.pieces[id];
const feats = (id = state.piece) => own(id)?.features || [];
const selected = () => (state.sel == null ? null : feats()[state.sel] || null);

// Every change goes through edit(): it keeps the undo history (the module, and which of
// your modules it is kept as).
const snap = () => JSON.stringify({ mod: state.mod, myId: state.myId });
function edit(fn, { full = true } = {}) {
  history.undo.push(snap());
  if (history.undo.length > 200) history.undo.shift();
  history.redo = [];
  fn();
  changed(full);
}
function restore(from, to) {
  if (!from.length) return;
  to.push(snap());
  ({ mod: state.mod, myId: state.myId } = JSON.parse(from.pop()));
  if (state.sel != null && state.sel >= feats().length) state.sel = null;
  changed(true);
}
const undo = () => restore(history.undo, history.redo);
const redo = () => restore(history.redo, history.undo);

let checks = [];
function changed(full = true) {
  try { checks = G.checkModule(template, state.mod, ctx()); } catch (e) { checks = [{ level: 'error', text: e.message }]; }
  syncMine();
  save();
  renderSidebar();
  draw2d();
  if (full) schedule3d();
}

/* ---------------------------------------------------------------- sidebar */

function describe(f) {
  const n = (v) => r3(v ?? 0);
  const where = ` at ${n(f.at?.[0])}, ${n(f.at?.[1])}`;
  const turn = f.angle ? `, ${n(f.angle)}°` : '';
  switch (f.type) {
    case 'circle': return `Ø${n(f.d)}${where}`;
    case 'rect': return `${n(f.w)} × ${n(f.h)}${turn}${where}`;
    case 'slot': return `slot ${n(f.length)} × ${n(f.width)}${turn}${where}`;
    case 'screw': return `screw, ${f.fit} (Ø${ctx().screw.holes[f.fit] ?? '?'})${where}`;
    case 'key': return `key socket, ${ctx().key?.hex ?? '?'} mm hex${where}`;
    case 'polygon': return `polygon, ${(f.points || []).length} points${turn}${where}`;
    default: return `${f.type}${where}`;
  }
}

function initSidebar() {
  // one button per sheet (5 mm rat, 3 mm mouse): a toggle
  $('#sheetT').append(...Object.entries(fasteners.bySheetThickness).sort((a, b) => b[0] - a[0]).map(([t, s]) => {
    const b = el('button', { type: 'button', textContent: `${t} mm · ${fasteners.sheets?.[t]?.animal ?? ''} (${s})` });
    b.dataset.sheet = t;
    b.addEventListener('click', () => { if (state.sheet !== Number(t)) { state.sheet = Number(t); changed(true); } });
    return b;
  }));
  $('#librarySel').addEventListener('change', (e) => {
    const [kind, key] = e.target.value.split(':');
    e.target.value = '';
    if (kind === 'mine') {
      const m = readMine()[key];
      if (!m || key === state.myId) return;
      // the one open now stays kept (if it passed its checks); this one opens as it was kept
      edit(() => { state.mod = clone(m); state.myId = key; state.sel = null; });
    } else if (kind === 'lib') {
      const m = library[Number(key)];
      if (!m) return;
      if (hasWork() && !state.myId && !confirm(`Replace this module with a copy of "${m.file.name}"? Undo brings it back.`)) return;
      edit(() => { state.mod = clone(m.file); state.myId = null; state.sel = null; });
    } else return;
    fit2d();
  });
  $('#deleteBtn').addEventListener('click', () => {
    if (!state.myId) return;
    if (!confirm(`Remove "${state.mod.name}" from this browser? Boxes that use it will show it as missing. Undo, here, brings it back.`)) return;
    const mine = readMine();
    delete mine[state.myId];
    writeMine(mine);
    edit(() => { state.myId = null; state.mod = blankModule(); state.sel = null; state.piece = 'face'; });
    fit2d();
  });
  onMineChange(() => renderSidebar()); // another tab changed your modules
  $('#modName').addEventListener('change', (e) => edit(() => { state.mod.name = e.target.value.trim(); }));
  $('#modId').addEventListener('change', (e) => edit(() => { state.mod.id = e.target.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''); }));

  $('#pieceTabs').append(...PIECES.map((p) => {
    const b = el('button', { type: 'button', title: `${p.name}: ${p.layer === 'back' ? 'behind the wall' : `${p.layer} layer`}, ${p.material}` }, p.name.replace(/ plate| disc/, ''), el('span', { className: 'n' }));
    b.setAttribute('role', 'tab');
    b.dataset.piece = p.id;
    b.addEventListener('click', () => { state.piece = p.id; state.sel = null; save(); renderSidebar(); draw2d(); });
    return b;
  }));
  $('#pieceUse').addEventListener('change', (e) => edit(() => {
    if (e.target.checked) state.mod.pieces[state.piece] = { features: [] };
    else delete state.mod.pieces[state.piece];
    state.sel = null;
  }));

  $('#addBtns').addEventListener('click', (e) => {
    const type = e.target.closest('[data-add]')?.dataset.add;
    if (!type || !own()) return;
    const f = { circle: { type, d: 10 }, rect: { type, w: 10, h: 5 }, slot: { type, length: 12, width: 4 }, screw: { type, fit: 'clearance' }, key: { type } }[type];
    edit(() => { own().features ||= []; own().features.push({ ...f, at: [0, 0] }); state.sel = own().features.length - 1; });
  });

  $('#newBtn').addEventListener('click', () => {
    if (hasWork() && !confirm('Start a new module? Undo brings this one back.')) return;
    edit(() => { state.mod = blankModule(); state.myId = null; state.sel = null; state.piece = 'face'; });
    fit2d();
  });
  $('#saveBtn').addEventListener('click', () => {
    const blob = new Blob([formatJSON(state.mod)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `${state.mod.id || 'module'}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#openBtn').addEventListener('click', () => $('#openInput').click());
  $('#openInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const m = JSON.parse(await file.text());
      if (m.schema !== 'mbb-module/1' || !m.pieces) throw new Error('this is not a module file (mbb-module/1)');
      edit(() => { state.mod = m; state.myId = null; state.sel = null; });
      fit2d();
    } catch (err) { alert(`Could not open ${file.name}: ${err.message}`); }
  });
}
const hasWork = () => Object.values(state.mod.pieces).some((p) => p.features?.length);

// The same layout as the data files: one point or one simple hole per line.
const formatJSON = (o) => JSON.stringify(o, null, 2)
  .replace(/\[\s+(-?[\d.e-]+),\s+(-?[\d.e-]+)\s+\]/g, '[$1, $2]')
  .replace(/\{\s+"type": "(circle|rect|slot|screw|key)",([^{}]*?)\n\s*\}/g, (m) => m.replace(/\s*\n\s*/g, ' ')) + '\n';

function renderSidebar() {
  const m = state.mod, c = ctx();
  if (document.activeElement !== $('#modName')) $('#modName').value = m.name || '';
  if (document.activeElement !== $('#modId')) $('#modId').value = m.id || '';
  for (const b of $('#sheetT').children) b.setAttribute('aria-pressed', String(Number(b.dataset.sheet) === state.sheet));
  $('#sheetNote').textContent = c.scale === 1
    ? `Drawn as cut for the ${c.animal ?? ''} box (${state.sheet} mm sheet, ${c.screw.size} screws). The module file works for every sheet.`
    : `The ${c.animal ?? ''} box (${state.sheet} mm) cuts this module at ${c.scale} × the sizes shown here, which are the rat box\u2019s; screw holes stay ${c.screw.size} size. The checks measure the pieces as cut.`;
  $('#minWeb').textContent = c.scale === 1 ? G.MIN_WEB : `${+(G.MIN_WEB * c.scale).toFixed(2)} (${G.MIN_WEB} on the rat box, scaled)`;

  const byPiece = (id) => checks.filter((x) => x.piece === id);
  for (const b of $('#pieceTabs').children) {
    const id = b.dataset.piece, n = (m.pieces[id]?.features || []).length, bad = byPiece(id).some((x) => x.level === 'error');
    b.classList.toggle('active', id === state.piece);
    b.setAttribute('aria-selected', String(id === state.piece));
    b.classList.toggle('unused', !m.pieces[id]);
    b.classList.toggle('bad', bad);
    b.querySelector('.n').textContent = m.pieces[id] ? String(n) : '–';
  }
  const tp = PIECES.find((p) => p.id === state.piece), o = own();
  const required = G.REQUIRED_PIECES.includes(state.piece);
  $('#pieceUse').checked = !!o;
  $('#pieceUseWrap').hidden = required; // every module needs the face disc, spring and outer plate
  const extra = (m.extraPieces || []).length;
  $('#pieceNote').textContent = [
    `${tp.name[0].toUpperCase()}${tp.name.slice(1)}: ${tp.layer === 'back' ? 'behind the wall' : `in the wall's ${tp.layer} layer`}, ${tp.material} acrylic.`,
    o?.outline ? 'This module has its own outline for it.' : '',
    o?.note || '',
    extra ? `The module also has ${extra} piece${extra > 1 ? 's' : ''} of its own (${m.extraPieces.map((x) => x.name).join(', ')}), kept as ${extra > 1 ? 'they are' : 'it is'}.` : '',
    m.components?.length ? `It holds the ${m.components.map((c) => c.name).join(' and the ')}, kept as they are${ctx().scale === 1 ? ' and shown in 3D' : `; they are bought at one size, so the 3D preview leaves them out at this sheet’s scale`}.` : '',
  ].filter(Boolean).join(' ');

  const list = $('#holeList');
  list.replaceChildren(...feats().map((f, i) => {
    const bad = checks.find((x) => x.piece === state.piece && x.feature === i && x.level === 'error');
    const li = el('li', { className: `${i === state.sel ? 'sel' : ''}${bad ? ' bad' : ''}`, textContent: describe(f), title: bad?.text || '' });
    li.addEventListener('click', () => { state.sel = i === state.sel ? null : i; renderSidebar(); draw2d(); });
    return li;
  }));
  if (!o) list.append(el('li', { className: 'empty', textContent: 'This module leaves this piece out.' }));
  else if (!feats().length) list.append(el('li', { className: 'empty', textContent: 'No holes yet: add one above.' }));
  for (const b of $('#addBtns').children) b.disabled = !o;
  renderProps();

  const cl = $('#checkList');
  cl.replaceChildren(...checks.map((x) => {
    const where = [x.piece && PIECES.find((p) => p.id === x.piece)?.name, x.feature != null ? `hole ${x.feature + 1}` : ''].filter(Boolean).join(', ');
    const li = el('li', { className: x.level, textContent: `${where ? `${where}: ` : ''}${x.text}` });
    if (x.piece && m.pieces[x.piece]) li.addEventListener('click', () => { state.piece = x.piece; state.sel = x.feature ?? null; renderSidebar(); draw2d(); });
    return li;
  }));
  if (!checks.length) cl.append(el('li', { className: 'ok', textContent: 'All checks pass.' }));

  renderLibrary();
  const file = `<code>${escapeHtml(m.id || 'module')}.json</code>`;
  const toRepo = `To build it or share it, Save, then put ${file} in <code>docs/data/v3/modules/community/</code> and add its id to <code>modules/index.json</code>.`;
  $('#saveNote').innerHTML = {
    kept: `<b>In the box editor</b> as \u201c${escapeHtml(m.name || m.id)}\u201d, kept in this browser. ${toRepo}`,
    stale: `<b>Fix the errors to update it in the box editor</b>, which keeps the last version that passed. ${toRepo}`,
    errors: `<b>Fix the errors to use it in the box editor.</b> ${toRepo}`,
    taken: `<b>You already have a module with the id ${escapeHtml(m.id)}</b> in this browser: give this one another id to use it in the box editor.`,
    empty: '<b>Add a hole</b> to use it in the box editor.',
    badid: '<b>Give it an id</b> (lower-case letters, digits and dashes) to use it in the box editor.',
    library: CORE.has(m.id)
      ? `<b>Its id is a core module's (${escapeHtml(m.id)}).</b> Saving gives a file that replaces it in <code>modules/core/</code>, which only the maintainer changes. Give it a new id to make it a module of your own, for the box editor.`
      : `<b>Its id is a library module's (${escapeHtml(m.id)}).</b> Give it a new id to make it a module of your own, for the box editor.`,
  }[mineStatus] || toRepo;
  $('#deleteBtn').disabled = !state.myId;
  $('#undoBtn').disabled = !history.undo.length;
  $('#redoBtn').disabled = !history.redo.length;
}
// The open list: your modules, then the library's (opened as a copy).
function renderLibrary() {
  const sel = $('#librarySel'), mine = readMine();
  const ids = Object.keys(mine).sort((a, b) => (mine[a].name || a).localeCompare(mine[b].name || b));
  const sig = JSON.stringify(ids.map((id) => [id, mine[id].name]));
  if (sel.dataset.sig === sig) return;
  sel.dataset.sig = sig;
  const group = (label, opts) => { const g = el('optgroup', { label }); g.append(...opts); return g; };
  sel.replaceChildren(el('option', { value: '', textContent: 'Choose…' }),
    ...(ids.length ? [group('Yours, in this browser', ids.map((id) => el('option', { value: `mine:${id}`, textContent: `${mine[id].name || id} (${id})` })))] : []),
    group('Library (opens a copy)', library.map((m, i) => el('option', { value: `lib:${i}`, textContent: `${m.file.name} (${m.dir})` }))));
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The selected hole's sizes and place. Typing updates the drawing live; the change is kept
// (for undo, and the 3D preview) when the field is left or Enter is pressed.
let typing = null;
function renderProps() {
  const box = $('#holeProps'), f = selected();
  box.hidden = !f;
  if (!f) return box.replaceChildren();
  if (box.dataset.for === `${state.piece}|${state.sel}|${f.type}` && box.contains(document.activeElement)) return; // don't disturb typing
  box.dataset.for = `${state.piece}|${state.sel}|${f.type}`;
  const num = (label, get, set, opts = {}) => {
    const input = el('input', { type: 'number', step: opts.step ?? 0.1, value: r3(get()), min: opts.min ?? '' });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (!Number.isFinite(v) || (opts.min != null && v < opts.min)) return;
      if (!typing) typing = snap();
      set(v);
      try { checks = G.checkModule(template, state.mod, ctx()); } catch { /* shown on change */ }
      draw2d();
    });
    input.addEventListener('change', commitTyping);
    return el('label', { className: 'field' }, el('span', { textContent: label }), input);
  };
  const rows = [];
  const size = [];
  if (f.type === 'circle') size.push(num('Diameter', () => f.d, (v) => { f.d = v; }, { min: 0.1 }));
  if (f.type === 'rect') size.push(num('Width', () => f.w, (v) => { f.w = v; }, { min: 0.1 }), num('Height', () => f.h, (v) => { f.h = v; }, { min: 0.1 }));
  if (f.type === 'slot') size.push(num('Length', () => f.length, (v) => { f.length = v; }, { min: 0.1 }), num('Width', () => f.width, (v) => { f.width = v; }, { min: 0.1 }));
  if (['rect', 'slot', 'polygon'].includes(f.type)) size.push(num('Angle °', () => f.angle || 0, (v) => { if (v) f.angle = v; else delete f.angle; }, { step: 1 }));
  if (f.type === 'screw') {
    const sel = el('select', {}, ...FITS.map((k) => el('option', { value: k, textContent: `${k}: Ø${ctx().screw.holes[k]} (${FIT_TEXT[k]})` })));
    sel.value = f.fit;
    sel.addEventListener('change', () => edit(() => { f.fit = sel.value; }));
    rows.push(el('label', { className: 'field' }, el('span', { textContent: `Fit for the ${ctx().screw.size} screw` }), sel));
  }
  if (f.type === 'key') rows.push(el('p', { className: 'panel-text', textContent: `A hex socket for the ${ctx().key?.name ?? 'sheet\u2019s hex key'}, drawn ${ctx().key?.kerf ? `${ctx().key.kerf} mm smaller across flats, for the laser\u2019s kerf` : 'at size'} (not scaled).` }));
  if (['circle', 'rect', 'slot', 'polygon'].includes(f.type)) {
    const box = el('input', { type: 'checkbox' });
    box.checked = f.scale === false;
    box.addEventListener('change', () => edit(() => { if (box.checked) f.scale = false; else delete f.scale; }));
    rows.push(el('label', { className: 'check', title: 'For holes sized for people, such as finger holes: on 3 mm (mouse) sheet they keep their size instead of shrinking with the module' }, box, 'Fixed size on every sheet'));
  }
  if (size.length) rows.push(el('div', { className: 'field-row' }, ...size));
  const pos = () => (f.at ||= [0, 0]);
  rows.push(el('div', { className: 'field-row' },
    num('X (right)', () => pos()[0], (v) => { pos()[0] = v; }, { step: 0.5 }),
    num('Y (up)', () => pos()[1], (v) => { pos()[1] = v; }, { step: 0.5 })));
  const btn = (text, title, fn) => { const b = el('button', { type: 'button', className: 'small-btn', textContent: text, title }); b.addEventListener('click', fn); return b; };
  rows.push(el('div', { className: 'file-actions' },
    btn('Duplicate', 'A copy, 5 mm to the right (Ctrl+D)', duplicate),
    btn('Mirror copy', 'A copy mirrored left to right across the centre', mirrorCopy),
    btn('Delete', 'Remove this hole (Delete)', remove)));
  box.replaceChildren(...rows);
}
function commitTyping() {
  if (!typing) return;
  history.undo.push(typing);
  history.redo = [];
  typing = null;
  changed(true);
}
function duplicate() {
  const f = selected();
  if (!f) return;
  edit(() => { const g = clone(f); g.at = [r3((f.at?.[0] ?? 0) + 5), f.at?.[1] ?? 0]; own().features.push(g); state.sel = own().features.length - 1; });
}
function mirrorCopy() {
  const f = selected();
  if (!f) return;
  edit(() => {
    const g = clone(f);
    g.at = [r3(-(f.at?.[0] ?? 0)), f.at?.[1] ?? 0];
    if (g.angle) g.angle = -g.angle;
    if (g.points) g.points = g.points.map(([x, y]) => [-x, y]).reverse();
    own().features.push(g);
    state.sel = own().features.length - 1;
  });
}
function remove() {
  if (selected()) edit(() => { own().features.splice(state.sel, 1); state.sel = null; });
}

/* --------------------------------------------------------------------- 2D */

// The piece as drawn: x right, y up, seen from outside the box, module locked.
const svg = $('#sheet2d');
const view2d = { cx: 0, cy: 0, s: 6 }; // centre (mm) and scale (px per mm)
const MAT_CLASS = { inner: 'mat-inner', middle: 'mat-middle', outer: 'mat-outer', back: 'mat-back' };
const pathOf = (poly) => `M${poly.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L')}Z`;
// Drawn in the module file's units: the rat box (5 mm sheet). On another sheet the pieces are
// cut at ctx().scale, so the cut shapes are scaled back here; only the screw holes, which keep
// the screw's size, look larger or smaller than they would on 5 mm.
const unscale = (P) => { const k = ctx().scale; return k === 1 ? P : P.map(([x, y]) => [x / k, y / k]); };
const polyOf = (f) => unscale(G.toPolygon(G.featureShape(G.scaleFeature(f, ctx().scale), ctx()), 0.01));

// The piece without the module's holes (its outline and the template's screw holes, rounded
// as they are cut), cached: it only changes with the piece, the sheet or an own outline.
const baseCache = new Map();
function pieceBase(id) {
  const o = state.mod.pieces[id];
  const k = `${id}|${state.sheet}|${JSON.stringify(o?.outline || null)}|${JSON.stringify(o?.holes || null)}`;
  if (!baseCache.has(k)) {
    const tp = PIECES.find((p) => p.id === id);
    const bare = { pieces: { [id]: { ...(o?.outline ? { outline: o.outline } : {}), ...(o?.holes ? { holes: o.holes } : {}), features: [] } } };
    const part = G.moduleParts(template, bare, ctx())[0];
    baseCache.set(k, { layer: tp.layer, outline: unscale(G.toPolygon(part.outline, 0.01)), holes: part.holes.map((h) => unscale(G.toPolygon(h, 0.01))) });
  }
  return baseCache.get(k);
}
const bboxOf = (poly) => poly.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

// One frame for the whole module (every piece and every layer's slot hole), so switching pieces
// keeps the same origin and zoom and the pieces can be compared as they overlap.
function fit2d() {
  const polys = [...PIECES.filter((p) => state.mod.pieces[p.id]).map((p) => pieceBase(p.id).outline), ...Object.values(template.wall.slotHoles || {})];
  const b = polys.map(bboxOf).reduce((a, c) => [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[2], c[2]), Math.max(a[3], c[3])]);
  const { clientWidth: w, clientHeight: h } = svg;
  view2d.cx = (b[0] + b[2]) / 2;
  view2d.cy = (b[1] + b[3]) / 2;
  view2d.s = Math.max(0.5, Math.min((w - 60) / (b[2] - b[0] + 16), (h - 110) / (b[3] - b[1] + 16)));
  draw2d();
}

function draw2d() {
  const { clientWidth: w, clientHeight: h } = svg;
  if (!w || !h) return;
  const { cx, cy, s } = view2d;
  svg.setAttribute('viewBox', `${cx - w / 2 / s} ${-cy - h / 2 / s} ${w / s} ${h / s}`);
  const x0 = cx - w / 2 / s, x1 = cx + w / 2 / s, y0 = cy - h / 2 / s, y1 = cy + h / 2 / s;
  const parts = [];
  // grid: 1 mm when close, 5 mm, and 10 mm lines stronger
  const step = s > 14 ? 1 : 5;
  let minor = '', major = '';
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) (Math.round(x) % 10 === 0 ? (major += `M${x} ${-y1}V${-y0}`) : (minor += `M${x} ${-y1}V${-y0}`));
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) (Math.round(y) % 10 === 0 ? (major += `M${x0} ${-y}H${x1}`) : (minor += `M${x0} ${-y}H${x1}`));
  parts.push(`<path class="grid" d="${minor}"/><path class="grid-major" d="${major}"/><path class="axis" d="M${x0} 0H${x1}M0 ${-y1}V${-y0}"/>`);

  const base = pieceBase(state.piece), o = own();
  // the slot this piece sits in, for reference
  const opening = template.wall.slotHoles?.[base.layer];
  if (opening) parts.push(`<path class="opening" d="${pathOf(opening)}"><title>the wall's slot hole in this layer</title></path>`);
  // the piece, with every hole cut
  const fs = o ? feats() : [];
  const fpolys = fs.map((f) => { try { return polyOf(f); } catch { return null; } });
  parts.push(`<path class="piece ${MAT_CLASS[base.layer]}${o ? '' : ' unused'}" fill-rule="evenodd" d="${pathOf(base.outline)}${base.holes.map(pathOf).join('')}${fpolys.filter(Boolean).map(pathOf).join('')}"/>`);
  // the other pieces' holes, to line holes up through the stack
  if (state.ghost) {
    for (const p of PIECES) {
      if (p.id === state.piece) continue;
      for (const f of state.mod.pieces[p.id]?.features || []) {
        try { parts.push(`<path class="ghost" d="${pathOf(polyOf(f))}"><title>${escapeHtml(p.name)}</title></path>`); } catch { /* bad hole: shown on its own piece */ }
      }
    }
  }
  // the module's holes on this piece: these can be picked and moved
  fpolys.forEach((P, i) => {
    if (!P) return;
    const bad = checks.some((x) => x.piece === state.piece && x.feature === i && x.level === 'error');
    parts.push(`<path class="feat${i === state.sel ? ' sel' : ''}${bad ? ' bad' : ''}" data-i="${i}" d="${pathOf(P)}"><title>hole ${i + 1}: ${escapeHtml(describe(fs[i]))}</title></path>`);
  });
  const f = selected();
  if (f) { const [x, y] = f.at || [0, 0], k = 6 / s; parts.push(`<path class="centre" d="M${x - k} ${-y}H${x + k}M${x} ${-y - k}V${-y + k}"/>`); }
  svg.innerHTML = parts.join('');
}

// mm under the pointer
const mmAt = (e) => { const r = svg.getBoundingClientRect(); return [view2d.cx + (e.clientX - r.left - r.width / 2) / view2d.s, view2d.cy - (e.clientY - r.top - r.height / 2) / view2d.s]; };
let drag = null;
svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.button !== 1) return;
  const hit = e.target.closest?.('[data-i]');
  svg.setPointerCapture(e.pointerId);
  if (hit && e.button === 0) {
    const i = Number(hit.dataset.i), f = feats()[i], p = mmAt(e);
    state.sel = i;
    drag = { kind: 'move', before: snap(), off: [p[0] - (f.at?.[0] ?? 0), p[1] - (f.at?.[1] ?? 0)], moved: false };
    renderSidebar();
    draw2d();
  } else drag = { kind: 'pan', x: e.clientX, y: e.clientY, cx: view2d.cx, cy: view2d.cy, moved: false };
});
svg.addEventListener('pointermove', (e) => {
  const p = mmAt(e);
  $('#coords').textContent = `x ${p[0].toFixed(2)}   y ${p[1].toFixed(2)} mm`;
  if (!drag) return;
  if (drag.kind === 'pan') {
    view2d.cx = drag.cx - (e.clientX - drag.x) / view2d.s;
    view2d.cy = drag.cy + (e.clientY - drag.y) / view2d.s;
    drag.moved = true;
    return draw2d();
  }
  const f = selected(), snap = (v) => (e.altKey ? r3(v) : Math.round(v * 2) / 2);
  const at = [snap(p[0] - drag.off[0]), snap(p[1] - drag.off[1])];
  if (at[0] === f.at?.[0] && at[1] === f.at?.[1]) return;
  f.at = at;
  drag.moved = true;
  try { checks = G.checkModule(template, state.mod, ctx()); } catch { /* shown on drop */ }
  draw2d();
  renderProps();
});
const endDrag = () => {
  if (drag?.kind === 'move' && drag.moved) { history.undo.push(drag.before); history.redo = []; changed(true); }
  else if (drag?.kind === 'pan' && !drag.moved && state.sel != null) { state.sel = null; renderSidebar(); draw2d(); } // a click on nothing
  drag = null;
};
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('pointerleave', () => { $('#coords').textContent = ''; });
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const before = mmAt(e);
  view2d.s = Math.min(80, Math.max(0.5, view2d.s * Math.exp(-e.deltaY * 0.0015)));
  const after = mmAt(e);
  view2d.cx += before[0] - after[0];
  view2d.cy += before[1] - after[1];
  draw2d();
}, { passive: false });
$('#fit2dBtn').addEventListener('click', fit2d);
$('#ghostBtn').addEventListener('click', (e) => { state.ghost = !state.ghost; e.currentTarget.setAttribute('aria-pressed', String(state.ghost)); draw2d(); });
$('#undoBtn').addEventListener('click', undo);
$('#redoBtn').addEventListener('click', redo);

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select, textarea')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo(); }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); return duplicate(); }
  if (e.key === 'Escape') { state.sel = null; renderSidebar(); return draw2d(); }
  const f = selected();
  if (!f) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return remove(); }
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!d) return;
  e.preventDefault();
  const k = e.shiftKey ? 5 : e.altKey ? 0.1 : 0.5;
  edit(() => { const [x, y] = f.at || [0, 0]; f.at = [r3(x + d[0] * k), r3(y + d[1] * k)]; });
});

/* --------------------------------------------------------------------- 3D */

const pane3d = $('#pane3d');
const canvas = $('#canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(35, 1, 1, 1e4);
scene.add(camera);
const key = new THREE.DirectionalLight(0xffffff, 1.4);
key.position.set(0.6, 1, 0.4);
camera.add(key);
const hemi = new THREE.HemisphereLight(0xffffff, 0x9aa4ae, 0.55);
scene.add(hemi);
const setFlat = flatLighting(scene, key, hemi);
let flat = false;
$('#flatBtn').addEventListener('click', (e) => {
  flat = !flat;
  e.currentTarget.setAttribute('aria-pressed', String(flat));
  setFlat(flat, view.root);
});
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.zoomToCursor = true; // scroll toward what is under the pointer (small parts: hinges, latches)
controls.dampingFactor = 0.08;
const world = new THREE.Group();
scene.add(world);
const view = { root: null, parts: [], stages: [], mech: [] };
const press = new PressControl($('#pressControl'), (v) => { if (view.root) { applyMechanisms(view.mech, { press: v }); view.root.updateMatrixWorld(true); } });

// A small hash, so a piece's 3D geometry is rebuilt only when its holes change.
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
let timer3d = 0;
function schedule3d() { clearTimeout(timer3d); timer3d = setTimeout(build3d, 60); }
function build3d() {
  // holes that fail a check (past the edge, into a screw hole…) are left out of the preview:
  // a piece cut through can't be built, and they are marked in red on the drawing anyway
  const mod = clone(state.mod);
  for (const [id, piece] of Object.entries(mod.pieces)) {
    const bad = new Set(checks.filter((x) => x.piece === id && x.level === 'error' && x.feature != null).map((x) => x.feature));
    if (piece.features) piece.features = piece.features.filter((_, i) => !bad.has(i));
  }
  let parts;
  try { parts = G.moduleParts(template, mod, ctx()); } catch (e) { console.warn(e); return; }
  const T = state.sheet, id = state.mod.id || 'module';
  // a wall node, so explode.js moves the pieces apart along the module's axis (outward = +z)
  const tree = {
    name: 'module preview',
    children: [{ name: 'wall-0', children: [{ name: `${id} module-1`, children: withMechanism(id, G.moduleMechanism(mod, ctx()), parts.map((p) => {
      const loops = [G.toPolygon(p.outline, 0.02), ...p.holes.map((h) => G.toPolygon(h, 0.02))];
      return { name: `${id} module ${p.name}`, moves: p.moves, ...G.partPose(p), mesh: { key: `${p.id}|${hash(JSON.stringify(loops))}`, material: G.lookOf(p), loops, depth: T }, children: scoreNodes(`${id} module ${p.name}`, { scores: (p.scores || []) }, T).map((n) => ({ ...n, mesh: { ...n.mesh, key: `${n.mesh.key}|${hash(JSON.stringify(n.mesh.loops))}` } })) };
    }).concat(componentNodes(id, G.moduleComponents(mod, ctx())))) }] }],
  };
  world.clear();
  view.parts = [];
  try { view.root = toThree(tree, (g) => view.parts.push(g)); } catch (e) { console.warn(e); return; }
  const zs = parts.map((p) => p.z);
  view.root.position.z = -(Math.min(...zs) + Math.max(...zs) + T) / 2;
  world.add(view.root);
  view.stages = prepareExplode(view.root, view.parts);
  view.mech = prepareMechanisms(view.root);
  showBeams(view.mech);
  press.use(view.mech);
  applyMechanisms(view.mech, { press: press.value });
  applyExplode(view.root, view.parts, view.stages, state.explode);
  updateSection();
  if (flat) setFlat(true, view.root);
  if (modelsPending()) modelsLoaded().then(schedule3d); // the components' models
  if (!view.framed) { view.framed = true; camera.position.copy(ISO).normalize().multiplyScalar(fitDistance()); }
}

const sectionPlane = new THREE.Plane();
const caps = new SectionCaps(scene); // closes the section's cuts (section-caps.js)
let capsFor = null;
function updateSection() {
  const { on } = state.section;
  $('#sectionPos').disabled = !on;
  $('#flipBtn').disabled = !on;
  if (!on || !view.root) { renderer.clippingPlanes = []; caps.clear(); capsFor = null; return; }
  const box = new THREE.Box3();
  for (const p of view.parts) box.expandByObject(p);
  placeSection(sectionPlane, box, state.section);
  renderer.clippingPlanes = [sectionPlane];
  if (capsFor !== view.root) { caps.build(view.root, sectionPlane, box); capsFor = view.root; } else caps.place(sectionPlane, box);
}
$('#explode').value = state.explode;
$('#explode').addEventListener('input', (e) => {
  state.explode = +e.target.value;
  if (view.root) applyExplode(view.root, view.parts, view.stages, state.explode);
  updateSection();
});
$('#sectionOn').addEventListener('change', (e) => { state.section.on = e.target.checked; updateSection(); });
$('#sectionPos').addEventListener('input', (e) => { state.section.t = +e.target.value; updateSection(); });
$('#flipBtn').addEventListener('click', () => { state.section.flip = !state.section.flip; updateSection(); });
document.querySelectorAll('[data-axis]').forEach((b) => b.addEventListener('click', () => {
  state.section.axis = b.dataset.axis;
  document.querySelectorAll('[data-axis]').forEach((x) => x.classList.toggle('active', x === b));
  updateSection();
}));

let flight = null;
// Far enough to see the whole module, as exploded, in this pane (either way round).
function fitDistance() {
  const box = new THREE.Box3();
  for (const p of view.parts) box.expandByObject(p);
  const r = box.isEmpty() ? 60 : box.getBoundingSphere(new THREE.Sphere()).radius;
  const v = THREE.MathUtils.degToRad(camera.fov / 2), h = Math.atan(Math.tan(v) * camera.aspect);
  return (r / Math.sin(Math.min(v, h))) * 1.05;
}
function flyTo(dir) { flight = { from: camera.position.clone(), to: dir.clone().normalize().multiplyScalar(fitDistance()), t0: performance.now() }; }
const ISO = new THREE.Vector3(0.9, 0.7, 1.5);
$('#isoBtn').addEventListener('click', () => flyTo(ISO));
$('#outBtn').addEventListener('click', () => flyTo(new THREE.Vector3(0, 0.0001, 1)));
$('#inBtn').addEventListener('click', () => flyTo(new THREE.Vector3(0, 0.0001, -1)));

/* ------------------------------------------------------------------ loop */

function resize() {
  const { clientWidth: w, clientHeight: h } = pane3d;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(pane3d);
let fitted = false;
new ResizeObserver(() => { if (!fitted && svg.clientWidth) { fitted = true; fit2d(); } else draw2d(); }).observe(svg);
resize();
// the module seen as on the front wall: x right, y up, z out of the box
const orient = addOrientation(pane3d, camera, controls, { labels: { x: 'Right', y: 'Up', z: 'Out' } });
renderer.setAnimationLoop((now) => {
  if (flight) {
    const t = Math.min(1, (now - flight.t0) / 450), s = t * t * (3 - 2 * t);
    camera.position.lerpVectors(flight.from, flight.to, s);
    controls.target.set(0, 0, 0);
    if (t >= 1) flight = null;
  }
  controls.update();
  renderer.render(scene, camera);
  orient.update();
});

load();
initSidebar();
changed(true);
