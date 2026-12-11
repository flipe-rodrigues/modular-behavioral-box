#!/usr/bin/env node
// Packs a folder of STL files (one per assembly component, as SolidWorks writes them
// with "Save all components of an assembly in a single file" unchecked) into one
// GLB that the viewer can load. Each STL becomes a named node, so the viewer can
// list, colour, explode and filter the parts.
//
// Usage:
//   node docs/tools/pack-stl.mjs <folder-with-stl-files> <output.glb> [--unit mm|cm|m|in]
//
// Example:
//   node docs/tools/pack-stl.mjs C:\exports\v2 docs/models/v2/setup.glb
//
// Vertices are de-duplicated and normals are dropped (the viewer shades flat),
// which makes the GLB much smaller than the STLs it came from. No dependencies.

import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, basename, extname, dirname } from 'node:path';

const args = process.argv.slice(2);
const unitIdx = args.indexOf('--unit');
const unit = unitIdx >= 0 ? args.splice(unitIdx, 2)[1] : 'mm';
const [input, output] = args;
if (!input || !output) {
  console.error('Usage: node pack-stl.mjs <folder-with-stl-files> <output.glb> [--unit mm|cm|m|in]');
  process.exit(1);
}
const toMetres = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 }[unit];
if (!toMetres) {
  console.error(`Unknown unit "${unit}"`);
  process.exit(1);
}

const files = statSync(input).isDirectory()
  ? readdirSync(input).filter((f) => extname(f).toLowerCase() === '.stl').sort().map((f) => join(input, f))
  : [input];
if (!files.length) {
  console.error(`No .stl files in ${input}`);
  process.exit(1);
}

// ---- STL parsing -----------------------------------------------------------

function parseStl(buf) {
  const triCount = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length === 84 + triCount * 50) {
    const pos = new Float32Array(triCount * 9);
    for (let t = 0; t < triCount; t++) {
      const o = 84 + t * 50 + 12; // skip the facet normal
      for (let k = 0; k < 9; k++) pos[t * 9 + k] = buf.readFloatLE(o + k * 4);
    }
    return pos;
  }
  const text = buf.toString('utf8');
  const nums = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  let m;
  while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
  return new Float32Array(nums);
}

function indexMesh(pos, scale) {
  const map = new Map();
  const verts = [];
  const indices = new Uint32Array(pos.length / 3);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] * scale, y = pos[i + 1] * scale, z = pos[i + 2] * scale;
    const key = `${Math.fround(x)},${Math.fround(y)},${Math.fround(z)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = verts.length / 3;
      map.set(key, idx);
      verts.push(x, y, z);
    }
    indices[i / 3] = idx;
  }
  return { positions: new Float32Array(verts), indices };
}

// ---- GLB writing -----------------------------------------------------------

const chunks = [];
let byteLength = 0;
const gltf = {
  asset: { version: '2.0', generator: 'modular-behavioral-box pack-stl.mjs' },
  scene: 0,
  scenes: [{ name: basename(output, extname(output)), nodes: [] }],
  nodes: [],
  meshes: [],
  accessors: [],
  bufferViews: [],
  buffers: [],
};

function addView(typed, target) {
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); byteLength += pad; }
  const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
  chunks.push(buf);
  gltf.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: buf.length, target });
  byteLength += buf.length;
  return gltf.bufferViews.length - 1;
}

let totalTris = 0;
for (const file of files) {
  const raw = parseStl(readFileSync(file));
  if (!raw.length) { console.warn(`  skipped (empty): ${basename(file)}`); continue; }
  const { positions, indices } = indexMesh(raw, toMetres);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  }
  const small = positions.length / 3 < 65536;
  const idx = small ? Uint16Array.from(indices) : indices;
  const posView = addView(positions, 34962);
  const idxView = addView(idx, 34963);
  gltf.accessors.push({ bufferView: posView, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max });
  gltf.accessors.push({ bufferView: idxView, componentType: small ? 5123 : 5125, count: idx.length, type: 'SCALAR' });
  const name = basename(file, extname(file));
  gltf.meshes.push({ name, primitives: [{ attributes: { POSITION: gltf.accessors.length - 2 }, indices: gltf.accessors.length - 1 }] });
  gltf.nodes.push({ name, mesh: gltf.meshes.length - 1 });
  gltf.scenes[0].nodes.push(gltf.nodes.length - 1);
  totalTris += idx.length / 3;
  console.log(`  ${name}: ${(idx.length / 3).toLocaleString()} triangles`);
}

const bin = Buffer.concat(chunks);
const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
gltf.buffers.push({ byteLength: binPadded.length });
let json = Buffer.from(JSON.stringify(gltf), 'utf8');
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); // "glTF"
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + json.length + 8 + binPadded.length, 8);
const jsonHead = Buffer.alloc(8);
jsonHead.writeUInt32LE(json.length, 0);
jsonHead.writeUInt32LE(0x4e4f534a, 4); // "JSON"
const binHead = Buffer.alloc(8);
binHead.writeUInt32LE(binPadded.length, 0);
binHead.writeUInt32LE(0x004e4942, 4); // "BIN\0"

mkdirSync(dirname(output), { recursive: true });
const out = Buffer.concat([header, jsonHead, json, binHead, binPadded]);
writeFileSync(output, out);
console.log(`Wrote ${output}: ${gltf.nodes.length} parts, ${totalTris.toLocaleString()} triangles, ${(out.length / 1e6).toFixed(1)} MB`);
