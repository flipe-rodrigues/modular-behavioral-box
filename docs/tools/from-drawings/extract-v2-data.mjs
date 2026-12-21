// One-time import of the v2 drawings into data: the template (module pieces, wall slot holes,
// lid corners, joint rules) and the five core modules (docs/data/v3/). After this, the data
// files are the source of truth. Sizes that depend on the screw (hole fits, nut slots) are
// taken from fasteners.json, whose M3 entry must reproduce the 5 mm drawings.
//
//   cd docs/tools/from-drawings && node extract-v2-data.mjs          # check only
//   cd docs/tools/from-drawings && node extract-v2-data.mjs --write  # write (refuses to overwrite)
//   cd docs/tools/from-drawings && node extract-v2-data.mjs --write --force
//
// Every piece is matched against the drawing: each module piece, and each layer of the 5 × 5
// wall and its lid, rebuilt from the data for 5 mm sheet must land within TOL of the drawn
// outline and holes, or the import fails.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as V from './vector.mjs';

const require = createRequire(import.meta.url);
const PDF = require('./pdf.cjs');
const R = require('./raster.cjs');
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const G = await import(pathToFileURL(resolve(REPO, 'docs/lib/geometry.js')));
const OUT = resolve(REPO, 'docs/data/v3');
const FASTENERS = JSON.parse(readFileSync(`${OUT}/fasteners.json`, 'utf8'));
// the v2 drawings' joint nut pocket (v3 widened it for its nylon nut)
const CTX = G.sheetContext({ thickness: 5 }, { ...FASTENERS, screws: { ...FASTENERS.screws, M3: { ...FASTENERS.screws.M3, jointSlot: { ...FASTENERS.screws.M3.jointSlot, nutWidth: 6.17, nutThickness: 2.15 } } } });
const WRITE = process.argv.includes('--write'), FORCE = process.argv.includes('--force');
const MODULE_PDF = 'v2/Module_scale_test_V3_SPRING_MECH_FA_Complete_Set.pdf';
const WALL_PDF = 'v2/Updated_walls_full_set-Lid_Wall_Test_V1_Drawing.pdf';
const TOL = 0.08;          // mm: rebuilt vs drawn, worst point (the drawings themselves are rounded to 0.035 mm)
const FIT = 0.05;          // mm: how closely a hole must match a circle / rectangle / slot to be called one
const log = (...a) => console.log(...a);
const r2 = (v) => Math.round(v * 100) / 100;
const snap = (v) => (Math.abs(v) < 0.03 ? 0 : r2(v)); // drawing noise around the axes
const pt = ([x, y]) => [snap(x), snap(y)];

/* ------------------------------------------------------------- read sheet */

const page = PDF.loadPages(`${REPO}/${MODULE_PDF}`)[0];
const { loops, open } = V.chainLoops(page.subs);
if (open.length) throw new Error(`${open.length} outlines in the module drawing don't close`);
const found = V.pieces(loops).filter((p) => Math.min(...V.size(p.outline)) > 25);
const cluster = (vals) => { const s = vals.slice().sort((a, b) => a - b); const cs = []; for (const v of s) { if (!cs.length || v - cs.at(-1).at(-1) > 25) cs.push([v]); else cs.at(-1).push(v); } return cs.map((q) => q.reduce((a, b) => a + b) / q.length); };
const colX = cluster(found.map((p) => V.centre(p.outline)[0]));
const rowY = cluster(found.map((p) => V.centre(p.outline)[1])).reverse();
const nearest = (v, arr) => arr.reduce((bi, a, i) => (Math.abs(a - v) < Math.abs(arr[bi] - v) ? i : bi), 0);
// Module axis of a piece: centre of its largest round hole, else of its round outline, else its box.
const axis = (p) => {
  const rounds = p.holes.map((h) => V.asCircle(h, FIT)).filter((c) => c && c.r > 10).sort((a, b) => b.r - a.r);
  return rounds[0] ? rounds[0].c : (V.asCircle(p.outline, FIT)?.c || V.centre(p.outline));
};
const sheet = {};
for (const p of found) {
  const c = axis(p);
  sheet[`${nearest(V.centre(p.outline)[0], colX)},${nearest(V.centre(p.outline)[1], rowY)}`] = { outline: V.move(p.outline, -c[0], -c[1]), holes: p.holes.map((h) => V.move(h, -c[0], -c[1])) };
}

/* ------------------------------------------------------------ fit shapes */

const hausdorff = (A, B) => Math.max(...A.map((p) => V.gap([p], B)), ...B.map((p) => V.gap([p], A)));
const close = (f, loop, tol = FIT) => hausdorff(G.toPolygon(G.featureShape(f, CTX), 0.005), loop) <= tol;
// A screw hole of this size, by its role in fasteners.json (M3, as drawn for 5 mm sheet).
const screwFit = (d) => Object.entries(CTX.screw.holes).find(([, v]) => Math.abs(v - d) < 0.06)?.[0];

// Describe one drawn loop as the simplest feature that matches it.
function describe(loop) {
  const c = V.asCircle(loop, FIT);
  if (c) return { type: 'circle', d: r2(2 * c.r), at: pt(c.c) };
  const [w, h] = V.size(loop), cen = pt(V.centre(loop));
  const tries = [
    { type: 'rect', w: r2(w), h: r2(h), at: cen },
    { type: 'slot', length: r2(Math.max(w, h)), width: r2(Math.min(w, h)), at: cen, ...(h > w ? { angle: 90 } : {}) },
  ];
  for (const f of tries) if (close(f, loop)) return f;
  return { type: 'polygon', points: R.simplify(loop, 0.01).map(pt) };
}

/* -------------------------------------------------------------- template */

const NAMES = ['poke', 'blank', 'light', 'perforated', 'speaker'];
const LABELS = { poke: 'Poke', blank: 'Blank', light: 'Light', perforated: 'Perforated', speaker: 'Speaker' };
const PIECES = [ // sheet rows, in stacking order from the inside of the box
  { id: 'face', name: 'face disc', layer: 'inner', material: 'white' },
  { id: 'spring', name: 'spring plate', layer: 'middle', material: 'black' },
  { id: 'outer', name: 'outer plate', layer: 'outer', material: 'clear' },
  { id: 'back1', name: 'back plate 1', layer: 'back', material: 'any' },
  { id: 'back2', name: 'back plate 2', layer: 'back', material: 'any' },
];
const SCREW_AT = 17.82; // the four module screws sit on a 35.64 mm square

// Template piece: the outline most modules share, and the holes every module has.
const template = { pieces: [] };
const exceptions = {};
PIECES.forEach((meta, row) => {
  const have = NAMES.map((n, col) => [n, sheet[`${col},${row}`]]).filter(([, p]) => p);
  // group outlines that match each other; the biggest group is the template's
  const groups = [];
  for (const [n, p] of have) {
    const g = groups.find((q) => hausdorff(q.loop, p.outline) <= TOL);
    if (g) g.names.push(n); else groups.push({ loop: p.outline, names: [n] });
  }
  groups.sort((a, b) => b.names.length - a.names.length);
  const outline = describe(groups[0].loop);
  for (const g of groups.slice(1)) for (const n of g.names) (exceptions[n] ||= {})[meta.id] = { outline: describe(g.loop), note: `differs from the template's ${meta.name} by up to ${hausdorff(g.loop, groups[0].loop).toFixed(2)} mm in the drawing` };
  // shared holes: the screw holes, present in every module at the screw positions
  const screws = have[0][1].holes.map(describe).filter((f) => f.type === 'circle' && Math.abs(Math.abs(f.at[0]) - SCREW_AT) < 0.1 && Math.abs(Math.abs(f.at[1]) - SCREW_AT) < 0.1);
  const d = r2(screws.reduce((s, f) => s + f.d, 0) / (screws.length || 1));
  const fit = screws.length === 4 ? screwFit(d) : null;
  if (screws.length === 4 && !fit) throw new Error(`${meta.name}: screw holes Ø${d} match no M3 hole size in fasteners.json`);
  const holes = fit ? [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => ({ type: 'screw', fit, at: [sx * SCREW_AT, sy * SCREW_AT] })) : [];
  template.pieces.push({ ...meta, outline, holes, usedBy: have.map(([n]) => n) });
  log(`template ${meta.name}: ${outline.type}${outline.d ? ' Ø' + outline.d : ''}, ${holes.length ? `4 screw holes Ø${d} ("${fit}")` : 'no shared holes'}; ${groups.length > 1 ? `exceptions: ${groups.slice(1).map((g) => g.names.join('/')).join(', ')}` : 'all modules match'}`);
});

/* --------------------------------------------------------------- modules */

const isTemplateHole = (f, tp) => tp.holes.some((h) => f.type === 'circle' && Math.abs(f.d - CTX.screw.holes[h.fit]) < 0.1 && Math.hypot(f.at[0] - h.at[0], f.at[1] - h.at[1]) < 0.1);
const modules = {};
NAMES.forEach((name, col) => {
  const mod = { schema: 'mbb-module/1', id: name, name: LABELS[name], template: 'v3', origin: `core, imported from ${MODULE_PDF}`, pieces: {} };
  template.pieces.forEach((tp, row) => {
    const p = sheet[`${col},${row}`];
    if (!p) return;
    const own = {};
    const ex = exceptions[name]?.[tp.id];
    if (ex) { own.outline = ex.outline; own.note = ex.note; }
    own.features = p.holes.map(describe).filter((f) => !isTemplateHole(f, tp)).sort((a, b) => (a.at?.[1] ?? 0) - (b.at?.[1] ?? 0) || (a.at?.[0] ?? 0) - (b.at?.[0] ?? 0));
    mod.pieces[tp.id] = own;
  });
  // pieces below the template rows belong to this module alone
  for (let row = PIECES.length; row < rowY.length; row++) {
    const p = sheet[`${col},${row}`];
    if (!p) continue;
    mod.extraPieces = [...(mod.extraPieces || []), {
      id: `extra${row - PIECES.length + 1}`, name: `${V.size(p.outline)[0].toFixed(0)} mm piece`, layer: 'back', material: 'any',
      stack: Object.keys(mod.pieces).length + (mod.extraPieces?.length || 0), placementAssumed: true,
      note: 'on the module sheet below this module\'s other pieces; where it goes is not in the drawing, so it is stacked behind them',
      outline: describe(p.outline), holes: p.holes.map(describe),
    }];
  }
  modules[name] = mod;
});

/* ----------------------------------------------------------------- walls */

// The 5 × 5 wall (sheets 1–3): slot holes per layer, and the corners of each lid and of the
// hole it sits in. Everything else about a wall (size, edge joints, screw holes and slots) is
// rule-based (see wallLayers in geometry.js) and is checked against the drawing below.
const PITCH = 75, N = 5;
const wallPages = PDF.loadPages(`${REPO}/${WALL_PDF}`);
const ccw = (l) => (V.area(l) < 0 ? l.slice().reverse() : l);
const drawnWall = G.LAYERS.map((L, k) => {
  const { loops: wl, open: wo } = V.chainLoops(wallPages[k].subs);
  if (wo.length) throw new Error(`${wo.length} outlines in the ${L} wall sheet don't close`);
  const [frame, lid] = V.pieces(wl).sort((a, b) => Math.abs(V.area(b.outline)) - Math.abs(V.area(a.outline)));
  const fc = V.centre(frame.outline), lc = V.centre(lid.outline);
  const mv = (l, c) => ccw(V.move(l, -c[0], -c[1]));
  return { frame: { outline: mv(frame.outline, fc), holes: frame.holes.map((h) => mv(h, fc)) }, lid: { outline: mv(lid.outline, lc), holes: lid.holes.map((h) => mv(h, lc)) } };
});
const lidHalf = ((N - 2) * PITCH) / 2;
// The top-right corner of a lid-like loop, relative to the lid's corner point, anticlockwise.
function cornerOf(loop) {
  const inC = (p) => p[0] > lidHalf - 25 && p[1] > lidHalf - 25;
  let i0 = loop.findIndex((p) => !inC(p));
  const order = [...loop.slice(i0), ...loop.slice(0, i0)];
  // Simplifying treats the run as a ring and may start it anywhere. Start it right after the
  // one big jump (across the corner box), or a corner that bulges out (the outer layer's screw
  // ears) starts halfway round and the four corners join up crossing themselves.
  let run = R.simplify(order.filter(inC), 0.005);
  const jump = run.reduce((best, p, k) => { const q = run[(k + 1) % run.length]; const d = Math.hypot(q[0] - p[0], q[1] - p[1]); return d > best.d ? { k, d } : best; }, { k: -1, d: 0 });
  run = [...run.slice(jump.k + 1), ...run.slice(0, jump.k + 1)];
  return run.map(([x, y]) => [r2(x - lidHalf), r2(y - lidHalf)]);
}
const onGrid = (h) => { const [x, y] = V.centre(h); return [Math.round(x / PITCH) * PITCH, Math.round(y / PITCH) * PITCH]; };
const isSlotHole = (h) => { const [w, hh] = V.size(h); return w > 40 && w < 75 && hh > 40 && hh < 75; };
const wallData = {
  edge: { margin: 2, cornerRadius: 3, note: 'the inside of the box is the slot grid plus margin × sheet thickness on every side; each layer reaches one thickness further than the one inside it, and each edge is half tab, half recessed by one thickness' },
  joint: { slotLayer: 'middle', headLayer: 'outer', depth: 2, headOffset: 1.5, note: 'one screw per edge: through the outer layer of one wall into a cross slot (screw and square nut) in the middle layer of the wall alongside; slot depth and screw line in sheet thicknesses' },
  lid: { screws: { frame: 'middle', lid: 'outer' }, note: 'a lid is the inner (rows − 2) × (cols − 2) slots; its outer layer has ears with screws at the lid corners into the middle frame' },
  slotHoles: {},
};
G.LAYERS.forEach((L, k) => {
  const d = drawnWall[k];
  const holes = [...d.frame.holes.filter(isSlotHole), ...d.lid.holes.filter(isSlotHole)];
  const shape = (h) => { const [gx, gy] = onGrid(h); return V.move(h, -gx, -gy); };
  const ref = shape(holes[0]);
  const spread = Math.max(...holes.map((h) => hausdorff(shape(h), ref)));
  if (spread > TOL) throw new Error(`${L} slot holes differ from each other by ${spread.toFixed(3)} mm`);
  wallData.slotHoles[L] = R.simplify(ref, 0.005).map(pt);
  const lidHole = d.frame.holes.find((h) => V.size(h)[0] > 200);
  wallData.lid[L] = { lid: cornerOf(d.lid.outline), hole: cornerOf(lidHole) };
  log(`wall ${L}: ${holes.length} slot holes alike within ${spread.toFixed(3)} mm (${wallData.slotHoles[L].length} points); lid corner ${wallData.lid[L].lid.length} points, hole corner ${wallData.lid[L].hole.length}`);
});

// Cut in place (decided after the first test coupon, 2026-12): every face disc is the slug
// of the inner layer's slot hole, so its outline is that hole, whatever the drawing says.
{
  const fp = template.pieces.find((q) => q.id === 'face');
  fp.outline = { type: 'polygon', points: wallData.slotHoles.inner };
  fp.note = 'cut in place: the slug of the inner layer\'s slot hole (the drawings had Ø50.2, and Ø49.6 for perforated and speaker; the first test coupon fitted better cut in place)';
  for (const m of Object.values(modules)) if (m.pieces.face) { delete m.pieces.face.outline; delete m.pieces.face.note; }
  for (const n of NAMES) if (exceptions[n]) { delete exceptions[n].face; if (!Object.keys(exceptions[n]).length) delete exceptions[n]; }
}

// Peek holes (asked for after the first test coupon): small holes cut through the outer
// layer over each spring arm's tip when locked, to see the black arm (locked) or the white
// inner layer behind the empty cavity (not locked).
{
  const PEEK_D = 2;
  const springOf = (piece) => G.toPolygon(G.featureShape(piece.outline, CTX), 0.005);
  const sp = template.pieces.find((q) => q.id === 'spring');
  const pts = G.peekPoints(springOf(sp), wallData.slotHoles.middle, wallData.slotHoles.outer);
  const worst = Math.min(...pts.map((q) => q.clearance));
  if (worst < PEEK_D / 2 + 0.2) throw new Error(`peek holes: only ${worst.toFixed(2)} mm from the arm's centre to its edge, too little for Ø${PEEK_D}`);
  wallData.peek = { layer: 'outer', diameter: PEEK_D, at: pts.map((q) => q.at.map(r2)),
    note: `cut through the outer layer over each spring arm's tip when locked: the black arm shows when locked, the white inner layer when not; centred across the arm (${worst.toFixed(2)} mm from its centre to the nearest edge of the arm, the cavity or the opening)` };
  log(`peek holes: Ø${PEEK_D} at ${pts.map((q) => q.at.map((v) => v.toFixed(2)).join(',')).join(' / ')}; ${(worst - PEEK_D / 2).toFixed(2)} mm to spare around the hole (to the arm's edge, the cavity wall or the opening) at the narrowest`);
  for (const [n, m] of Object.entries(modules)) if (m.pieces.spring?.outline) {
    const other = G.peekPoints(springOf(m.pieces.spring), wallData.slotHoles.middle, wallData.slotHoles.outer);
    const off = Math.max(...other.map((q, i) => Math.hypot(q.at[0] - pts[i].at[0], q.at[1] - pts[i].at[1])));
    log(`  ${n}'s spring plate would put them up to ${off.toFixed(2)} mm away`);
  }
}

/* ------------------------------------------------------------ the check */

const tmpl = {
  schema: 'mbb-template/2', id: 'v3', version: 'v3',
  frame: 'millimetres, y up, seen from outside the box, module locked',
  source: [MODULE_PDF, WALL_PDF],
  sheet: 'any thickness listed in fasteners.json; it sets the screw and every thickness-based size',
  assembly: {
    cut: 'matte side up; no kerf compensation',
    inPlace: 'every module piece is cut in place in its wall layer: the face disc on the inner hole\'s line, the spring and outer plates inside their openings at the angle with most clearance (0.15–0.18 mm worked on the first test coupon); lids too',
    engraving: 'inside face of the outer layer: all of the middle-layer cavity outside the outer opening, so the spring plate turns freely; the first coupon was engraved a little shallow (lock slightly stiff)',
    layers: 'a wall\'s three layers (and a lid\'s) are bonded with acrylic solvent glue, aligned in a gluing jig', matte: 'matte faces toward the inside of the box' },
  screws: { pattern: r2(2 * SCREW_AT), note: 'one screw per corner: threads into the spring plate, snug in the outer plate, clearance in the back plates; sizes from fasteners.json' },
  edges: { minRadius: 1, nutBearingRadius: 0.3, note: 'no sharp corners to cut a finger: every corner that points into the material is rounded to minRadius (mm), or as much as a narrow feature allows; the two corners a joint nut bears on get nutBearingRadius, so the nut keeps its grip (see soften in geometry.js)' },
  slot: { pitch: PITCH },
  lock: { insertAngle: 26, lockedAngle: 0, turn: 'clockwise seen from outside', note: 'from the fit of the spring plate in the drawings; see coupon-v2.mjs' },
  pieces: template.pieces,
  wall: wallData,
};
// the drawings have sharp corners: compare them with the generated pieces before rounding
const asDrawn = { ...tmpl, edges: { ...tmpl.edges, minRadius: 0, nutBearingRadius: 0 } };
let worst = 0;
for (const name of NAMES) {
  const parts = G.moduleParts(asDrawn, modules[name], CTX);
  for (const part of parts) {
    const row = part.id.startsWith('extra') ? PIECES.length + Number(part.id.slice(5)) - 1 : PIECES.findIndex((p) => p.id === part.id);
    const drawn = sheet[`${NAMES.indexOf(name)},${row}`];
    // face discs are cut in place now, so their outline is the hole's, not the drawing's
    const dOut = part.id === 'face' ? 0 : hausdorff(G.toPolygon(part.outline, 0.005), drawn.outline);
    if (part.holes.length !== drawn.holes.length) throw new Error(`${name} ${part.name}: ${part.holes.length} holes rebuilt, ${drawn.holes.length} drawn`);
    let dHole = 0;
    for (const h of drawn.holes) {
      const best = Math.min(...part.holes.map((s) => { const q = G.toPolygon(s, 0.005); return Math.hypot(V.centre(q)[0] - V.centre(h)[0], V.centre(q)[1] - V.centre(h)[1]) < 1 ? hausdorff(q, h) : Infinity; }));
      dHole = Math.max(dHole, best);
    }
    worst = Math.max(worst, dOut, dHole);
    if (dOut > TOL || dHole > TOL) throw new Error(`${name} ${part.name}: rebuilt piece is ${Math.max(dOut, dHole).toFixed(3)} mm off the drawing`);
  }
  const feats = Object.values(modules[name].pieces).flatMap((p) => p.features);
  const kinds = feats.reduce((a, f) => ({ ...a, [f.type]: (a[f.type] || 0) + 1 }), {});
  log(`${name}: ${parts.length} pieces, features ${JSON.stringify(kinds)}${exceptions[name] ? `, differs from template in: ${Object.keys(exceptions[name]).join(', ')}` : ''}`);
}
log(`check, modules: every rebuilt piece is within ${worst.toFixed(3)} mm of the drawing (limit ${TOL})`);

// walls: generate the 5 × 5 wall for 5 mm sheet and compare every layer with the drawing
const WALL_TOL = 0.1; // the drawing's slot holes and corners are polylines at 0.035 mm resolution
const gen = G.wallLayers({ ...asDrawn, wall: { ...tmpl.wall, peek: undefined } }, CTX, N, N); // the drawings have no peek holes
let wworst = 0;
const matchHoles = (what, made, drawn) => {
  if (made.length !== drawn.length) throw new Error(`${what}: ${made.length} holes generated, ${drawn.length} drawn`);
  for (const h of drawn) {
    const c = V.centre(h);
    const best = Math.min(...made.map((s) => { const q = G.toPolygon(s, 0.005); const qc = V.centre(q); return Math.hypot(qc[0] - c[0], qc[1] - c[1]) < 1 ? hausdorff(q, h) : Infinity; }));
    if (!(best <= WALL_TOL)) throw new Error(`${what}: a ${V.size(h).map((v) => v.toFixed(2)).join(' × ')} hole at ${c.map((v) => v.toFixed(1))} is ${best.toFixed(3)} mm off`);
    wworst = Math.max(wworst, best);
  }
};
G.LAYERS.forEach((L, k) => {
  for (const part of ['frame', 'lid']) {
    const made = gen.layers[L][part], drawn = drawnWall[k][part];
    const dOut = hausdorff(G.toPolygon(made.outline, 0.005), drawn.outline);
    if (dOut > WALL_TOL) throw new Error(`wall ${L} ${part}: generated outline is ${dOut.toFixed(3)} mm off the drawing`);
    wworst = Math.max(wworst, dOut);
    matchHoles(`wall ${L} ${part}`, made.holes, drawn.holes);
  }
});
log(`check, walls: every layer of the 5 × 5 wall and lid, generated for 5 mm sheet, is within ${wworst.toFixed(3)} mm of the drawing (limit ${WALL_TOL})`);

/* ------------------------------------------------------------- write out */

if (!WRITE) { log('(check only: pass --write to write the data files)'); process.exit(0); }
const files = [[`${OUT}/template.json`, tmpl], ...NAMES.map((n) => [`${OUT}/modules/core/${n}.json`, modules[n]])];
const exists = files.filter(([f]) => existsSync(f));
if (exists.length && !FORCE) throw new Error(`refusing to overwrite ${exists.length} data file(s); they are the source of truth now (use --force to replace them)`);
// compact JSON: one feature or point per line
const json = (o) => JSON.stringify(o, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]').replace(/\{\s+"type": "(circle|rect|slot)",([^{}]*?)\n\s*\}/g, (m) => m.replace(/\s*\n\s*/g, ' ')) + '\n';
for (const [f, o] of files) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, json(o)); log(`wrote ${f.slice(REPO.length + 1)}`); }
