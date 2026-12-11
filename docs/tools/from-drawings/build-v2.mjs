// Rebuilds the v2 modular behavioral box in 3D from its laser-cut drawings
// (SolidWorks PDF exports). Every acrylic piece is a traced cut outline, extruded to 5 mm.
//
//   cd docs/tools/from-drawings && npm install && node build-v2.mjs
//
// Reads v2/*.pdf and writes docs/models/v2/box.glb.
//
// The drawings give the three layers of a 5 × 5 wall and a 7 × 5 wall, each with a
// removable lid, and the pieces of five module types. Two things are assumed:
// - the box is 7 × 5 × 5 slots: long walls on four sides, 5 × 5 walls at the ends;
// - a module's pieces stack in sheet order from the inside out, 5 mm each: face disc
//   (inner layer), spring plate (middle), retaining plate (outer), then two back plates.
//   The fit check below supports this: the spring plate turns 0–26° in the middle-layer
//   cavity and passes the outer layer only at 26°, i.e. a twist lock, locked at 0°.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDF, R, THREE, T, LAYERS, log, extrude, mergeAll, shift, bboxOf, interiorPoint, traceFace, onFace, faceSize, faceCentre, FACES, basis, solveJoints, Scene, ACRYLIC } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'docs/models/v2/box.glb');
const WALL_PDF = `${REPO}/v2/Updated_walls_full_set-Lid_Wall_Test_V1_Drawing.pdf`;
const MODULE_PDF = `${REPO}/v2/Module_scale_test_V3_SPRING_MECH_FA_Complete_Set.pdf`;
const PITCH = 75;
const WALL_TOL = 0.12;                // outline simplification (mm); the wall sheets are traced at 0.1 mm
const H = 197.3;                     // inner half-size across 5 slots (as v1): inner layer spans ±(H+T)
const HL = H + PITCH;                // ... and across 7 slots
const SLOT_HOLE = { inner: 49.8, middle: 67.8, outer: 63.8 };
const MODULE_TYPES = ['poke', 'blank', 'light', 'perforated', 'speaker']; // sheet columns, left to right
const PIECE_NAMES = ['inner layer', 'middle layer', 'outer layer', 'back plate 1', 'back plate 2'];

const hullArea = (f) => faceSize(f)[0] * faceSize(f)[1];

/* ------------------------------------------------------------------ walls */

const wallPages = PDF.loadPages(WALL_PDF);
log(`wall drawing: ${wallPages.length} sheets`);

// One sheet = one layer of one wall: the frame, its lid and the slot holes.
function readWall(page, L, cols) {
  const r = R.rasterize(page.subs, page.bb, 0.1);
  const faces = R.label(r).slice(1).filter((f) => !f.border);
  faces.sort((a, b) => b.areaMM - a.areaMM);
  const frame = faces[0];
  const fb = frame.bbMM;
  const hs = SLOT_HOLE[L];
  const slots = faces.filter((f) => { const [w, h] = faceSize(f); return Math.abs(w - hs) < 1.5 && Math.abs(h - hs) < 1.5; });
  const inFrame = slots.filter((f) => { const [x, y] = faceCentre(f); return x > fb[0] && x < fb[2] && y > fb[1] && y < fb[3]; });
  const c = inFrame.reduce((a, f) => [a[0] + faceCentre(f)[0] / inFrame.length, a[1] + faceCentre(f)[1] / inFrame.length], [0, 0]);
  const gridErr = Math.max(...inFrame.map((f) => Math.max(...faceCentre(f).map((v, k) => { const q = (v - c[k]) / PITCH; return Math.abs(q - Math.round(q)) * PITCH; }))));
  // The lid spans the middle (cols - 2) × 3 slots. Where it is drawn apart from the frame, move it in.
  const lidW = (cols - 2) * PITCH, lidH = 3 * PITCH;
  const lid = faces.find((f) => { const [w, h] = faceSize(f); return Math.abs(w - lidW) < 25 && Math.abs(h - lidH) < 25 && f.areaMM < 0.9 * hullArea(f); });
  const lc = faceCentre(lid);
  const clean = (loops) => loops.filter((l, i) => i === 0 || Math.abs(R.signedArea(l)) > 1); // drop drawing specks
  const out = {
    r, frameId: frame.id, lidId: lid.id, centre: c, lidCentre: lc,
    loops: clean(shift(traceFace(r, frame.id, WALL_TOL), ...c)),
    lidLoops: clean(shift(traceFace(r, lid.id, WALL_TOL), ...lc)),
  };
  out.onFrame = (u, v) => onFace(r, frame.id, u + c[0], v + c[1]);
  out.onLid = (u, v) => onFace(r, lid.id, u + lc[0], v + lc[1]);
  const fmt = (f) => faceSize(f).map((v) => v.toFixed(1)).join(' × ');
  const moved = Math.hypot(lc[0] - c[0], lc[1] - c[1]) > 1;
  log(`  ${cols}×5 ${L}: frame ${fmt(frame)}, ${inFrame.length} slot holes on the ${PITCH} mm grid (±${gridErr.toFixed(2)}), lid ${fmt(lid)}${moved ? ' (drawn apart, moved in)' : ''}`);
  return out;
}
const WALLS = { end: {}, long: {} };
LAYERS.forEach((L, li) => { WALLS.end[L] = readWall(wallPages[li], L, 5); WALLS.long[L] = readWall(wallPages[3 + li], L, 7); });

/* ---------------------------------------------------------------- modules */

const modPage = PDF.loadPages(MODULE_PDF)[0];
const mr = R.rasterize(modPage.subs, modPage.bb, 0.1);
const mfaces = R.label(mr).slice(1).filter((f) => !f.border && f.areaMM > 50);
// Material or hole: a region enclosed by an odd number of other outlines is a hole.
const outerLoop = new Map(mfaces.map((f) => { const ls = R.trace(mr, f.id); ls.sort((a, b) => Math.abs(R.signedArea(b)) - Math.abs(R.signedArea(a))); return [f.id, ls[0]]; }));
const pieces = mfaces.filter((f) => {
  const p = interiorPoint(mr, f);
  const depth = mfaces.filter((g) => g !== f && hullArea(g) > hullArea(f) && R.pointInPoly(p, outerLoop.get(g.id))).length;
  return depth % 2 === 0 && Math.min(...faceSize(f)) > 20;
});
const cluster = (vals) => { const s = vals.map(Math.round).sort((a, b) => a - b); const cs = []; for (const v of s) { if (!cs.length || v - cs.at(-1).at(-1) > 25) cs.push([v]); else cs.at(-1).push(v); } return cs.map((q) => q.reduce((a, b) => a + b) / q.length); };
const colX = cluster(pieces.map((f) => faceCentre(f)[0]));
const rowY = cluster(pieces.map((f) => faceCentre(f)[1])).reverse(); // top row first
const nearest = (v, arr) => arr.reduce((bi, a, i) => (Math.abs(a - v) < Math.abs(arr[bi] - v) ? i : bi), 0);
log(`module drawing: ${pieces.length} pieces in ${colX.length} columns × ${rowY.length} rows`);

// Re-trace each piece at 0.05 mm, centred on its bounding box.
function readPiece(f) {
  const b = f.bbMM, box = [b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1];
  const subs = modPage.subs.filter((s) => { const q = bboxOf(s.pts); return q[0] > box[0] - 0.5 && q[1] > box[1] - 0.5 && q[2] < box[2] + 0.5 && q[3] < box[3] + 0.5; });
  const r = R.rasterize(subs, box, 0.05);
  R.label(r);
  const [x, y] = interiorPoint(mr, f);
  const id = r.lab[Math.floor((y - r.oy) / r.res) * r.W + Math.floor((x - r.ox) / r.res)];
  const c = faceCentre(f);
  const loops = shift(traceFace(r, id, 0.05).filter((l, i) => i === 0 || Math.abs(R.signedArea(l)) > 0.3), ...c);
  const samples = []; // material points every 0.2 mm, for the fit check
  for (let j = 0; j < r.H; j += 4) for (let i = 0; i < r.W; i += 4) if (r.lab[j * r.W + i] === id) samples.push([r.ox + (i + 0.5) * r.res - c[0], r.oy + (j + 0.5) * r.res - c[1]]);
  return { size: faceSize(f), loops, samples };
}
const sheet = {}; // sheet[col][row]
for (const f of pieces) (sheet[nearest(faceCentre(f)[0], colX)] ||= {})[nearest(faceCentre(f)[1], rowY)] = readPiece(f);

const modules = {};
MODULE_TYPES.forEach((type, col) => {
  const rows = Object.keys(sheet[col]).map(Number).sort((a, b) => a - b).filter((row) => sheet[col][row].size[0] > 40);
  modules[type] = rows.map((row, k) => ({ name: PIECE_NAMES[k], layer: LAYERS[k] || 'back', z: T * k, ...sheet[col][row] }));
  log(`  ${type}: ${modules[type].map((p) => `${p.name} ${p.size[0].toFixed(1)} mm`).join(', ')}`);
});
const loose = pieces.length - MODULE_TYPES.reduce((n, t) => n + modules[t].length, 0);
if (loose) log(`  ${loose} piece(s) not placed (spiral spring: its position is not in the drawings)`);

// How much of a module piece (mm²) lands on wall or lid material, per layer and slot.
function overlapAt(W, x0, y0, p) {
  let n = 0;
  for (const [x, y] of p.samples) if (W.onFrame(x0 + x, y0 + y) || W.onLid(x0 + x, y0 + y)) n++;
  return n * 0.04;
}
const slotList = (cols) => { const s = []; for (let r = 0; r < 5; r++) for (let c = 0; c < cols; c++) s.push({ r, c, x: (c - (cols - 1) / 2) * PITCH, y: (2 - r) * PITCH, lid: c > 0 && c < cols - 1 && r > 0 && r < 4 }); return s; };
for (const [kind, cols] of [['end', 5], ['long', 7]]) {
  const worst = {};
  for (const type of MODULE_TYPES) for (const p of modules[type].slice(0, 3)) for (const s of slotList(cols)) {
    const mm2 = overlapAt(WALLS[kind][p.layer], s.x, s.y, p);
    if (!worst[p.layer] || mm2 > worst[p.layer].mm2) worst[p.layer] = { mm2, type, slot: `${s.r},${s.c}${s.lid ? ' (lid)' : ''}` };
  }
  log(`  fit in ${kind} walls, worst overlap per layer: ${LAYERS.map((L) => `${L} ${worst[L].mm2.toFixed(1)} mm² (${worst[L].type} @ ${worst[L].slot})`).join(', ')}`);
}

/* ------------------------------------------------------------ box joints */

const HALF = new THREE.Vector3(HL, H, H);              // long axis along x
const kindOf = (fi) => (Math.abs(FACES[fi].N.x) > 0.5 ? 'end' : 'long');
const inWall = (fi, L, u, v) => WALLS[kindOf(fi)][L].onFrame(u, v);
const best = solveJoints(inWall, HALF, FACES.map((f, fi) => (kindOf(fi) === 'end' ? [0, 1, 2, 3] : [0, 2])));
for (const e of best.edges) log(`  edge ${e.edge}: ${e.bad}/${e.n} mismatches`);
log('best orientation', JSON.stringify({ s: best.s, ks: best.ks, mirror: best.mirror }), '(as in v1, the stepped edges fit whichever way round a wall goes)');

/* ----------------------------------------------------------- assemble */

const scene = new Scene({ ...ACRYLIC,
  back: { name: 'acrylic (module back plates)', baseColorFactor: [0.75, 0.77, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.5 },
});
const geoCache = new Map();
const geo = (key, loops) => { if (!geoCache.has(key)) geoCache.set(key, extrude(loops)); return geoCache.get(key); };

// Example layout, as seen from outside each wall: "row,col" from the top-left slot.
const LAYOUT = {
  front: { '1,1': 'speaker', '1,3': 'perforated', '1,5': 'speaker', '2,1': 'light', '2,2': 'poke', '2,3': 'light', '2,4': 'poke', '2,5': 'light' },
  right: { '2,2': 'poke' },
  left: { '2,2': 'poke' },
};
const counters = {};
const wallN = { end: 0, long: 0 };
const root = scene.node('v2 box');
FACES.forEach((f, fi) => {
  const kind = kindOf(fi), cols = kind === 'end' ? 5 : 7;
  const { U, W, N } = basis(f, best.ks[fi], best.mirror);
  const h = Math.abs(N.x) * HALF.x + Math.abs(N.y) * HALF.y + Math.abs(N.z) * HALF.z;
  const hu = Math.abs(f.U.x) * HALF.x + Math.abs(f.U.y) * HALF.y + Math.abs(f.U.z) * HALF.z;
  const hw = Math.abs(f.W.x) * HALF.x + Math.abs(f.W.y) * HALF.y + Math.abs(f.W.z) * HALF.z;
  const wn = scene.add(root, `${kind} wall-${++wallN[kind]}`, Scene.faceTransform(U, W, N));
  LAYERS.forEach((L, li) => scene.add(wn, `wall ${L} layer`, { mesh: scene.mesh(`${kind} wall ${L} layer`, geo(`${kind}|${L}`, WALLS[kind][L].loops), L), translation: [0, 0, h + T * li] }));
  const lid = scene.add(wn, 'lid');
  LAYERS.forEach((L, li) => scene.add(lid, `lid ${L} layer`, { mesh: scene.mesh(`${kind} lid ${L} layer`, geo(`${kind}|lid|${L}`, WALLS[kind][L].lidLoops), L), translation: [0, 0, h + T * li] }));
  for (const s of slotList(cols)) {
    // which slot this is as seen from outside, whatever way round the wall was fitted
    const P = U.clone().multiplyScalar(s.x).addScaledVector(W, s.y);
    const span = (half) => (half > H + 1 ? 3 : 2) * PITCH; // centre of the outermost slot
    const key = `${Math.round((span(hw) - P.dot(f.W)) / PITCH)},${Math.round((P.dot(f.U) + span(hu)) / PITCH)}`;
    const type = (LAYOUT[f.name] || {})[key] || 'blank';
    counters[type] = (counters[type] || 0) + 1;
    const sn = scene.add(s.lid ? lid : wn, `${type} module-${counters[type]}`, { translation: [s.x, s.y, 0] });
    for (const p of modules[type]) scene.add(sn, `${type} module ${p.name}`, { mesh: scene.mesh(`${type} module ${p.name}`, geo(`${type}|${p.name}`, p.loops), p.layer), translation: [0, 0, h + p.z] });
  }
});
log('modules placed', JSON.stringify(counters));

scene.write(OUT, root, 'v2 box', 'modular-behavioral-box v2 rebuild from laser-cut drawings');
