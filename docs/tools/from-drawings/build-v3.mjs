// Builds the v3 modular behavioral box in 3D from data: walls, lids and modules are generated
// for the box file's sheet and size, and every piece is extruded to the sheet thickness.
//
//   cd docs/tools/from-drawings && npm install && node build-v3.mjs
//   BOX=path/to/box.json node build-v3.mjs [repo] [out.glb]   # another box (default: the example)
//
// Reads docs/data/v3/ (template, fasteners, modules, boxes) and writes docs/models/v3/box.glb.
// The sheet thickness picks the screw (fasteners.json); together they size the edge joints,
// screw holes, nut slots and margins (geometry.js). For 5 mm sheet the generated wall matches
// the wall drawing (checked by extract-v2-data.mjs).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { R, THREE, log, extrude, bboxOf, solveJoints, Scene, ACRYLIC, loadModel } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'docs/models/v3/box.glb');
const DATA = resolve(REPO, 'docs/data/v3');
const G = await import(pathToFileURL(resolve(REPO, 'docs/lib/geometry.js')));
const A = await import(pathToFileURL(resolve(REPO, 'docs/lib/assembly.js')));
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
{ // the editor finds modules through modules/index.json: it must list every file, by id
  const index = readJSON(`${DATA}/modules/index.json`);
  for (const dir of ['core', 'community']) {
    const d = `${DATA}/modules/${dir}`;
    const files = existsSync(d) ? readdirSync(d).filter((x) => x.endsWith('.json')).map((x) => x.slice(0, -5)).sort() : [];
    const listed = [...(index[dir] || [])].sort();
    if (files.join() !== listed.join()) throw new Error(`modules/index.json lists ${dir}: [${listed}], the folder has [${files}]`);
    for (const id of files) if (readJSON(`${d}/${id}.json`).id !== id) throw new Error(`modules/${dir}/${id}.json: its id must match its file name`);
  }
}
// every module this box uses must pass the same check as the module editor (holes inside their
// piece, webs at least G.MIN_WEB), for the sheet this box is cut from; others are only noted
{
  const ctx0 = G.sheetContext(BOX.sheet || { thickness: 5 }, fasteners);
  for (const m of Object.values(modFiles)) {
    const found = G.checkModule(template, m, ctx0);
    const errors = found.filter((x) => x.level === 'error');
    const used = BOX.fill === m.id || Object.values(BOX.walls || {}).some((w) => Object.values(w).includes(m.id)) || (!BOX.fill && m.id === 'blank');
    if (errors.length && !used) { log(`  module ${m.id}: does not fit ${ctx0.thickness} mm sheet (${errors[0].text}); this box does not use it`); continue; }
    if (errors.length) throw new Error(`module "${m.id}":\n  ${errors.map((x) => `${x.piece ?? ''}${x.feature != null ? ` hole ${x.feature + 1}` : ''}: ${x.text}`).join('\n  ')}`);
    for (const x of found.filter((y) => y.level === 'warning')) log(`  module ${m.id}, ${x.piece} hole ${x.feature + 1}: ${x.text}`);
  }
}
const M = A.boxModel({ template, fasteners, modules: modFiles, box: BOX, cameras: readJSON(`${DATA}/cameras.json`) });
if (M.problems.length) throw new Error(`box file:\n  ${M.problems.join('\n  ')}`);
const { ctx, size, modules } = M;
const T = ctx.thickness;
const half = new THREE.Vector3(...M.half);
log(`box: ${size.wide} wide × ${size.deep} deep × ${size.tall} tall slots, ${T} mm sheet (${ctx.animal}, scale ${ctx.scale}), ${ctx.screw.size} screws; outside ${M.outside.map((v) => v.toFixed(1)).join(' × ')} mm`);
log(`modules: ${Object.entries(modules).map(([k, v]) => `${k} (${v.length} pieces)`).join(', ')}`);

// Fit check: each locking piece, locked, against its layer's slot hole (sampled every 0.2 mm).
// The spring arms press slightly on the cavity when locked, so the middle layer shows a
// small overlap by design.
{
  const worst = {};
  for (const [type, parts] of Object.entries(modules)) for (const p of parts.filter((q) => G.LAYERS.includes(q.layer))) {
    const [outline, ...holes] = p.loops, b = bboxOf(outline), hole = G.sizedTemplate(template, ctx).wall.slotHoles[p.layer];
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

// The edges interlock if, along every corner, exactly one of the two walls owns each point.
// The pinwheel edges look the same turned a quarter, so only the handedness is in question.
const outlines = new Map();
const inWall = (fi, L, u, v) => {
  const w = M.wallFor(fi), k = `${w.cols}x${w.rows}|${L}`;
  if (!outlines.has(k)) outlines.set(k, G.toPolygon(w.layers[L].frame.outline, 0.05));
  return R.pointInPoly([u, v], outlines.get(k));
};
const best = solveJoints(inWall, half, A.FACES.map(() => [0]), T);
const worstEdge = best.edges.reduce((m, e) => Math.max(m, e.bad / e.n), 0);
log(`  joints: ${best.edges.length} edges, worst ${(100 * worstEdge).toFixed(1)} % of points owned by both walls or neither (rounded corners)${best.mirror ? ', MIRRORED' : ''}`);
if (best.mirror) throw new Error('the walls only interlock mirrored: the template\'s edge handedness is wrong for this box');

/* -------------------------------------------------------------- assemble */

const scene = new Scene({ ...ACRYLIC,
  back: { name: 'acrylic (module back plates)', baseColorFactor: [0.75, 0.77, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.5 },
  opal: { name: 'acrylic opal (poke lens)', baseColorFactor: [0.95, 0.95, 0.93, 0.8], metallicFactor: 0, roughnessFactor: 0.3, alphaMode: 'BLEND', doubleSided: true },
  printed: { name: 'printed (lid hinges and latches)', baseColorFactor: [0.85, 0.51, 0.17, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  nylon: { name: 'nylon (wall joint screws and nuts)', baseColorFactor: [0.85, 0.51, 0.17, 1], metallicFactor: 0, roughnessFactor: 0.6 }, // as the printed parts
  score: { name: 'scored line (frosted acrylic)', baseColorFactor: [0.97, 0.97, 0.96, 0.85], metallicFactor: 0, roughnessFactor: 0.95, alphaMode: 'BLEND' },
  metal: { name: 'steel', baseColorFactor: [0.64, 0.67, 0.7, 1], metallicFactor: 0.85, roughnessFactor: 0.32 },
  spring: { name: 'spring steel', baseColorFactor: [0.72, 0.57, 0.35, 1], metallicFactor: 0.8, roughnessFactor: 0.35 },
});
const geoCache = new Map();
// the modules' components (circuit boards, speakers): one mesh per colour, shared by every module
const models = new Map();
const collect = (node) => { if (node.model) models.set(node.model.url, null); (node.children || []).forEach(collect); };
collect(M.root);
for (const url of models.keys()) models.set(url, await loadModel(resolve(REPO, 'docs', url)));
if (models.size) log(`components: ${[...models.keys()].join(', ')}`);
const write = (node) => {
  const opts = {};
  if (node.basis) Object.assign(opts, Scene.faceTransform(...node.basis.map((v) => new THREE.Vector3(...v))));
  if (node.translation) opts.translation = node.translation;
  if (node.rotation) opts.rotation = node.rotation;
  if (node.mech) opts.extras = { mech: node.mech }; // the lids' hinges and the modules' lock turn (mechanisms.js)
  if (node.model) {
    const idx = scene.node(node.name, opts);
    models.get(node.model.url).forEach(({ key, material, geo }, k) => {
      const mat = scene.material(`${node.model.url}|${key}`, material);
      scene.add(idx, `${node.model.name}_${k + 1}`, { mesh: scene.mesh(`${node.model.name}_${k + 1}`, geo, mat, `${node.model.url}|${key}`) });
    });
    return idx;
  }
  if (node.mesh) {
    const m = node.mesh;
    if (!geoCache.has(m.key)) {
      // nothing we cut or print sharp enough to cut a finger (see edges in template.json); bought
      // parts (screws, nuts, springs) are as they come
      const sharp = m.material === 'metal' || m.material === 'spring' || m.material === 'nylon' ? [] : m.loops.flatMap((l, k) => G.sharpCorners(l, k > 0));
      if (sharp.length) throw new Error(`${m.name}: ${sharp.length} sharp corner(s), e.g. at ${sharp[0].at.map((v) => v.toFixed(2))} (a Ø${2 * G.SAFE_RADIUS} mm disc stays ${sharp[0].gap.toFixed(2)} mm short of it)`);
      geoCache.set(m.key, extrude(m.loops, m.depth));
    }
    opts.mesh = scene.mesh(m.name, geoCache.get(m.key), m.material, m.id);
  }
  const idx = scene.node(node.name, opts);
  for (const c of node.children || []) scene.child(idx, write(c));
  return idx;
};
const root = write(M.root);
log('modules placed', JSON.stringify(M.counts), M.plainSlots ? `, ${M.plainSlots} plain slots` : '', M.emptySlots ? `, ${M.emptySlots} empty slots` : '');

scene.write(OUT, root, 'v3 box', `modular-behavioral-box v3, generated from data (${T} mm sheet, ${ctx.screw.size})`);
