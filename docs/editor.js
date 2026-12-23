// Box editor for the v3 box: pick the acrylic sheet and the box size, then place modules on
// each wall (or Empty: no module, its hole left open; or None: the wall left solid), with a live 3D preview. Saves and opens box files
// (docs/data/v3/boxes/*.json), the same files build-v3.mjs turns into the published model.
//
// The preview is built in the browser by the same code as the published model
// (lib/assembly.js, lib/geometry.js, lib/extrude.js), so what you see is what gets built.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { addOrientation } from './orient.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as G from './lib/geometry.js';
import { boxModel, FACES } from './lib/assembly.js';
import { toThree, clearGeometryCache, modelsPending, modelsLoaded, flatLighting } from './preview3d.js';
import { readMine, onMineChange } from './mymodules.js';
import { prepareExplode, applyExplode, placeSection } from './explode.js';
import { SectionCaps } from './section-caps.js';
import { prepareMechanisms, applyMechanisms, mechanismCounts, PressControl } from './mechanisms.js';
import { camerasPanel } from './cameras-panel.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RODENTS, loadRodent } from './lib/rodent.js';
import { SelectionOutline } from './selection.js';
import { lightRings } from './ring-lights.js';

const DATA = 'data/v3/';
const STORE = 'mbb-editor-box-v3';
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const getJSON = async (p) => { const r = await fetch(DATA + p, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };

/* ------------------------------------------------------------------- data */

const [template, fasteners, index, example, catalogue] = await Promise.all([
  getJSON('template.json'), getJSON('fasteners.json'), getJSON('modules/index.json'), getJSON('boxes/example.json'), getJSON('cameras.json'),
]);
const modules = {};
for (const dir of ['core', 'community']) {
  for (const id of index[dir] || []) modules[id] = { ...(await getJSON(`modules/${dir}/${id}.json`)), origin: dir };
}
const LIBRARY = new Set(Object.keys(modules));
// Your modules, from the module editor (kept in this browser). A library id always wins.
function loadMine() {
  for (const id of Object.keys(modules)) if (modules[id].origin === 'mine') delete modules[id];
  for (const [id, m] of Object.entries(readMine())) if (!LIBRARY.has(id) && m?.pieces) modules[id] = { ...m, origin: 'mine' };
}
loadMine();
// The slot pitch on the box's sheet (the template is drawn for 5 mm, rat; other sheets scale it).
const sheetCtx = () => G.sheetContext(state.box.sheet, fasteners);
const pitch = () => G.sizedTemplate(template, sheetCtx()).slot.pitch;
const COLORS = ['#e9a23b', '#4d9de0', '#7bc96f', '#e15554', '#a77dc2', '#3bb9a5', '#d4b483', '#f28ab2', '#8d99ae'];
const colorOf = (id) => (G.noModule(id) ? 'transparent' : COLORS[Object.keys(modules).indexOf(id) % COLORS.length]);
const nameOf = (id) => (id === G.PLAIN ? 'None' : id === G.EMPTY ? 'Empty' : modules[id]?.name || id); // "plain" and "empty" in box files
const shortOf = (id) => (G.noModule(id) ? '' : nameOf(id).replace(/[^A-Za-z0-9]/g, '').slice(0, 3));
const isMine = (id) => modules[id]?.origin === 'mine';

/* ------------------------------------------------------------------ state */

// brush: the module a click places (or Empty or None), or null: a click only selects. sel: the slot (or,
// with key null, the wall) outlined; turn: how the next module placed goes in.
const state = { box: null, face: 0, brush: null, turn: 0, sel: null, dim: true, hideLids: false, model: null, explode: 0, section: { on: false, axis: 'y', t: 0.5, flip: false } };
const view = { root: null, parts: [], stages: [], mech: [] }; // the 3D box: its pieces, how they explode, what moves
const mechState = { lid: 0, lock: 0, press: 0 }; // the Lids, Unlock and Press sliders (mechanisms.js)

// Modules that were renamed: boxes saved (in this browser or as files) with the old id still open.
// "grip", the hand-turned cover, became the standard cover (id "blank", named Cover) in December 2026, and the perforated
// cover became the Vent, which was then retired for the ceiling's built-in vents: those slots get the Cover.
const RENAMED = { grip: 'blank', perforated: 'blank', vent: 'blank' };
const renamed = (id) => RENAMED[id] ?? id;
function normalise(b) {
  const walls = JSON.parse(JSON.stringify(b.walls || {}));
  for (const w of Object.values(walls)) for (const k of Object.keys(w || {})) w[k] = renamed(w[k]);
  return {
    schema: 'mbb-box/1',
    name: b.name || 'Untitled box',
    sheet: { thickness: 5, width: 600, height: 450, ...(b.sheet || {}) },
    size: { wide: G.BOX_SIZE.default, deep: G.BOX_SIZE.default, tall: G.BOX_SIZE.default, ...(b.size || {}) },
    fill: renamed(b.fill ?? 'blank'),
    noLid: FACES.map((f) => f.name).filter((n) => G.noLidOf(b).includes(n)), // walls made in one piece (the floor unless the file says)
    vents: FACES.map((f) => f.name).filter((n) => G.ventsOf(b).includes(n)), // walls with built-in vents (the ceiling unless the file says)
    hinges: Object.fromEntries(FACES.map((f) => [f.name, b.hinges?.[f.name]]).filter(([, e]) => G.LID_EDGES.includes(e))), // as set; else G.defaultHinge
    walls,
    // quarter turns as set, per slot (see G.slotTurnOf); none for a slot not turned
    turns: Object.fromEntries(Object.entries(b.turns || {}).map(([w, s]) => [w, Object.fromEntries(Object.entries(s || {}).filter(([, d]) => G.SLOT_TURNS.includes(d) && d))]).filter(([, s]) => Object.keys(s).length)),
    // the LED rings that are lit, and their colours
    lights: Object.fromEntries(Object.entries(b.lights || {}).map(([w, s]) => [w, Object.fromEntries(Object.entries(s || {}).filter(([, c]) => G.LIGHT_COLOR.test(c)))]).filter(([, s]) => Object.keys(s).length)),
    // the cameras the planner placed (cameras-panel.js), if any
    ...(b.cameras?.mounts?.length && typeof b.cameras.model === 'string' ? { cameras: JSON.parse(JSON.stringify(b.cameras)) } : {}),
  };
}
// Box file as saved: walls and slots in a stable order, nothing empty.
function serialise(b) {
  const walls = {};
  for (const f of FACES) {
    const w = b.walls[f.name];
    if (!w || !Object.keys(w).length) continue;
    const keys = Object.keys(w).sort((p, q) => { const [a, c] = p.split(',').map(Number), [d, e] = q.split(',').map(Number); return a - d || c - e; });
    walls[f.name] = Object.fromEntries(keys.map((k) => [k, w[k]]));
  }
  const noLid = FACES.map((f) => f.name).filter((n) => b.noLid.includes(n));
  const hinges = Object.fromEntries(FACES.map((f) => [f.name, b.hinges[f.name]]).filter(([n, e]) => e && !noLid.includes(n)));
  const vents = FACES.map((f) => f.name).filter((n) => b.vents.includes(n));
  const bySlot = (p, q) => { const [a, c] = p.split(',').map(Number), [d, e] = q.split(',').map(Number); return a - d || c - e; };
  const sorted = (m) => Object.fromEntries(FACES.filter((f) => Object.keys(m[f.name] || {}).length).map((f) => [f.name, Object.fromEntries(Object.keys(m[f.name]).sort(bySlot).map((k) => [k, m[f.name][k]]))]));
  const turns = sorted(b.turns), lights = sorted(b.lights);
  // noLid and vents are always written: an empty list gives every wall its lid, the floor
  // included, and no wall vents
  return { schema: b.schema, name: b.name, sheet: b.sheet, size: b.size, fill: b.fill, noLid, vents, ...(Object.keys(hinges).length ? { hinges } : {}), walls, ...(Object.keys(turns).length ? { turns } : {}), ...(Object.keys(lights).length ? { lights } : {}), ...(b.cameras?.mounts?.length ? { cameras: b.cameras } : {}) };
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(serialise(state.box))); } catch { /* private mode */ } }
function load() {
  try { const s = localStorage.getItem(STORE); if (s) return normalise(JSON.parse(s)); } catch { /* ignore */ }
  return normalise(example);
}

// Drop slots that fall outside their wall after a size change.
function prune() {
  for (const f of FACES) {
    const w = state.box.walls[f.name];
    if (!w) continue;
    const { cols, rows } = G.wallGrid(f.name, state.box.size);
    for (const k of Object.keys(w)) { const [r, c] = k.split(',').map(Number); if (r >= rows || c >= cols) delete w[k]; }
    if (!Object.keys(w).length) delete state.box.walls[f.name];
  }
  for (const map of [state.box.turns, state.box.lights]) for (const f of FACES) {
    const t = map[f.name];
    if (!t) continue;
    const { cols, rows } = G.wallGrid(f.name, state.box.size);
    for (const k of Object.keys(t)) { const [r, c] = k.split(',').map(Number); if (r >= rows || c >= cols) delete t[k]; }
    if (!Object.keys(t).length) delete map[f.name];
  }
  if (state.sel?.key) {
    const { cols, rows } = G.wallGrid(state.sel.face, state.box.size), [r, c] = state.sel.key.split(',').map(Number);
    if (r >= rows || c >= cols) state.sel.key = null;
  }
}

// A slot's turn, 0, 90, 180 or 270 degrees (anticlockwise seen from outside): kept only when not 0.
function setTurn(face, key, deg) {
  const turns = state.box.turns;
  if (deg) (turns[face] ||= {})[key] = deg;
  else if (turns[face]) { delete turns[face][key]; if (!Object.keys(turns[face]).length) delete turns[face]; }
}

const typeAt = (face, key) => state.box.walls[face]?.[key] ?? state.box.fill;

// Turns the module in a slot a quarter turn (by: 90 anticlockwise seen from outside, or -90), and
// selects it; a slot with no module has nothing to turn. The next modules of its kind go in turned
// the same way while it is the one being placed.
function turnSlot(face, key, by = 90) {
  const id = typeAt(face, key);
  state.sel = { face, key };
  if (G.noModule(id)) { select(face, key); return; }
  const deg = (G.slotTurnOf(state.box, face, key) + by + 360) % 360;
  setTurn(face, key, deg);
  if (state.brush === id) state.turn = deg;
  changed();
}

// What a click on a slot does: selects it, and places the module picked, if one is.
function clickSlot(face, key) {
  if (state.brush === null) select(face, key);
  else { state.sel = { face, key }; setSlot(face, key, state.brush); }
}
function select(face, key = null) {
  state.sel = face ? { face, key } : null;
  renderSidebar();
  outlineSelection();
}
// The module the next clicks place, or null to only select; picking the one picked puts it down.
function pick(brush) {
  state.brush = brush === state.brush ? null : brush;
  state.turn = 0;
  if (state.brush !== null && state.sel) state.sel.key = null; // the arrows now turn the next one placed
  renderSidebar();
  outlineSelection();
}

// The LED ring of the module in a slot, as ring-lights.js needs it, or null: its LEDs, the hole in
// the face disc over it, and where the LEDs are. (The boards are made for the rat box: a module
// on the mouse box holds none.)
function ringAt(face, key) {
  const mod = modules[typeAt(face, key)];
  const c = mod && G.moduleComponents(mod, sheetCtx()).find((x) => x.leds);
  if (!c) return null;
  const hole = (mod.pieces.face?.features || []).find((f) => f.type === 'circle' && !(f.at?.[0] || f.at?.[1]));
  return { ...c.leds, hole: hole ? hole.d / 2 : 0, disc: 24.5, at: -1.7 };
}
// The colour a slot's ring is lit in: the box file's, else its module's own (a Light is red), else
// null (off).
function lightAt(face, key) {
  const c = state.box.lights[face]?.[key] ?? ringAt(face, key)?.color;
  return !c || c === 'off' ? null : c;
}
// Lights a slot's ring in a colour, or turns it off ('off'); null: back to its module's own.
function setLight(face, key, color) {
  const l = state.box.lights;
  if (color === (ringAt(face, key)?.color ?? 'off')) color = null; // its own already: nothing to save
  if (color) (l[face] ||= {})[key] = color;
  else if (l[face]) { delete l[face][key]; if (!Object.keys(l[face]).length) delete l[face]; }
}
const ringSlots = () => FACES.flatMap((f) => { const { cols, rows } = G.wallGrid(f.name, state.box.size); return Array.from({ length: rows * cols }, (_, i) => [f.name, `${Math.floor(i / cols)},${i % cols}`]); }).filter(([f, k]) => ringAt(f, k));

// Places the brush in a slot, turned as the last one of its kind (Empty and None take no turn).
// A slot given what the fill is goes back to the fill, and follows it if it changes.
function setSlot(face, key, brush) {
  const walls = state.box.walls, was = typeAt(face, key);
  if (brush === state.box.fill) {
    if (walls[face]) { delete walls[face][key]; if (!Object.keys(walls[face]).length) delete walls[face]; }
  } else (walls[face] ||= {})[key] = brush;
  setTurn(face, key, G.noModule(brush) ? 0 : state.turn);
  if (typeAt(face, key) !== was) setLight(face, key, null); // another module: its own colour
  changed();
}

// A wall's lid on or off. Off, the wall is cut in one piece per layer; its modules stay put.
function setLid(face, on) {
  const rest = state.box.noLid.filter((n) => n !== face);
  state.box.noLid = on ? rest : FACES.map((f) => f.name).filter((n) => n === face || rest.includes(n));
  changed();
}

// A wall's built-in vents on or off.
function setVents(face, on) {
  const rest = state.box.vents.filter((n) => n !== face);
  state.box.vents = FACES.map((f) => f.name).filter((n) => rest.includes(n) || (on && n === face));
  changed();
}

// The edge a wall's lid is hinged on (the two latches are on the opposite one).
const hingeOf = (face) => { const { cols, rows } = G.wallGrid(face, state.box.size); return state.box.hinges[face] ?? G.defaultHinge(face, cols, rows); };
function setHinge(face, edge) {
  state.box.hinges[face] = edge;
  changed();
}

function changed({ refit = false } = {}) {
  cams.sync();
  save();
  renderSidebar();
  scheduleBuild(refit);
}

/* ---------------------------------------------------------------- sidebar */


const RING_COLORS = [['off', 'Off'], ['#ffffff', 'White'], ['#ff2a1a', 'Red'], ['#ff8a00', 'Orange'], ['#27e04a', 'Green'], ['#19c8ff', 'Cyan'], ['#2a4bff', 'Blue'], ['#b02aff', 'Purple']];
const sizeInputs = { wide: $('#sizeWide'), deep: $('#sizeDeep'), tall: $('#sizeTall') };

function initSidebar() {
  // one button per sheet (5 mm rat, 3 mm mouse): a toggle; the camera is kept, so the change in size shows
  $('#sheetT').append(...Object.entries(fasteners.bySheetThickness).sort((a, b) => b[0] - a[0]).map(([t, s]) => {
    const b = el('button', { type: 'button', textContent: `${t} mm · ${fasteners.sheets?.[t]?.animal ?? ''} (${s})`, title: `${t} mm sheet, ${s} screws` });
    b.dataset.sheet = t;
    b.addEventListener('click', () => { if (state.box.sheet.thickness !== Number(t)) { state.box.sheet.thickness = Number(t); changed(); } });
    return b;
  }));
  $('#sheetW').addEventListener('change', (e) => { state.box.sheet.width = Number(e.target.value) || 600; changed(); });
  $('#sheetH').addEventListener('change', (e) => { state.box.sheet.height = Number(e.target.value) || 450; changed(); });
  for (const [k, input] of Object.entries(sizeInputs)) {
    Object.assign(input, { min: G.BOX_SIZE.min, max: G.BOX_SIZE.max, step: 1 });
    input.addEventListener('change', () => {
      const v = Math.round(Number(input.value));
      state.box.size[k] = Math.min(G.BOX_SIZE.max, Math.max(G.BOX_SIZE.min, Number.isFinite(v) ? v : G.BOX_SIZE.default));
      prune();
      changed({ refit: true });
    });
  }
  $('#boxName').addEventListener('change', (e) => { state.box.name = e.target.value.trim() || 'Untitled box'; changed(); });

  renderPalette();
  for (const btn of $('#turnGroup').children) btn.addEventListener('click', () => {
    if (state.sel?.key) turnSlot(state.sel.face, state.sel.key, +btn.dataset.by);
    else { state.turn = (state.turn + +btn.dataset.by + 360) % 360; renderSidebar(); }
  });
  const light = (color) => { if (state.sel?.key) { setLight(state.sel.face, state.sel.key, color); changed(); } };
  $('#ringSwatches').append(...RING_COLORS.map(([color, name]) => {
    const b = el('button', { type: 'button', title: name, className: color === 'off' ? 'off' : '' });
    if (color !== 'off') b.style.background = color;
    b.setAttribute('aria-label', name);
    b.dataset.color = color;
    b.addEventListener('click', () => light(color));
    return b;
  }));
  $('#ringColor').addEventListener('change', (e) => light(e.target.value));
  $('#ringAll').addEventListener('click', () => {
    if (!state.sel?.key) return;
    const color = lightAt(state.sel.face, state.sel.key) ?? 'off';
    for (const [f, k] of ringSlots()) setLight(f, k, color);
    changed();
  });
  // The fill goes in every slot not set to a module: slots set to Empty or None take it too.
  $('#fillSel').addEventListener('change', (e) => {
    state.box.fill = e.target.value;
    for (const w of Object.values(state.box.walls)) for (const [k, id] of Object.entries(w)) if (G.noModule(id)) delete w[k];
    changed();
  });
  onMineChange(() => { // your modules changed in the module editor: show them as they are now
    loadMine();
    clearGeometryCache();
    renderPalette();
    renderSidebar();
    scheduleBuild(false);
  });

  $('#lidOn').addEventListener('change', (e) => setLid(FACES[state.face].name, e.target.checked));
  $('#ventsOn').addEventListener('change', (e) => setVents(FACES[state.face].name, e.target.checked));
  $('#hingeT').append(...['left', 'top', 'right', 'bottom'].map((edge) => {
    const b = el('button', { type: 'button', textContent: edge[0].toUpperCase() + edge.slice(1), title: `Hinge the lid on its ${edge} edge (seen from outside); the two latches go on the opposite edge. The lid has the same screw holes on every edge` });
    b.dataset.edge = edge;
    b.addEventListener('click', () => setHinge(FACES[state.face].name, edge));
    return b;
  }));
  $('#wallTabs').append(...FACES.map((f, i) => {
    const b = el('button', { type: 'button' }, f.name, el('span', { className: 'n' }));
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => { state.face = i; select(FACES[i].name); lookAtFace(i); });
    return b;
  }));

  $('#newBtn').addEventListener('click', () => {
    if (!confirm('Start again from the example box? This box is lost unless you saved it.')) return;
    state.box = normalise(example);
    changed({ refit: true });
  });
  $('#saveBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(serialise(state.box), null, 2) + '\n'], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `${state.box.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'box'}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#openBtn').addEventListener('click', () => $('#openInput').click());
  $('#openInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b = JSON.parse(await file.text());
      if (b.schema && b.schema !== 'mbb-box/1') throw new Error(`this is a "${b.schema}" file, not a box file (mbb-box/1)`);
      state.box = normalise(b);
      changed({ refit: true });
    } catch (err) { alert(`Could not open ${file.name}: ${err.message}`); }
  });
}

// The module buttons and the fill list: the library's modules, then yours (✎).
function renderPalette() {
  const brushes = [...Object.keys(modules), G.EMPTY, G.PLAIN];
  const none = el('button', { type: 'button', title: 'Pick no module: a click on a slot only selects it (Esc)' }, '⭦ Select');
  none.setAttribute('role', 'radio');
  none.dataset.brush = '';
  none.addEventListener('click', () => { state.brush = null; renderSidebar(); });
  $('#palette').replaceChildren(none, ...brushes.map((id) => {
    const dot = el('span', { className: `dot${id === G.PLAIN ? ' plain' : id === G.EMPTY ? ' empty' : ''}` });
    if (!G.noModule(id)) dot.style.background = colorOf(id);
    const about = id === G.EMPTY ? 'Empty: no module; the wall keeps its hole for one, left open' : id === G.PLAIN ? 'None: no module, the wall is left solid (no hole)' : isMine(id) ? `${nameOf(id)} (yours, from the module editor; kept in this browser)` : `${nameOf(id)} (${modules[id].origin})`;
    const b = el('button', { type: 'button', title: about }, dot, `${nameOf(id)}${isMine(id) ? ' ✎' : ''}`);
    b.setAttribute('role', 'radio');
    b.dataset.brush = id;
    b.addEventListener('click', () => pick(id));
    return b;
  }));
  const fill = $('#fillSel');
  fill.replaceChildren(...[...Object.keys(modules), G.EMPTY, G.PLAIN].map((id) => el('option', { value: id, textContent: `${nameOf(id)}${isMine(id) ? ' ✎' : ''}` })));
  if (state.box) fill.value = state.box.fill;
}

// What the wall being edited has: its lid, and its built-in vents once the box is built.
function renderWallNote() {
  const face = FACES[state.face].name, hasLid = !state.box.noLid.includes(face), M = state.model, wantVents = state.box.vents.includes(face);
  const vents = M && !M.problems.length ? M.wallFor(state.face).vents.length : 0;
  $('#wallNote').textContent = (hasLid
    ? `Seen from outside. The dashed area is the lid, hinged on its ${hingeOf(face)} edge (solid line) with printed hinges, and latched by two latches on the opposite edge: pull both pegs toward the lid's middle and lift. The lid itself has the same screw holes on every edge, so it fits whichever edge you hinge.`
    : 'Seen from outside. No lid: each layer of this wall is cut in one piece, with no lid cut-out.')
    + (wantVents && M && !M.problems.length && !vents ? ' Vents: none fit in this wall.' : '')
    + (vents ? ` Built in: ${vents} vents at the slot junctions and along the edges, where they fit (not on the lid's edges): slots in the inner layer, a black plug with slots glued into the outer layer turned 45° (off the inner ones), and the pocket it leaves in the middle layer joining them.` : '');
}

function renderSidebar() {
  const b = state.box;
  $('#boxName').value = b.name;
  for (const x of $('#sheetT').children) x.setAttribute('aria-pressed', String(Number(x.dataset.sheet) === b.sheet.thickness));
  $('#sheetW').value = b.sheet.width;
  $('#sheetH').value = b.sheet.height;
  let c = null;
  try { c = sheetCtx(); } catch { /* reported in the summary */ }
  $('#sheetNote').textContent = c ? `A ${c.animal ?? ''} box${c.scale === 1 ? '' : `, ${c.scale} × the size of the rat box`}. ${c.screw.size} nylon screws and nylon hex nuts; every screw hole and nut slot is sized for them.` : '';
  for (const [k, input] of Object.entries(sizeInputs)) input.value = b.size[k];
  $('#sizeNote').textContent = `${G.BOX_SIZE.min} to ${G.BOX_SIZE.max} slots per side, ${c ? +pitch().toFixed(2) : '?'} mm apart.`;
  for (const btn of $('#palette').children) btn.setAttribute('aria-checked', String(btn.dataset.brush === (state.brush ?? '')));
  renderSelection();
  $('#fillSel').value = b.fill;
  [...$('#wallTabs').children].forEach((btn, i) => {
    const { cols, rows } = G.wallGrid(FACES[i].name, b.size);
    btn.classList.toggle('active', i === state.face);
    btn.setAttribute('aria-selected', String(i === state.face));
    btn.querySelector('.n').textContent = `${cols}×${rows}`;
    btn.title = [b.noLid.includes(FACES[i].name) ? 'No lid: this wall is cut in one piece' : '', b.vents.includes(FACES[i].name) ? 'Built-in vents' : ''].filter(Boolean).join('. ');
  });
  const hasLid = !b.noLid.includes(FACES[state.face].name);
  $('#lidOn').checked = hasLid;
  $('#ventsOn').checked = b.vents.includes(FACES[state.face].name);
  $('#hingeField').hidden = !hasLid;
  const hinge = hingeOf(FACES[state.face].name);
  for (const x of $('#hingeT').children) x.setAttribute('aria-pressed', String(x.dataset.edge === hinge));
  renderWallNote();
  renderGrid();
  renderSummary();
  cams.render();
}

// The selected slot, or what the next click places; the turn arrows act on it.
function renderSelection() {
  const { sel, brush } = state, id = sel?.key ? typeAt(sel.face, sel.key) : null;
  const placing = !id && brush !== null && !G.noModule(brush);
  const where = (f, k) => { const [r, c] = k.split(',').map(Number); return `${f}, row ${r + 1}, column ${c + 1}`; };
  // a lever comes back up by its own weight, so it must stand upright
  const needsUpright = (i, { face, key }) => modules[i]?.mechanism?.kind === 'press' && (face === 'top' || face === 'bottom' || !!G.slotTurnOf(state.box, face, key));
  const turned = (d) => (d ? `, turned ${d}°` : '');
  $('#selNote').replaceChildren(...(id ? [el('strong', { textContent: nameOf(id) }), ` · ${where(sel.face, sel.key)}${G.noModule(id) ? '' : turned(G.slotTurnOf(state.box, sel.face, sel.key))}${needsUpright(id, sel) ? '. It works by gravity: only in a side wall, not turned' : ''}`]
    : placing ? ['Next: ', el('strong', { textContent: nameOf(brush) }), turned(state.turn)] : ['No slot selected']));
  for (const b of $('#turnGroup').children) b.disabled = !(id ? !G.noModule(id) : placing);
  const ring = id && ringAt(sel.face, sel.key), color = ring ? lightAt(sel.face, sel.key) ?? 'off' : 'off';
  $('#ringField').hidden = !ring;
  for (const b of $('#ringSwatches').children) b.setAttribute('aria-pressed', String(b.dataset.color === color));
  if (color !== 'off') $('#ringColor').value = color;
}

function renderGrid() {
  const face = FACES[state.face].name;
  const { cols, rows } = G.wallGrid(face, state.box.size);
  const grid = $('#slotGrid');
  grid.replaceChildren();
  grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  grid.style.maxWidth = `${Math.round(300 * Math.min(1, cols / Math.max(cols, rows)))}px`;
  const set = state.box.walls[face] || {};
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const key = `${r},${c}`, id = set[key] ?? state.box.fill, turn = G.noModule(id) ? 0 : G.slotTurnOf(state.box, face, key);
    // the label turns with the module (anticlockwise seen from outside, as the grid is)
    const label = el('span', { className: 'slot-label', textContent: shortOf(id) });
    if (turn) label.style.transform = `rotate(${-turn}deg)`;
    const b = el('button', { type: 'button', className: `slot${state.sel?.face === face && state.sel.key === key ? ' sel' : ''}${id === G.PLAIN ? ' plain' : id === G.EMPTY ? ' empty' : ''}${key in set ? ' set' : ''}${turn ? ' turned' : ''}`, title: `${face}, row ${r + 1}, column ${c + 1}: ${nameOf(id)}${key in set ? '' : ' (fill)'}${turn ? `, turned ${turn}°` : ''}` }, label);
    if (!G.noModule(id)) b.style.background = colorOf(id);
    b.dataset.r = r;
    b.dataset.c = c;
    b.addEventListener('click', () => clickSlot(face, key));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); turnSlot(face, key); });
    grid.append(b);
  }
  // the lid: the inner (rows − 2) × (cols − 2) slots
  if (state.box.noLid.includes(face)) return;
  requestAnimationFrame(() => {
    const a = grid.querySelector('[data-r="1"][data-c="1"]'), z = grid.querySelector(`[data-r="${rows - 2}"][data-c="${cols - 2}"]`);
    if (!a || !z) return;
    const pad = 3;
    grid.append(el('div', { className: `lid-frame hinge-${hingeOf(face)}`, style: `left:${a.offsetLeft - pad}px;top:${a.offsetTop - pad}px;width:${z.offsetLeft + z.offsetWidth - a.offsetLeft + 2 * pad}px;height:${z.offsetTop + z.offsetHeight - a.offsetTop + 2 * pad}px` }));
  });
}

function renderSummary() {
  const M = state.model;
  const probs = $('#problems');
  const list = M?.problems?.length ? M.problems : state.error ? [state.error] : [];
  probs.replaceChildren(...list.map((p) => el('li', { textContent: p })));
  probs.hidden = !list.length;
  const dl = $('#summary');
  dl.replaceChildren();
  const mine = usedIds().filter(isMine);
  $('#mineNote').textContent = mine.length
    ? `Uses your module${mine.length > 1 ? 's' : ''} ${mine.map((id) => `\u201c${nameOf(id)}\u201d`).join(', ')}, kept only in this browser. To build this box or share it, add ${mine.length > 1 ? 'them' : 'it'} to the repo (see the module editor).`
    : '';
  if (!M || M.problems.length) return;
  const row = (k, v, cls = '') => dl.append(el('dt', { textContent: k }), el('dd', { textContent: v, className: cls }));
  const [x, y, z] = M.outside, [ix, iy, iz] = M.half.map((h) => 2 * h);
  row('Outside', `${x.toFixed(0)} × ${z.toFixed(0)} × ${y.toFixed(0)} mm`);
  row('Inside', `${ix.toFixed(0)} × ${iz.toFixed(0)} × ${iy.toFixed(0)} mm`);
  row('', 'wide × deep × tall', 'text');
  row('Sheet', `${M.ctx.thickness} mm, ${M.ctx.animal ?? ''} box, ${M.ctx.screw.size} screws`);
  const total = Object.values(M.counts).reduce((s, n) => s + n, 0);
  row('Modules', String(total));
  for (const [id, n] of Object.entries(M.counts).sort((a, b) => b[1] - a[1])) row(`  ${nameOf(id)}`, String(n));
  if (M.emptySlots) row('Empty slots', String(M.emptySlots));
  row('Slots with None', String(M.plainSlots));
  row('Lids', `${M.lids} of ${FACES.length}`);
  const vents = FACES.reduce((n, f, fi) => n + M.wallFor(fi).vents.length, 0);
  if (vents) row('Vents', `${vents}, built into the ${FACES.filter((f, fi) => M.wallFor(fi).vents.length).map((f) => (f.name === 'top' ? 'ceiling' : `${f.name} wall`)).join(', ')}`);
  // the lids' hinges and latches: printed parts and what to buy
  const bill = new Map();
  FACES.forEach((f, fi) => {
    const w = M.wallFor(fi);
    if (!w.hardware) return;
    const { printed, bought } = G.lidBill(template, M.ctx, w.hardware);
    for (const [name, n] of [...printed.map(([p, n]) => [`print: ${p}`, n]), ...bought]) bill.set(name, (bill.get(name) ?? 0) + n);
  });
  // the wall joints: a screw through each wall's outer layer into the next wall's cross slot, and its nut
  const joints = FACES.reduce((n, f, fi) => n + M.wallFor(fi).joint.parts.filter((p) => p.name === 'joint nut').length, 0);
  if (joints) {
    row('Joint hardware', 'nylon: the nuts drop in through the slits once the walls stand together', 'text');
    row(`  ${joints} ×`, `${M.ctx.screw.size} × ${M.wallFor(0).joint.length} screw`, 'text');
    row(`  ${joints} ×`, `${M.ctx.screw.size} ${M.ctx.screw.nut}`, 'text');
  }
  if (bill.size) {
    row('Lid hardware', 'printed (PETG) and bought, for every lid', 'text');
    for (const [name, n] of bill) row(`  ${n} ×`, name, 'text');
  }
}

/* ------------------------------------------------------------------- 3D */

const stage = $('#stage');
const canvas = $('#canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(35, 1, 1, 1e5);
scene.add(camera);
const key = new THREE.DirectionalLight(0xffffff, 1.4);
key.position.set(0.6, 1, 0.4);
camera.add(key);
const hemi = new THREE.HemisphereLight(0xffffff, 0x9aa4ae, 0.55);
scene.add(hemi);
const setFlat = flatLighting(scene, key, hemi);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.zoomToCursor = true; // scroll toward what is under the pointer (small parts: hinges, latches)
controls.dampingFactor = 0.08;
const world = new THREE.Group();
scene.add(world);
// an animal to scale on the floor: outside `world`, so picking ignores it; the cameras' views show it
const animal = { group: new THREE.Group(), kind: null, made: {}, loader: new GLTFLoader() };
scene.add(animal.group);
// the Cameras panel, on the right (cameras-panel.js); its views leave out the section's caps
const cams = camerasPanel({ $, el, template, fasteners, modules, catalogue, getBox: () => state.box, changed: () => changed(), scene, hideForViews: () => caps.caps,
  // puts the exploded pieces back for the cameras' views; returns what explodes them again
  assembled: () => {
    if (!view.root || !state.explode) return () => {};
    applyExplode(view.root, view.parts, view.stages, 0);
    return () => applyExplode(view.root, view.parts, view.stages, state.explode);
  } });

// the outline round the selected wall and module (selection.js)
const outline = new SelectionOutline(renderer);
const outlineSelection = () => outline.set(view.root, state.sel, pitch());

let buildTimer = 0;
function scheduleBuild(refit) {
  clearTimeout(buildTimer);
  buildTimer = setTimeout(() => build(refit), 30);
}
function build(refit) {
  state.error = null;
  let M;
  try { M = boxModel({ template, fasteners, modules, box: state.box, cameras: catalogue }); } catch (err) { state.error = err.message; console.error(err); }
  if (M) state.model = M;
  renderSummary();
  renderWallNote();
  if (!M || M.problems.length) return;
  world.clear();
  view.parts = [];
  view.root = toThree(M.root, (g) => view.parts.push(g));
  world.add(view.root);
  coverEmpty(view.root, M);
  lightRings(view.root, lightAt, ringAt, M.half, M.ctx.thickness); // before anything measures or moves the pieces
  view.stages = prepareExplode(view.root, view.parts);
  view.mech = prepareMechanisms(view.root);
  const n = mechanismCounts(view.mech);
  $('#lockControl').hidden = !n.lock;
  press.use(view.mech);
  applyMechanisms(view.mech, mechState);
  applyExplode(view.root, view.parts, view.stages, state.explode);
  applyLids();
  if (state.flat) setFlat(true, view.root);
  if (modelsPending()) modelsLoaded().then(() => scheduleBuild(false)); // the components' models
  cams.draw(world);
  placeAnimal();
  updateSection();
  cams.views();
  outlineSelection();
  if (refit) fit();
}
// An unseen surface over each empty slot's hole, in the wall's outer layer: a click on the hole is a
// click on that slot, not on whatever is seen through it, and the selection's outline goes round it.
const unseen = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
function coverEmpty(root, M) {
  const T = M.ctx.thickness, tpl = G.sizedTemplate(template, M.ctx);
  const hole = new THREE.ShapeGeometry(new THREE.Shape(G.soften(tpl.wall.slotHoles.outer, true, G.cornerRadius(tpl)).map(([x, y]) => new THREE.Vector2(x, y))));
  FACES.forEach((f, fi) => {
    const wall = root.children.find((c) => c.userData.face === f.name), w = M.wallFor(fi);
    for (const s of w.slots) {
      if (typeAt(f.name, s.key) !== G.EMPTY) continue;
      const lid = s.lid && w.lid, on = lid ? wall.children.find((c) => c.name === 'lid') : wall;
      const cover = new THREE.Mesh(hole, unseen), g = new THREE.Group();
      cover.userData.pick = cover.userData.noCap = true;
      g.userData.slot = { face: f.name, key: s.key };
      g.position.set(s.x, s.y, T);
      g.add(cover);
      on.children.find((c) => c.name === `${lid ? 'lid' : 'wall'} outer layer`).add(g);
    }
  });
}
// The modules this box uses: its fill and every slot set.
function usedIds() {
  const ids = new Set([state.box.fill]);
  for (const w of Object.values(state.box.walls)) for (const id of Object.values(w)) ids.add(id);
  return [...ids].filter((id) => !G.noModule(id));
}
// The animal in the middle of the floor's inner face, nose toward +x.
function placeAnimal() {
  const a = animal.kind && animal.made[animal.kind];
  animal.group.clear();
  if (!a || !state.model?.half) return;
  a.position.set(0, 0, 0);
  a.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(a);
  a.position.set(-(b.min.x + b.max.x) / 2, -state.model.half[1], -(b.min.z + b.max.z) / 2);
  animal.group.add(a);
}
async function showAnimal(kind) {
  animal.kind = kind;
  document.querySelectorAll('[data-animal]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.animal === kind)));
  const cr = $('#animalCredit');
  cr.hidden = !kind;
  if (kind) {
    const c = RODENTS[kind].credit;
    cr.innerHTML = `${c.what}: <a href="${c.href}" target="_blank" rel="noopener">${c.title}</a> by ${c.by}, <a href="${c.licenseHref}" target="_blank" rel="noopener">${c.license}</a>, ${c.changed}`;
    animal.made[kind] ||= await loadRodent(kind, animal.loader);
    if (animal.kind !== kind) return; // another click has taken over
  }
  placeAnimal();
  cams.views();
}
document.querySelectorAll('[data-animal]').forEach((b) => b.addEventListener('click', () => showAnimal(animal.kind === b.dataset.animal ? null : b.dataset.animal)));
function applyLids() {
  world.traverse((o) => { if (o.name === 'lid') o.visible = !state.hideLids; });
  $('#lidControl').hidden = !view.mech.some((m) => m.mech.kind === 'lid') || state.hideLids;
}
const moveMechanisms = () => { if (view.root) { applyMechanisms(view.mech, mechState); view.root.updateMatrixWorld(true); } };
const press = new PressControl($('#pressControl'), (v) => { mechState.press = v; moveMechanisms(); if (!press.playing) cams.views(); });
$('#lidOpen').addEventListener('input', (e) => { mechState.lid = +e.target.value; moveMechanisms(); cams.views(); });
$('#lockTurn').addEventListener('input', (e) => { mechState.lock = +e.target.value; moveMechanisms(); cams.views(); });

/* -------------------------------------------------------- explode, section */

// The same tools as the viewer (explode.js). Clicking a slot still works when exploded, since
// pieces only move along their wall's normal, and ignores whatever the section cuts away.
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

/* ---------------------------------------------------------------- camera */

function radius() { const s = state.model?.outside || [400, 400, 400]; return 0.5 * Math.hypot(...s) * (1 + 0.6 * state.explode); }
function distance() { return (radius() / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.05; }
let flight = null;
function flyTo(dir) { // the camera stays upright (orbit controls need y up)
  flight = { from: camera.position.clone(), to: dir.clone().normalize().multiplyScalar(distance()), t0: performance.now() };
}
function fit() { flyTo(new THREE.Vector3(1, 0.75, 1.25)); }
function lookAtFace(i) {
  const f = FACES[i], N = new THREE.Vector3(...f.N), W = new THREE.Vector3(...f.W), U = new THREE.Vector3(...f.U);
  // Nearly straight on, tipped a little so the box still reads as 3D. Top and bottom are seen
  // from a little off their wall's 'down' side, so the wall's 'up' is up on screen, as in the grid.
  flyTo(Math.abs(f.N[1]) > 0.5 ? N.clone().addScaledVector(W, -0.35) : N.clone().addScaledVector(W, 0.18).addScaledVector(U, 0.12));
}
$('#isoBtn').addEventListener('click', fit);
$('#faceBtn').addEventListener('click', () => lookAtFace(state.face));
$('#lidsBtn').addEventListener('click', (e) => {
  state.hideLids = !state.hideLids;
  e.currentTarget.setAttribute('aria-pressed', String(state.hideLids));
  applyLids();
  cams.views();
});
$('#flatBtn').addEventListener('click', (e) => {
  state.flat = !state.flat;
  e.currentTarget.setAttribute('aria-pressed', String(state.flat));
  setFlat(state.flat, view.root);
  dimRoom();
});

// The room's light turned down, leaving the LED rings'; not in Flat, which is lit evenly.
function dimRoom() {
  const dim = state.dim && !state.flat;
  scene.environmentIntensity = dim ? 0.1 : 1;
  key.intensity = dim ? 0.12 : 1.4;
  hemi.intensity = state.flat ? 2.6 : dim ? 0.06 : 0.55;
  $('#dimBtn').disabled = !!state.flat;
  cams.views();
}
$('#dimBtn').addEventListener('click', (e) => {
  state.dim = !state.dim;
  e.currentTarget.setAttribute('aria-pressed', String(state.dim));
  dimRoom();
});

/* ---------------------------------------------------- clicking on the box */

const ray = new THREE.Raycaster();
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
// a right-click without a drag (a right-drag pans) turns the module under the pointer
canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 2 || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
  const hit = slotAt(e);
  if (!hit) return;
  state.face = hit.fi;
  turnSlot(FACES[hit.fi].name, hit.key);
});
canvas.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || e.button !== 0) return;
  const hit = slotAt(e);
  if (!hit) { select(null); return; }
  state.face = hit.fi;
  clickSlot(FACES[hit.fi].name, hit.key);
});
// Esc puts the module picked down; again, it clears the selection.
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName ?? '')) return;
  if (state.brush !== null) { state.brush = null; renderSidebar(); } else select(null);
});
canvas.addEventListener('pointermove', (e) => { if (!e.buttons) canvas.style.cursor = slotAt(e) ? 'pointer' : ''; });

// The wall slot under the pointer: the wall hit first, and the slot nearest the hit point.
function slotAt(e) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hits = ray.intersectObject(world, true)
    .filter((h) => !state.section.on || sectionPlane.distanceToPoint(h.point) >= 0)
    .filter((h) => { let o = h.object; while (o) { if (!o.visible) return false; o = o.parent; } return true; });
  if (!hits.length) return null;
  let wall = hits[0].object, frame = null;
  while (wall && !wall.userData.face) { if (wall.userData.mech?.kind === 'lid') frame = wall; wall = wall.parent; }
  if (!wall) return null;
  const fi = FACES.findIndex((f) => f.name === wall.userData.face);
  const { cols, rows } = G.wallGrid(FACES[fi].name, state.box.size);
  // in the wall's frame; a lid's own frame is the wall's when it is shut, so one opened still picks right
  const p = (frame || wall).worldToLocal(hits[0].point.clone());
  const P = pitch(), c = Math.round(p.x / P + (cols - 1) / 2), row = Math.round((rows - 1) / 2 - p.y / P);
  if (c < 0 || c >= cols || row < 0 || row >= rows) return null;
  return { fi, key: `${row},${c}` };
}

/* ------------------------------------------------------------------ loop */

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();
const orient = addOrientation(stage, camera, controls);
renderer.setAnimationLoop((now) => {
  if (flight) {
    const t = Math.min(1, (now - flight.t0) / 450), s = t * t * (3 - 2 * t);
    camera.position.lerpVectors(flight.from, flight.to, s);
    controls.target.set(0, 0, 0);
    if (t >= 1) flight = null;
  }
  controls.update();
  renderer.render(scene, camera);
  outline.render(camera);
  orient.update();
});

state.box = load();
initSidebar();
renderSidebar();
camera.position.set(1, 0.75, 1.25).normalize().multiplyScalar(distance());
dimRoom();
build(true);
cams.sync(); // plans a box whose camera slots have no cameras yet
