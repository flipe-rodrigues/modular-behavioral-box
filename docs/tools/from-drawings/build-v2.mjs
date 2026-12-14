// Builds the v2 modular behavioral box in 3D from data: walls, lids and modules are generated
// for the box file's sheet and size, and every piece is extruded to the sheet thickness.
//
//   cd docs/tools/from-drawings && npm install && node build-v2.mjs
//   BOX=path/to/box.json node build-v2.mjs [repo] [out.glb]   # another box (default: the example)
//
// Reads docs/data/v2/ (template, fasteners, modules, boxes) and writes docs/models/v2/box.glb.
// The sheet thickness picks the screw (fasteners.json); together they size the edge joints,
// screw holes, nut slots and margins (geometry.js). For 5 mm sheet the generated wall matches
// the wall drawing (checked by extract-v2-data.mjs).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { R, THREE, log, extrude, bboxOf, FACES, basis, solveJoints, Scene, ACRYLIC } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'docs/models/v2/box.glb');
const DATA = resolve(REPO, 'docs/data/v2');
const G = await import(pathToFileURL(resolve(REPO, 'docs/lib/geometry.js')));
const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));

/* ------------------------------------------------------------------ data */

const template = readJSON(`${DATA}/template.json`);
const fasteners = readJSON(`${DATA}/fasteners.json`);
const BOX = readJSON(process.env.BOX || `${DATA}/boxes/example.json`);
const modFiles = {};
for (const dir of ['core', 'community']) {
  const d = `${DATA}/modules/${dir}`;
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d).filter((x) => x.endsWith('.json'))) { const m = readJSON(`${d}/${f}`); modFiles[m.id] = m; }
}
{
  const problems = G.checkBox(BOX, new Set(Object.keys(modFiles)), fasteners);
  if (problems.length) throw new Error(`box file:\n  ${problems.join('\n  ')}`);
}
const ctx = G.sheetContext(BOX.sheet, fasteners);
const T = ctx.thickness, P = template.slot.pitch;
const size = { wide: 5, deep: 5, tall: 5, ...BOX.size };
const fill = BOX.fill ?? 'blank';
const inside = (n) => (n * P) / 2 + template.wall.edge.margin * T; // half the inside of the box across n slots
const half = new THREE.Vector3(inside(size.wide), inside(size.tall), inside(size.deep));
log(`box: ${size.wide} wide × ${size.deep} deep × ${size.tall} tall slots, ${T} mm sheet, ${ctx.screw.size} screws; outside ${['x', 'y', 'z'].map((a) => (2 * (half[a] + 3 * T)).toFixed(1)).join(' × ')} mm`);

/* --------------------------------------------------------------- modules */

const NAME_BY_LAYER = { inner: 'inner layer', middle: 'middle layer', outer: 'outer layer' };
const loopsOf = (outline, holes) => [G.toPolygon(outline, 0.02), ...holes.map((h) => G.toPolygon(h, 0.02))];
const modules = {};
for (const [id, mod] of Object.entries(modFiles)) {
  modules[id] = G.moduleParts(template, mod, ctx).map((p) => ({ ...p, name: NAME_BY_LAYER[p.layer] || p.name, loops: loopsOf(p.outline, p.holes) }));
}
log(`modules: ${Object.entries(modules).map(([k, v]) => `${k} (${v.length} pieces)`).join(', ')}`);

// Fit check: each locking piece, locked, against its layer's slot hole (sampled every 0.2 mm).
// The spring arms press slightly on the cavity when locked, so the middle layer shows a
// small overlap by design.
{
  const worst = {};
  for (const [type, parts] of Object.entries(modules)) for (const p of parts.filter((q) => G.LAYERS.includes(q.layer))) {
    const [outline, ...holes] = p.loops, b = bboxOf(outline), hole = template.wall.slotHoles[p.layer];
    let n = 0;
    for (let x = b[0]; x <= b[2]; x += 0.2) for (let y = b[1]; y <= b[3]; y += 0.2) {
      if (R.pointInPoly([x, y], outline) && !holes.some((h) => R.pointInPoly([x, y], h)) && !R.pointInPoly([x, y], hole)) n++;
    }
    const mm2 = n * 0.04;
    if (!worst[p.layer] || mm2 > worst[p.layer].mm2) worst[p.layer] = { mm2, type };
  }
  log(`  fit, worst overlap with the wall per layer: ${G.LAYERS.map((L) => `${L} ${worst[L].mm2.toFixed(1)} mm² (${worst[L].type})`).join(', ')}`);
}

/* ----------------------------------------------------------------- walls */

const LAYOUT = BOX.walls || {};
const typeAt = (face, key) => LAYOUT[face]?.[key] ?? fill;
const wallCache = new Map();
function wallFor(f) {
  const { cols, rows } = G.wallGrid(f.name, size);
  const plain = new Set();
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (typeAt(f.name, `${r},${c}`) === G.PLAIN) plain.add(`${r},${c}`);
  const key = `${cols}x${rows}|${[...plain].sort().join(';')}`;
  if (!wallCache.has(key)) wallCache.set(key, { key, cols, rows, plain, ...G.wallLayers(template, ctx, cols, rows, plain) });
  return wallCache.get(key);
}

// The edges interlock if, along every corner, exactly one of the two walls owns each point.
// The pinwheel edges look the same turned a quarter, so only the handedness is in question.
const outlines = new Map();
const inWall = (fi, L, u, v) => {
  const w = wallFor(FACES[fi]), k = `${w.cols}x${w.rows}|${L}`;
  if (!outlines.has(k)) outlines.set(k, G.toPolygon(w.layers[L].frame.outline, 0.05));
  return R.pointInPoly([u, v], outlines.get(k));
};
const best = solveJoints(inWall, half, FACES.map(() => [0]), T);
const worstEdge = best.edges.reduce((m, e) => Math.max(m, e.bad / e.n), 0);
log(`  joints: ${best.edges.length} edges, worst ${(100 * worstEdge).toFixed(1)} % of points owned by both walls or neither (rounded corners)${best.mirror ? ', MIRRORED' : ''}`);
if (best.mirror) throw new Error('the walls only interlock mirrored: the template\'s edge handedness is wrong for this box');

/* -------------------------------------------------------------- assemble */

const scene = new Scene({ ...ACRYLIC,
  back: { name: 'acrylic (module back plates)', baseColorFactor: [0.75, 0.77, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.5 },
});
const geoCache = new Map();
const geo = (key, loops) => { if (!geoCache.has(key)) geoCache.set(key, extrude(loops)); return geoCache.get(key); };
const counters = {};
let plainSlots = 0;
const root = scene.node('v2 box');
FACES.forEach((f, fi) => {
  const { U, W, N } = basis(f, 0, false);
  const h = Math.abs(N.x) * half.x + Math.abs(N.y) * half.y + Math.abs(N.z) * half.z;
  const w = wallFor(f);
  const tag = w.plain.size ? ` (${w.plain.size} plain)` : '';
  plainSlots += w.plain.size;
  const wn = scene.add(root, `wall-${fi + 1}`, Scene.faceTransform(U, W, N));
  const layer = (parent, part, L, li) => {
    const { outline, holes } = w.layers[L][part];
    const name = `${part === 'frame' ? 'wall' : 'lid'} ${L} layer`;
    scene.add(parent, name, { mesh: scene.mesh(`${name}${tag}`, geo(`${w.key}|${part}|${L}`, loopsOf(outline, holes)), L, `${name}|${w.key}`), translation: [0, 0, h + T * li] });
  };
  G.LAYERS.forEach((L, li) => layer(wn, 'frame', L, li));
  const lid = scene.add(wn, 'lid');
  G.LAYERS.forEach((L, li) => layer(lid, 'lid', L, li));
  for (const s of w.slots) {
    const type = typeAt(f.name, s.key);
    if (type === G.PLAIN) continue;
    counters[type] = (counters[type] || 0) + 1;
    const sn = scene.add(s.lid ? lid : wn, `${type} module-${counters[type]}`, { translation: [s.x, s.y, 0] });
    for (const p of modules[type]) scene.add(sn, `${type} module ${p.name}`, { mesh: scene.mesh(`${type} module ${p.name}`, geo(`${type}|${p.name}`, p.loops), p.layer), translation: [0, 0, h + p.z] });
  }
});
log('modules placed', JSON.stringify(counters), plainSlots ? `, ${plainSlots} plain slots` : '');

scene.write(OUT, root, 'v2 box', `modular-behavioral-box v2, generated from data (${T} mm sheet, ${ctx.screw.size})`);
