// Rebuilds the v2 modular behavioral box in 3D: walls from the laser-cut wall drawing,
// modules and layout from data. Every acrylic piece is extruded to its sheet thickness.
//
//   cd docs/tools/from-drawings && npm install && node build-v2.mjs
//   BOX=path/to/box.json node build-v2.mjs     # another layout (default: the example box)
//
// Reads v2/Updated_walls_full_set-Lid_Wall_Test_V1_Drawing.pdf (sheets 1–3: the 5 × 5 wall
// with its 3 × 3 lid), docs/data/v2/rat/ (template, modules, boxes), and writes
// docs/models/v2/box.glb. Only 5 × 5 × 5 boxes for now: the walls still come from the drawing.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PDF, R, THREE, T, LAYERS, log, extrude, mergeAll, shift, bboxOf, interiorPoint, traceFace, onFace, faceSize, faceCentre, FACES, basis, solveJoints, Scene, ACRYLIC } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'docs/models/v2/box.glb');
const WALL_PDF = `${REPO}/v2/Updated_walls_full_set-Lid_Wall_Test_V1_Drawing.pdf`;
const PITCH = 75;
const WALL_TOL = 0.12;                // outline simplification (mm); the wall sheets are traced at 0.1 mm
const H = 197.3;                     // inner half-size across 5 slots (as v1): inner layer spans ±(H+T)
const SLOT_HOLE = { inner: 49.8, middle: 67.8, outer: 63.8 };
const DATA = resolve(REPO, 'docs/data/v2/rat');

const hullArea = (f) => faceSize(f)[0] * faceSize(f)[1];

/* ------------------------------------------------------------------ walls */

const wallPages = PDF.loadPages(WALL_PDF);
log(`wall drawing: ${wallPages.length} sheets`);

// One sheet = one layer of the wall: the frame, its lid and the slot holes.
function readWall(page, L, cols = 5) {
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
const WALL = {};
LAYERS.forEach((L, li) => { WALL[L] = readWall(wallPages[li], L); });

/* ---------------------------------------------------------------- modules */

// Template plus each module's features (docs/data/v2/rat/modules/{core,community}).
const G = await import(pathToFileURL(resolve(REPO, 'docs/lib/geometry.js')));
const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));
const template = readJSON(`${DATA}/template.json`);
const BOX = readJSON(process.env.BOX || `${DATA}/boxes/example.json`);
const NAME_BY_LAYER = { inner: 'inner layer', middle: 'middle layer', outer: 'outer layer' };
const modules = {};
for (const dir of ['core', 'community']) {
  const d = `${DATA}/modules/${dir}`;
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d).filter((x) => x.endsWith('.json'))) {
    const mod = readJSON(`${d}/${f}`);
    modules[mod.id] = G.moduleParts(template, mod).map((p) => ({
      ...p, name: NAME_BY_LAYER[p.layer] || p.name,
      loops: [G.toPolygon(p.outline, 0.02), ...p.holes.map((h) => G.toPolygon(h, 0.02))],
    }));
  }
}
log(`modules: ${Object.entries(modules).map(([k, v]) => `${k} (${v.length} pieces)`).join(', ')}`);
{
  const problems = G.checkBox(BOX, new Set(Object.keys(modules)));
  if (problems.length) throw new Error(`box file:\n  ${problems.join('\n  ')}`);
  const { wide, deep, tall } = BOX.size;
  if (wide !== 5 || deep !== 5 || tall !== 5) throw new Error(`box is ${wide} × ${deep} × ${tall}: only 5 × 5 × 5 can be built until the walls are generated from data`);
}

// Fit check: every locking piece, at the locked angle, against wall and lid material in
// every slot (sampled every 0.2 mm). The spring arms press slightly on the cavity when
// locked, so the middle layer shows a small overlap by design.
const slotList = (cols) => { const s = []; for (let r = 0; r < 5; r++) for (let c = 0; c < cols; c++) s.push({ r, c, x: (c - (cols - 1) / 2) * PITCH, y: (2 - r) * PITCH, lid: c > 0 && c < cols - 1 && r > 0 && r < 4 }); return s; };
{
  const worst = {};
  for (const [type, parts] of Object.entries(modules)) for (const p of parts.filter((q) => LAYERS.includes(q.layer))) {
    const [outline, ...holes] = p.loops, b = bboxOf(outline), pts = [];
    for (let x = b[0]; x <= b[2]; x += 0.2) for (let y = b[1]; y <= b[3]; y += 0.2) if (R.pointInPoly([x, y], outline) && !holes.some((h) => R.pointInPoly([x, y], h))) pts.push([x, y]);
    for (const s of slotList(5)) {
      const W = WALL[p.layer];
      const mm2 = pts.filter(([x, y]) => W.onFrame(s.x + x, s.y + y) || W.onLid(s.x + x, s.y + y)).length * 0.04;
      if (!worst[p.layer] || mm2 > worst[p.layer].mm2) worst[p.layer] = { mm2, type, slot: `${s.r},${s.c}${s.lid ? ' (lid)' : ''}` };
    }
  }
  log(`  fit, worst overlap with the wall per layer: ${LAYERS.map((L) => `${L} ${worst[L].mm2.toFixed(1)} mm² (${worst[L].type} @ ${worst[L].slot})`).join(', ')}`);
}

/* ------------------------------------------------------------ box joints */

const inWall = (fi, L, u, v) => WALL[L].onFrame(u, v);
const best = solveJoints(inWall, new THREE.Vector3(H, H, H), FACES.map(() => [0, 1, 2, 3]));
for (const e of best.edges) log(`  edge ${e.edge}: ${e.bad}/${e.n} mismatches`);
log('best orientation', JSON.stringify({ s: best.s, ks: best.ks, mirror: best.mirror }), '(as in v1, the stepped edges fit whichever way round a wall goes)');

/* ----------------------------------------------------------- assemble */

const scene = new Scene({ ...ACRYLIC,
  back: { name: 'acrylic (module back plates)', baseColorFactor: [0.75, 0.77, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.5 },
});
const geoCache = new Map();
const geo = (key, loops) => { if (!geoCache.has(key)) geoCache.set(key, extrude(loops)); return geoCache.get(key); };

// Layout from the box file: per wall, "row,col" from the top-left slot as seen from outside.
// A "plain" slot gets no module, and every wall layer is left solid there (its slot hole is
// dropped), so walls with plain slots get their own meshes.
const LAYOUT = BOX.walls;
const solid = (loops, plain) => loops.filter((l, i) => i === 0 || !plain.some(([x, y]) => R.pointInPoly([x, y], l)));
const plainKey = (plain) => plain.map(([x, y]) => `${x},${y}`).join(';');
const counters = {};
let plainWalls = 0, plainSlots = 0;
const root = scene.node('v2 box');
FACES.forEach((f, fi) => {
  const { U, W, N } = basis(f, best.ks[fi], best.mirror);
  const h = H;
  const wn = scene.add(root, `wall-${fi + 1}`, Scene.faceTransform(U, W, N));
  const slots = slotList(5).map((s) => {
    // which slot this is as seen from outside, whatever way round the wall was fitted
    const P = U.clone().multiplyScalar(s.x).addScaledVector(W, s.y);
    const key = `${Math.round((2 * PITCH - P.dot(f.W)) / PITCH)},${Math.round((P.dot(f.U) + 2 * PITCH) / PITCH)}`;
    return { ...s, type: (LAYOUT[f.name] || {})[key] || BOX.fill };
  });
  const plain = slots.filter((s) => s.type === G.PLAIN).map((s) => [s.x, s.y]);
  const pk = plainKey(plain), tag = pk ? ` (${plain.length} plain)` : '';
  if (pk) { plainWalls++; plainSlots += plain.length; }
  LAYERS.forEach((L, li) => scene.add(wn, `wall ${L} layer`, { mesh: scene.mesh(`wall ${L} layer${tag}`, geo(`wall|${L}|${pk}`, solid(WALL[L].loops, plain)), L, `wall ${L}|${pk}`), translation: [0, 0, h + T * li] }));
  const lid = scene.add(wn, 'lid');
  LAYERS.forEach((L, li) => scene.add(lid, `lid ${L} layer`, { mesh: scene.mesh(`lid ${L} layer${tag}`, geo(`lid|${L}|${pk}`, solid(WALL[L].lidLoops, plain)), L, `lid ${L}|${pk}`), translation: [0, 0, h + T * li] }));
  for (const s of slots) {
    const type = s.type;
    if (type === G.PLAIN) continue;
    counters[type] = (counters[type] || 0) + 1;
    const sn = scene.add(s.lid ? lid : wn, `${type} module-${counters[type]}`, { translation: [s.x, s.y, 0] });
    for (const p of modules[type]) scene.add(sn, `${type} module ${p.name}`, { mesh: scene.mesh(`${type} module ${p.name}`, geo(`${type}|${p.name}`, p.loops), p.layer), translation: [0, 0, h + p.z] });
  }
});
log('modules placed', JSON.stringify(counters), plainSlots ? `, ${plainSlots} plain slots on ${plainWalls} walls` : '');

scene.write(OUT, root, 'v2 box', 'modular-behavioral-box v2 rebuild from laser-cut drawings');
