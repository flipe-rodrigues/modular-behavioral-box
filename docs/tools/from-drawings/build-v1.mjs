// Rebuilds the v1 modular behavioral box in 3D from its laser-cut drawings.
// Every acrylic piece is a 2D outline from the PDFs/AI files, extruded to 5 mm.
//
//   cd docs/tools/from-drawings && npm install && node build-v1.mjs
//
// Reads v1-original/ and writes docs/models/v1/box.glb.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDF, R, THREE, T, LAYERS, log, extrude, mergeAll, shift, bboxOf, sizeOf, circle, interiorPoint, traceFace, onFace, FACES, basis, solveJoints, Scene, quatZ, ACRYLIC } from './lib.mjs';

const { load } = PDF;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'docs/models/v1/box.glb');
const WALL_C = [222.5, 227.5];       // centre of the wall on the drawing sheet
const H = 197.3;                     // inner half-size of the cube: inner layer spans ±(H+T)

/* ------------------------------------------------------------- wall sheet */

const wallSrc = load(`${REPO}/v1-original/print/wall/middle.pdf`);
const isLobe = (s) => { const [w, h] = sizeOf(s); return Math.min(w, h) > 10 && Math.max(w, h) > 20; };
const wall = {};
for (const L of LAYERS) {
  const subs = wallSrc.paths.filter((p) => p.layer === L).flatMap((p) => p.subs).filter((s) => s.closed || isLobe(s));
  const r = R.rasterize(subs, [0, 0, 445, 450], 0.1);
  const faces = R.label(r).slice(1).filter((f) => !f.border);
  faces.sort((a, b) => b.areaMM - a.areaMM);
  const wf = faces[0];
  wall[L] = { r, faces, wallId: wf.id, subs, loops: shift(traceFace(r, wf.id, 0.12), ...WALL_C) };
  log(`wall ${L}: ${wall[L].loops.length} loops, ${wall[L].loops.reduce((n, l) => n + l.length, 0)} pts`);
}
const inWall = (f, L, u, v) => onFace(wall[L].r, wall[L].wallId, u + WALL_C[0], v + WALL_C[1]);

// Reference slot for the blank module and lock positions: bottom-right of the grid.
const REF = [WALL_C[0] + 150, WALL_C[1] - 150];
const blank = {};
for (const L of LAYERS) {
  const { r, faces } = wall[L];
  const plate = faces.find((f) => f.areaMM > 1500 && Math.hypot(f.cxMM - REF[0], f.cyMM - REF[1]) < 5);
  blank[L] = extrude(shift(traceFace(r, plate.id, 0.12), ...REF));
}

// Lock pivots: the 12.5 mm holes around the reference slot (outer layer).
const pivots = wall.outer.subs.filter((s) => s.closed).map(sizeOf)
  .filter(([w, h, cx, cy]) => Math.abs(w - 12.5) < 0.3 && Math.abs(h - 12.5) < 0.3 && Math.hypot(cx - REF[0], cy - REF[1]) < 35)
  .map(([, , cx, cy]) => [cx - REF[0], cy - REF[1]]);
log('pivots', JSON.stringify(pivots.map((p) => p.map((v) => +v.toFixed(2)))));
// Direction from each pivot to its cavity in the middle layer (where the foot sits).
const lobes = wall.middle.faces.filter((f) => f.areaMM > 200 && f.areaMM < 500);
const footDir = pivots.map(([px, py]) => {
  const near = lobes.map((f) => ({ f, d: Math.hypot(f.cxMM - REF[0] - px, f.cyMM - REF[1] - py) })).sort((a, b) => a.d - b.d)[0];
  return Math.atan2(near.f.cyMM - REF[1] - py, near.f.cxMM - REF[0] - px);
});
log('foot directions (deg)', footDir.map((a) => ((a * 180) / Math.PI).toFixed(0)).join(' '));

/* ------------------------------------------------------------------ locks */

const lockSrc = load(`${REPO}/v1-original/print/locks/feet.pdf`);
function lockPiece(layer, match) {
  const subs = lockSrc.paths.filter((p) => p.layer === layer).flatMap((p) => p.subs).filter((s) => s.closed);
  const outline = subs.find((s) => match(sizeOf(s)));
  const ob = bboxOf(outline.pts);
  const hole = subs.filter((s) => s !== outline).find((s) => { const [, , cx, cy] = sizeOf(s); return cx > ob[0] && cx < ob[2] && cy > ob[1] && cy < ob[3]; });
  const [, , px, py] = sizeOf(hole);
  const loops = shift([outline.pts, hole.pts], px, py);
  const [, , ocx, ocy] = sizeOf(outline);
  return { geo: extrude(loops.map((l) => R.simplify(l, 0.05))), dir: Math.atan2(ocy - py, ocx - px) };
}
const foot = lockPiece('feet', ([w, h]) => Math.abs(w - 14.85) < 0.2 && Math.abs(h - 19.8) < 0.2);
const knob = lockPiece('handles', ([w, h]) => Math.abs(w - 14.54) < 0.2 && Math.abs(h - 14.54) < 0.2);
const pointer = lockPiece('handles', ([w, h]) => Math.abs(w - 16.3) < 0.2 && Math.abs(h - 19.8) < 0.2);
const spacerGeo = (() => { // M3 hex spacer, 5.5 mm across flats, 20 mm long, 3.2 mm bore
  const hex = Array.from({ length: 6 }, (_, i) => [3.175 * Math.cos((Math.PI / 3) * i), 3.175 * Math.sin((Math.PI / 3) * i)]);
  const bore = circle(0, 0, 1.6, 16).pts.reverse();
  return extrude([hex, bore], 20);
})();

/* --------------------------------------------------------------- modules */

const MODULE_C = [32.5, 417.5];
const PLATE = { outer: 55, middle: 55, inner: 50 };
function typedModule(name) {
  const src = load(`${REPO}/v1-original/drawings/modules/${name}.ai`);
  const out = {};
  for (const L of LAYERS) {
    const subs = src.paths.filter((p) => p.layer === L).flatMap((p) => p.subs).filter((s) => s.closed);
    if (L === 'outer') {
      // the lock holes: replace whatever the drawing has (closed or open) with full circles
      for (let i = subs.length - 1; i >= 0; i--) { const [w, h] = sizeOf(subs[i]); if (Math.abs(w - 12.5) < 0.3 && Math.abs(h - 12.5) < 0.3) subs.splice(i, 1); }
      for (const [px, py] of pivots) subs.push(circle(MODULE_C[0] + px, MODULE_C[1] + py, 6.25));
    }
    const plate = subs.find((s) => { const [w, h, cx, cy] = sizeOf(s); return Math.abs(w - PLATE[L]) < 0.5 && Math.abs(h - PLATE[L]) < 0.5 && Math.hypot(cx - MODULE_C[0], cy - MODULE_C[1]) < 1; });
    const b = [MODULE_C[0] - 34, MODULE_C[1] - 34, MODULE_C[0] + 34, MODULE_C[1] + 34];
    const inPlate = subs.filter((s) => { const bb = bboxOf(s.pts); return bb[0] > b[0] && bb[1] > b[1] && bb[2] < b[2] && bb[3] < b[3]; });
    const r = R.rasterize(inPlate, b, 0.05);
    const faces = R.label(r).slice(1).filter((f) => !f.border && f.areaMM > 0.5);
    const geoms = [];
    for (const f of faces) {
      const p = interiorPoint(r, f);
      if (!R.pointInPoly(p, plate.pts)) continue;
      const depth = inPlate.filter((s) => R.pointInPoly(p, s.pts)).length;
      if (depth % 2 === 1 && f.areaMM > 5) { geoms.push(extrude(shift(traceFace(r, f.id, 0.06), ...MODULE_C))); }
    }
    out[L] = mergeAll(geoms);
    log(`module ${name} ${L}: ${geoms.length} piece(s)`);
  }
  return out;
}
const modules = { blank };
for (const n of ['poke', 'light', 'speaker', 'microphone', 'vent', 'landmark', 'dht11', 'camera']) modules[n] = typedModule(n);

/* ----------------------------------------------------- cube orientation */

const best = solveJoints(inWall, new THREE.Vector3(H, H, H), FACES.map(() => [0, 1, 2, 3]));
for (const e of best.edges) log(`  edge ${e.edge}: ${e.bad}/${e.n} mismatches`);
log('best orientation', JSON.stringify({ s: best.s, ks: best.ks, mirror: best.mirror }));

/* ----------------------------------------------------------- assemble */

const scene = new Scene({ ...ACRYLIC,
  lock: { name: 'acrylic black (locks)', baseColorFactor: [0.04, 0.04, 0.045, 1], metallicFactor: 0, roughnessFactor: 0.45 },
  steel: { name: 'nylon spacer', baseColorFactor: [0.92, 0.91, 0.86, 1], metallicFactor: 0, roughnessFactor: 0.6 },
});
const node = (name, opts) => scene.node(name, opts);
const child = (p, i) => scene.child(p, i);
const useMesh = (name, geo, mat) => scene.mesh(name, geo, mat);

const LAYOUT = { // wall name -> { "row,col": module }
  front: { '1,0': 'speaker', '1,1': 'microphone', '1,2': 'camera', '1,3': 'dht11', '1,4': 'speaker', '2,0': 'light', '2,1': 'poke', '2,2': 'light', '2,3': 'poke', '2,4': 'light', '3,2': 'landmark' },
  top: { '2,1': 'vent', '2,3': 'vent' },
};
const counters = {};
let lockN = 0;
const root = node('v1 box');
FACES.forEach((f, wi) => {
  const { U, W, N } = basis(f, best.ks[wi], best.mirror);
  const wn = child(root, node(`wall-${wi + 1}`, Scene.faceTransform(U, W, N)));
  LAYERS.forEach((L, li) => child(wn, node(`wall ${L} layer`, { mesh: useMesh(`wall ${L} layer`, extrudeCache(L), L), translation: [0, 0, H + T * li] })));
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
    const type = (LAYOUT[f.name] || {})[`${r},${c}`] || 'blank';
    counters[type] = (counters[type] || 0) + 1;
    const sn = child(wn, node(`${type} module-${counters[type]}`, { translation: [-150 + 75 * c, 150 - 75 * r, 0] }));
    LAYERS.forEach((L, li) => child(sn, node(`${type} module ${L} layer`, { mesh: useMesh(`${type} module ${L} layer`, modules[type][L], L), translation: [0, 0, H + T * li] })));
    pivots.forEach(([px, py], pi) => {
      const ln = child(sn, node(`twist-lock-${++lockN}`, { translation: [px, py, 0] }));
      const inward = Math.atan2(-py, -px);
      child(ln, node('lock foot', { mesh: useMesh('lock foot', foot.geo, 'lock'), translation: [0, 0, H + T], rotation: quatZ(footDir[pi] - foot.dir) }));
      child(ln, node('lock spacer (M3, 20 mm)', { mesh: useMesh('lock spacer', spacerGeo, 'steel'), translation: [0, 0, H + T] }));
      child(ln, node('lock handle (pointer)', { mesh: useMesh('lock handle pointer', pointer.geo, 'lock'), translation: [0, 0, H + 3 * T], rotation: quatZ(inward - pointer.dir) }));
      child(ln, node('lock handle (knob)', { mesh: useMesh('lock handle knob', knob.geo, 'lock'), translation: [0, 0, H + 4 * T] }));
    });
  }
});
function extrudeCache(L) { return (wall[L].geo ||= extrude(wall[L].loops)); }
log('modules placed', JSON.stringify(counters), 'locks', lockN);

/* -------------------------------------------------------------- write GLB */

scene.write(OUT, root, 'v1 box', 'modular-behavioral-box v1 rebuild from laser-cut drawings');
