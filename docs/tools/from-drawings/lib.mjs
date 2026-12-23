// Shared helpers for rebuilding the box in 3D from laser-cut drawings:
// extrusion of traced outlines, corner-joint checking and a small GLB writer.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { extrudeArrays } from '../../lib/extrude.js';

const require = createRequire(import.meta.url);
export const PDF = require('./pdf.cjs');
export const R = require('./raster.cjs');
export { THREE };

export const T = 5; // acrylic thickness (mm) of the drawn boxes (v1, and v2 as drawn)
const THICKNESS = T;
export const LAYERS = ['inner', 'middle', 'outer'];
export const log = (...a) => console.log(...a);

/* --------------------------------------------------------------- geometry */

// Extrudes one piece (outline + holes) to a solid with explicit normals (see docs/lib/extrude.js,
// shared with the editor).
const v2 = (l) => l.map((p) => new THREE.Vector2(p.x, p.y));
export const triangulate = (outer, holes) => THREE.ShapeUtils.triangulateShape(v2(outer), holes.map(v2));
export function extrude(loops, depth = T) {
  const { position, normal, index } = extrudeArrays(loops, depth, triangulate);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setIndex(index);
  return mergeVertices(g, 1e-4);
}

// A GLB (a circuit board, a speaker) as one geometry per colour, in millimetres in the file's own
// frame: [{ key, material (a Scene material), geo }]. The same merge as the editors' (preview3d.js).
const modelCache = new Map();
export async function loadModel(file) {
  if (!modelCache.has(file)) {
    const b = readFileSync(file);
    const { scene } = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
    scene.updateMatrixWorld(true);
    const mm = new THREE.Matrix4().makeScale(1000, 1000, 1000);
    const byColour = new Map();
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material, key = `${m.color.getHexString()}|${m.metalness}|${m.roughness}`;
      if (!byColour.has(key)) byColour.set(key, { m, geos: [] });
      const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(mm, o.matrixWorld));
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      byColour.get(key).geos.push(g.index ? g.toNonIndexed() : g);
    });
    modelCache.set(file, [...byColour.entries()].map(([key, { m, geos }]) => ({
      key,
      material: { name: m.name || `#${m.color.getHexString()}`, baseColorFactor: [m.color.r, m.color.g, m.color.b, m.opacity], metallicFactor: m.metalness, roughnessFactor: m.roughness, ...(m.transparent ? { alphaMode: 'BLEND' } : {}) },
      geo: mergeVertices(mergeGeometries(geos, false), 1e-5),
    })));
  }
  return modelCache.get(file);
}

export function mergeAll(geoms) {
  return geoms.length === 1 ? geoms[0] : mergeVertices(mergeGeometries(geoms), 1e-4);
}

export const shift = (loops, dx, dy) => loops.map((l) => l.map(([x, y]) => [x - dx, y - dy]));
export const rotate = (loops, a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return loops.map((l) => l.map(([x, y]) => [c * x - s * y, s * x + c * y]));
};
export const bboxOf = (pts) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
export const sizeOf = (s) => { const b = bboxOf(s.pts); return [b[2] - b[0], b[3] - b[1], (b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
export const circle = (cx, cy, r, n = 72) => ({ closed: true, pts: Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]) });
export const faceSize = (f) => [f.bbMM[2] - f.bbMM[0], f.bbMM[3] - f.bbMM[1]];
export const faceCentre = (f) => [(f.bbMM[0] + f.bbMM[2]) / 2, (f.bbMM[1] + f.bbMM[3]) / 2];

// A pixel near the middle of a face, safely away from its cut lines.
export function interiorPoint(r, f) {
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

export function traceFace(r, id, tol) {
  return R.trace(r, id).map((l) => R.simplify(l, tol)).filter((l) => l.length >= 3 && Math.abs(R.signedArea(l)) > 0.01);
}

// Is the point (sheet mm) inside face `id` of raster r?
export function onFace(r, id, x, y) {
  const i = Math.floor((x - r.ox) / r.res), j = Math.floor((y - r.oy) / r.res);
  return i >= 0 && j >= 0 && i < r.W && j < r.H && r.lab[j * r.W + i] === id;
}

/* ---------------------------------------------------------- box joints */

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// Outward normal N and in-plane axes U, W (U × W = N) for the six faces of a box.
export const FACES = [
  { name: 'front', N: V(0, 0, 1), U: V(1, 0, 0), W: V(0, 1, 0) },
  { name: 'right', N: V(1, 0, 0), U: V(0, 0, -1), W: V(0, 1, 0) },
  { name: 'back', N: V(0, 0, -1), U: V(-1, 0, 0), W: V(0, 1, 0) },
  { name: 'left', N: V(-1, 0, 0), U: V(0, 0, 1), W: V(0, 1, 0) },
  { name: 'top', N: V(0, 1, 0), U: V(1, 0, 0), W: V(0, 0, -1) },
  { name: 'bottom', N: V(0, -1, 0), U: V(1, 0, 0), W: V(0, 0, 1) },
];

export function basis(f, k, mirror) {
  const a = (k * Math.PI) / 2;
  let U = f.U.clone().multiplyScalar(Math.cos(a)).addScaledVector(f.W, Math.sin(a));
  const W = f.U.clone().multiplyScalar(-Math.sin(a)).addScaledVector(f.W, Math.cos(a));
  if (mirror) U = U.negate();
  return { U, W, N: f.N };
}

// Finds the wall rotations that make the stepped edges interlock. Layer k of every wall
// sits at depth half+T*k along its normal; where two walls meet, exactly one of them must
// own each point of the shared corner column. `inWall(face, layer, u, v)` tests a wall.
// `half` is the inner half-size of the box (THREE.Vector3); `allowed[f]` lists rotations.
export function solveJoints(inWall, half, allowed, T = THICKNESS) {
  const h = (n) => Math.abs(n.x) * half.x + Math.abs(n.y) * half.y + Math.abs(n.z) * half.z;
  const edgeCost = (i, ki, j, kj, mirror) => {
    const fa = FACES[i], fb = FACES[j];
    const A = basis(fa, ki, mirror), B = basis(fb, kj, mirror);
    const Td = new THREE.Vector3().crossVectors(fa.N, fb.N);
    let bad = 0, n = 0;
    for (let li = 0; li < 3; li++) {
      const ext = h(Td) + T * li + T;
      for (let t = -ext + 1; t <= ext - 1; t += 0.5) {
        const P = fa.N.clone().multiplyScalar(h(fa.N) + T * li + T / 2)
          .addScaledVector(fb.N, h(fb.N) + T * li + T / 2).addScaledVector(Td, t);
        const a = inWall(i, LAYERS[li], P.dot(A.U), P.dot(A.W)), b = inWall(j, LAYERS[li], P.dot(B.U), P.dot(B.W));
        if (a === b) bad++;
        n++;
      }
    }
    return { bad, n };
  };
  const edges = [];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (Math.abs(FACES[i].N.dot(FACES[j].N)) < 0.5) edges.push([i, j]);
  let best = null;
  for (const mirror of [false, true]) {
    const cache = new Map();
    const cost = (i, ki, j, kj) => { const key = `${i}${ki}${j}${kj}`; if (!cache.has(key)) cache.set(key, edgeCost(i, ki, j, kj, mirror).bad); return cache.get(key); };
    const combos = allowed.reduce((acc, ks) => acc.flatMap((c) => ks.map((k) => [...c, k])), [[]]);
    for (const ks of combos) {
      let s = 0;
      for (const [i, j] of edges) s += cost(i, ks[i], j, ks[j]);
      if (!best || s < best.s) best = { s, ks, mirror };
    }
  }
  best.edges = edges.map(([i, j]) => ({ edge: `${FACES[i].name}-${FACES[j].name}`, ...edgeCost(i, best.ks[i], j, best.ks[j], best.mirror) }));
  return best;
}

/* -------------------------------------------------------------- scene + GLB */

// Node extras go out as they are, but a mechanism's pivot and beam are positions: in metres, as the nodes'.
const scaleMech = (x, S) => {
  if (!x.mech?.point) return x;
  const by = (v) => v.map((c) => c * S), { point, beam } = x.mech;
  return { ...x, mech: { ...x.mech, point: by(point), ...(beam && { beam: { ...beam, from: by(beam.from), to: by(beam.to), lever: beam.lever * S } }) } };
};

export class Scene {
  constructor(materials) {
    this.materials = materials;
    this.matKeys = Object.keys(materials);
    this.nodes = [];
    this.meshes = [];
    this.meshIndex = new Map();
  }
  node(name, opts = {}) { this.nodes.push({ name, ...opts }); return this.nodes.length - 1; }
  child(parent, idx) { (this.nodes[parent].children ||= []).push(idx); return idx; }
  add(parent, name, opts) { return this.child(parent, this.node(name, opts)); }
  material(key, def) { if (!(key in this.materials)) { this.materials[key] = def; this.matKeys.push(key); } return key; }
  mesh(name, geo, mat, id = name) { // id: tells apart meshes that share a name
    const key = `${id}|${mat}`;
    if (!this.meshIndex.has(key)) { this.meshes.push({ name, geo, mat: this.matKeys.indexOf(mat) }); this.meshIndex.set(key, this.meshes.length - 1); }
    return this.meshIndex.get(key);
  }
  // Node options that place a wall's local frame (u, w, normal) on a box face.
  static faceTransform(U, W, N) {
    const m = new THREE.Matrix4().makeBasis(U, W, N);
    const det = new THREE.Matrix3().setFromMatrix4(m).determinant();
    return det > 0 ? { rotation: new THREE.Quaternion().setFromRotationMatrix(m).toArray() } : { matrix: m.toArray() };
  }
  write(out, root, sceneName, generator) {
    const S = 0.001; // mm -> m
    const chunks = [];
    let byteLength = 0;
    const gltf = {
      asset: { version: '2.0', generator },
      scene: 0, scenes: [{ name: sceneName, nodes: [root] }],
      nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [],
      materials: this.matKeys.map((k) => {
        const { name, baseColorFactor, metallicFactor, roughnessFactor, alphaMode, doubleSided } = this.materials[k];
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
    for (const m of this.meshes) {
      const pos = m.geo.attributes.position.array;
      const p = new Float32Array(pos.length);
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i++) { p[i] = pos[i] * S; const k = i % 3; if (p[i] < min[k]) min[k] = p[i]; if (p[i] > max[k]) max[k] = p[i]; }
      const idxSrc = m.geo.index.array;
      const small = p.length / 3 < 65536;
      const idx = small ? Uint16Array.from(idxSrc) : Uint32Array.from(idxSrc);
      gltf.accessors.push({ bufferView: view(p, 34962), componentType: 5126, count: p.length / 3, type: 'VEC3', min, max });
      const attributes = { POSITION: gltf.accessors.length - 1 };
      if (m.geo.attributes.normal) {
        gltf.accessors.push({ bufferView: view(Float32Array.from(m.geo.attributes.normal.array), 34962), componentType: 5126, count: p.length / 3, type: 'VEC3' });
        attributes.NORMAL = gltf.accessors.length - 1;
      }
      gltf.accessors.push({ bufferView: view(idx, 34963), componentType: small ? 5123 : 5125, count: idx.length, type: 'SCALAR' });
      gltf.meshes.push({ name: m.name, primitives: [{ attributes, indices: gltf.accessors.length - 1, material: m.mat }] });
      tris += idx.length / 3;
    }
    gltf.nodes = this.nodes.map((n) => {
      const o = { name: n.name };
      if (n.children) o.children = n.children;
      if (n.mesh !== undefined) o.mesh = n.mesh;
      if (n.translation) o.translation = n.translation.map((v) => v * S);
      if (n.rotation) o.rotation = n.rotation;
      if (n.matrix) o.matrix = n.matrix;
      if (n.extras) o.extras = scaleMech(n.extras, S);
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
    mkdirSync(dirname(out), { recursive: true });
    const glb = Buffer.concat([head, jh, json, bh, binP]);
    writeFileSync(out, glb);
    log(`wrote ${out}: ${this.meshes.length} unique meshes, ${this.nodes.length} nodes, ${Math.round(tris).toLocaleString()} unique triangles, ${(glb.length / 1e6).toFixed(2)} MB`);
  }
}

export const quatZ = (a) => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];

export const ACRYLIC = {
  inner: { name: 'acrylic white', baseColorFactor: [0.93, 0.93, 0.9, 1], metallicFactor: 0, roughnessFactor: 0.55 },
  middle: { name: 'acrylic black', baseColorFactor: [0.02, 0.02, 0.025, 1], metallicFactor: 0, roughnessFactor: 0.3 },
  outer: { name: 'acrylic clear', baseColorFactor: [0.78, 0.9, 0.93, 0.35], metallicFactor: 0, roughnessFactor: 0.08, alphaMode: 'BLEND', doubleSided: true },
};
