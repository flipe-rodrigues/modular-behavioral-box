// Rebuilds the v1 modular behavioral box in 3D from its laser-cut drawings.
// Every acrylic piece is a 2D outline from the PDFs/AI files, extruded to 5 mm.
//
//   cd docs/tools/v1-from-drawings && npm install && node build.mjs
//
// Reads v1-original/ and writes docs/models/v1/box.glb.
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const require = createRequire(import.meta.url);
const { load } = require('./pdf.cjs');
const R = require('./raster.cjs');

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'docs/models/v1/box.glb');
const T = 5;                         // acrylic thickness (mm)
const WALL_C = [222.5, 227.5];       // centre of the wall on the drawing sheet
const H = 197.3;                     // inner half-size of the cube: inner layer spans ±(H+T)
const LAYERS = ['inner', 'middle', 'outer'];
const log = (...a) => console.log(...a);

/* ---------------------------------------------------------------- geometry */

function extrude(loops, depth = T) {
  const withArea = loops.map((l) => ({ l, a: R.signedArea(l) }));
  withArea.sort((p, q) => Math.abs(q.a) - Math.abs(p.a));
  const outer = withArea[0].a > 0 ? withArea[0].l : withArea[0].l.slice().reverse();
  const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const { l, a } of withArea.slice(1)) {
    const hole = a < 0 ? l : l.slice().reverse();
    shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
  }
  let g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4, steps: 1 });
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  return g;
}

function mergeAll(geoms) {
  return geoms.length === 1 ? geoms[0] : mergeVertices(mergeGeometries(geoms), 1e-4);
}

const shift = (loops, dx, dy) => loops.map((l) => l.map(([x, y]) => [x - dx, y - dy]));
const bboxOf = (pts) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const sizeOf = (s) => { const b = bboxOf(s.pts); return [b[2] - b[0], b[3] - b[1], (b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
const circle = (cx, cy, r, n = 72) => ({ closed: true, pts: Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]) });

// A pixel near the middle of a face, safely away from its cut lines.
function interiorPoint(r, f) {
  const y = Math.round(f.cy);
  let best = null;
  for (const yy of [y, y - 1, y + 1, f.bb[1] + 1, f.bb[3] - 1]) {
    if (yy < f.bb[1] || yy > f.bb[3]) continue;
    let run = [];
    for (let x = f.bb[0]; x <= f.bb[2] + 1; x++) {
      if (x <= f.bb[2] && r.lab[yy * r.W + x] === f.id) run.push(x);
      else if (run.length) { if (!best || run.length > best.len) best = { x: run[run.length >> 1], y: yy, len: run.length }; run = []; }
    }
    if (best) break;
  }
  if (!best) return f.sample;
  return [r.ox + (best.x + 0.5) * r.res, r.oy + (best.y + 0.5) * r.res];
}

function traceFace(r, id, tol) {
  return R.trace(r, id).map((l) => R.simplify(l, tol)).filter((l) => l.length >= 3 && Math.abs(R.signedArea(l)) > 0.01);
}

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
  wall[L] = { r, faces, wallId: wf.id, subs, loops: shift(traceFace(r, wf.id, 0.06), ...WALL_C) };
  log(`wall ${L}: ${wall[L].loops.length} loops, ${wall[L].loops.reduce((n, l) => n + l.length, 0)} pts`);
}
const inWall = (L, u, v) => {
  const { r, wallId } = wall[L];
  const i = Math.floor((u + WALL_C[0] - r.ox) / r.res), j = Math.floor((v + WALL_C[1] - r.oy) / r.res);
  return i >= 0 && j >= 0 && i < r.W && j < r.H && r.lab[j * r.W + i] === wallId;
};

// Reference slot for the blank module and lock positions: bottom-right of the grid.
const REF = [WALL_C[0] + 150, WALL_C[1] - 150];
const blank = {};
for (const L of LAYERS) {
  const { r, faces } = wall[L];
  const plate = faces.find((f) => f.areaMM > 1500 && Math.hypot(f.cxMM - REF[0], f.cyMM - REF[1]) < 5);
  blank[L] = extrude(shift(traceFace(r, plate.id, 0.04), ...REF));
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
  return { geo: extrude(loops.map((l) => R.simplify(l, 0.03))), dir: Math.atan2(ocy - py, ocx - px) };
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
      if (depth % 2 === 1 && f.areaMM > 5) { geoms.push(extrude(shift(traceFace(r, f.id, 0.03), ...MODULE_C))); }
    }
    out[L] = mergeAll(geoms);
    log(`module ${name} ${L}: ${geoms.length} piece(s)`);
  }
  return out;
}
const modules = { blank };
for (const n of ['poke', 'light', 'speaker', 'microphone', 'vent', 'landmark', 'dht11', 'camera']) modules[n] = typedModule(n);

/* ----------------------------------------------------- cube orientation */

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const FACES = [ // name, outward normal N, in-plane U, V (U × V = N)
  { name: 'front', N: V(0, 0, 1), U: V(1, 0, 0), W: V(0, 1, 0) },
  { name: 'right', N: V(1, 0, 0), U: V(0, 0, -1), W: V(0, 1, 0) },
  { name: 'back', N: V(0, 0, -1), U: V(-1, 0, 0), W: V(0, 1, 0) },
  { name: 'left', N: V(-1, 0, 0), U: V(0, 0, 1), W: V(0, 1, 0) },
  { name: 'top', N: V(0, 1, 0), U: V(1, 0, 0), W: V(0, 0, -1) },
  { name: 'bottom', N: V(0, -1, 0), U: V(1, 0, 0), W: V(0, 0, 1) },
];
const basis = (f, k, mirror) => {
  const a = (k * Math.PI) / 2;
  let U = f.U.clone().multiplyScalar(Math.cos(a)).addScaledVector(f.W, Math.sin(a));
  const W = f.U.clone().multiplyScalar(-Math.sin(a)).addScaledVector(f.W, Math.cos(a));
  if (mirror) U = U.negate();
  return { U, W, N: f.N };
};
function edgeCost(fa, ka, fb, kb, mirror) {
  const A = basis(fa, ka, mirror), B = basis(fb, kb, mirror);
  const Tdir = new THREE.Vector3().crossVectors(fa.N, fb.N);
  let bad = 0;
  for (let li = 0; li < 3; li++) {
    const L = LAYERS[li];
    const d = H + T * li + T / 2, ext = H + T * li + T;
    for (let t = -ext + 1; t <= ext - 1; t += 0.5) {
      const P = fa.N.clone().add(fb.N).multiplyScalar(d).addScaledVector(Tdir, t);
      const a = inWall(L, P.dot(A.U), P.dot(A.W)), b = inWall(L, P.dot(B.U), P.dot(B.W));
      if (a === b) bad++;
    }
  }
  return bad;
}
const edges = [];
for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (Math.abs(FACES[i].N.dot(FACES[j].N)) < 0.5) edges.push([i, j]);
let best = null;
for (const mirror of [false, true]) {
  const cache = new Map();
  const cost = (i, ki, j, kj) => { const key = `${i}${ki}${j}${kj}`; if (!cache.has(key)) cache.set(key, edgeCost(FACES[i], ki, FACES[j], kj, mirror)); return cache.get(key); };
  for (let c = 0; c < 4 ** 6; c++) {
    const ks = Array.from({ length: 6 }, (_, i) => Math.floor(c / 4 ** i) % 4);
    let s = 0;
    for (const [i, j] of edges) s += cost(i, ks[i], j, ks[j]);
    if (!best || s < best.s) best = { s, ks, mirror };
  }
}
for (const [i, j] of edges) log(`  edge ${FACES[i].name}-${FACES[j].name}: ${edgeCost(FACES[i], best.ks[i], FACES[j], best.ks[j], best.mirror)} mismatches`);
log('best orientation', JSON.stringify(best), 'per-edge samples ≈', Math.round((3 * 2 * (H + 10)) / 0.5));

/* ----------------------------------------------------------- assemble */

const nodes = [];
const meshes = [];
const meshIndex = new Map();
const MATERIALS = {
  inner: { name: 'acrylic white', baseColorFactor: [0.93, 0.93, 0.9, 1], metallicFactor: 0, roughnessFactor: 0.55 },
  middle: { name: 'acrylic black', baseColorFactor: [0.02, 0.02, 0.025, 1], metallicFactor: 0, roughnessFactor: 0.3 },
  outer: { name: 'acrylic clear', baseColorFactor: [0.78, 0.9, 0.93, 0.35], metallicFactor: 0, roughnessFactor: 0.08, alphaMode: 'BLEND', doubleSided: true },
  lock: { name: 'acrylic black (locks)', baseColorFactor: [0.04, 0.04, 0.045, 1], metallicFactor: 0, roughnessFactor: 0.45 },
  steel: { name: 'nylon spacer', baseColorFactor: [0.92, 0.91, 0.86, 1], metallicFactor: 0, roughnessFactor: 0.6 },
};
const matKeys = Object.keys(MATERIALS);
const useMesh = (name, geo, mat) => {
  const key = `${name}|${mat}`;
  if (!meshIndex.has(key)) { meshes.push({ name, geo, mat: matKeys.indexOf(mat) }); meshIndex.set(key, meshes.length - 1); }
  return meshIndex.get(key);
};
const node = (name, opts = {}) => { nodes.push({ name, ...opts }); return nodes.length - 1; };
const child = (parent, idx) => { (nodes[parent].children ||= []).push(idx); return idx; };
const quatZ = (a) => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];

const LAYOUT = { // wall name -> { "row,col": module }
  front: { '1,0': 'speaker', '1,1': 'microphone', '1,2': 'camera', '1,3': 'dht11', '1,4': 'speaker', '2,0': 'light', '2,1': 'poke', '2,2': 'light', '2,3': 'poke', '2,4': 'light', '3,2': 'landmark' },
  top: { '2,1': 'vent', '2,3': 'vent' },
};
const counters = {};
let lockN = 0;
const root = node('v1 box');
FACES.forEach((f, wi) => {
  const { U, W, N } = basis(f, best.ks[wi], best.mirror);
  const m = new THREE.Matrix4().makeBasis(U, W, N);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, W, N));
  const det = new THREE.Matrix3().setFromMatrix4(m).determinant();
  const wn = child(root, node(`wall-${wi + 1}`, det > 0 ? { rotation: q.toArray() } : { matrix: m.toArray() }));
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

const S = 0.001; // mm -> m
const chunks = [];
let byteLength = 0;
const gltf = {
  asset: { version: '2.0', generator: 'modular-behavioral-box v1 rebuild from laser-cut drawings' },
  scene: 0, scenes: [{ name: 'v1 box', nodes: [root] }],
  nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [],
  materials: matKeys.map((k) => {
    const { name, baseColorFactor, metallicFactor, roughnessFactor, alphaMode, doubleSided } = MATERIALS[k];
    return { name, pbrMetallicRoughness: { baseColorFactor, metallicFactor, roughnessFactor }, ...(alphaMode ? { alphaMode } : {}), ...(doubleSided ? { doubleSided } : {}) };
  }),
};
const view = (typed, target) => {
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); byteLength += pad; }
  const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
  chunks.push(b);
  gltf.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: b.length, target });
  byteLength += b.length;
  return gltf.bufferViews.length - 1;
};
let tris = 0;
for (const m of meshes) {
  const pos = m.geo.attributes.position.array;
  const p = new Float32Array(pos.length);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) { p[i] = pos[i] * S; const k = i % 3; if (p[i] < min[k]) min[k] = p[i]; if (p[i] > max[k]) max[k] = p[i]; }
  const idxSrc = m.geo.index.array;
  const small = p.length / 3 < 65536;
  const idx = small ? Uint16Array.from(idxSrc) : Uint32Array.from(idxSrc);
  gltf.accessors.push({ bufferView: view(p, 34962), componentType: 5126, count: p.length / 3, type: 'VEC3', min, max });
  gltf.accessors.push({ bufferView: view(idx, 34963), componentType: small ? 5123 : 5125, count: idx.length, type: 'SCALAR' });
  gltf.meshes.push({ name: m.name, primitives: [{ attributes: { POSITION: gltf.accessors.length - 2 }, indices: gltf.accessors.length - 1, material: m.mat }] });
  tris += idx.length / 3;
}
gltf.nodes = nodes.map((n) => {
  const o = { name: n.name };
  if (n.children) o.children = n.children;
  if (n.mesh !== undefined) o.mesh = n.mesh;
  if (n.translation) o.translation = n.translation.map((v) => v * S);
  if (n.rotation) o.rotation = n.rotation;
  if (n.matrix) o.matrix = n.matrix;
  return o;
});
const bin = Buffer.concat(chunks);
const binP = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
gltf.buffers.push({ byteLength: binP.length });
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + binP.length, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
const bh = Buffer.alloc(8); bh.writeUInt32LE(binP.length, 0); bh.writeUInt32LE(0x004e4942, 4);
mkdirSync(dirname(OUT), { recursive: true });
const glb = Buffer.concat([head, jh, json, bh, binP]);
writeFileSync(OUT, glb);
log(`wrote ${OUT}: ${meshes.length} unique meshes, ${nodes.length} nodes, ${Math.round(tris).toLocaleString()} unique triangles, ${(glb.length / 1e6).toFixed(2)} MB`);
