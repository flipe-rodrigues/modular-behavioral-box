// Converts STEP assemblies (such as the PCBs exported from Fusion) into GLB for the viewer.
// See README.md in this folder for how to run it.
//
// STEP is read with occt-import-js (OpenCascade compiled to WebAssembly), which tessellates every
// solid. Each part keeps its name from the STEP product tree; a part whose faces have several
// colours is split into one mesh per colour, so the viewer's "CAD" look shows them. The model
// is turned so that the board lies flat (its thinnest direction up, y) with its components on top.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const params = new URLSearchParams(location.search);
const log = (...a) => { console.log(...a); document.querySelector('#log').textContent += a.join(' ') + '\n'; };

const occt = await window.occtimportjs({ locateFile: (f) => `https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/${f}` });

function convert(buffer, name) {
  const res = occt.ReadStepFile(new Uint8Array(buffer), {
    linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: 0.02, angularDeflection: 0.3,
  });
  if (!res.success) throw new Error(`${name}: could not read the STEP file`);
  const mats = new Map();
  const material = (rgb) => {
    const key = rgb ? rgb.map((v) => v.toFixed(3)).join(',') : 'none';
    if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ name: key, color: rgb ? new THREE.Color().setRGB(...rgb, THREE.SRGBColorSpace) : 0xc9ccd1, roughness: 0.5, metalness: 0 }));
    return mats.get(key);
  };
  let tris = 0;
  const build = (node) => {
    const g = new THREE.Group();
    g.name = node.name || 'part';
    for (const i of node.meshes || []) {
      const m = res.meshes[i];
      const pos = m.attributes.position.array, nor = m.attributes.normal?.array, idx = m.index.array;
      // one range of triangles per face; gather them by colour
      const faces = m.brep_faces?.length ? m.brep_faces : [{ first: 0, last: idx.length / 3 - 1, color: null }];
      const byColour = new Map();
      for (const f of faces) {
        const rgb = f.color || m.color || null, key = rgb ? rgb.join(',') : 'none';
        if (!byColour.has(key)) byColour.set(key, { rgb, tris: [] });
        for (let t = f.first; t <= f.last; t++) byColour.get(key).tris.push(idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]);
      }
      let k = 0;
      for (const { rgb, tris: list } of byColour.values()) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        if (nor) geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        geo.setIndex(list);
        const mesh = new THREE.Mesh(geo, material(rgb));
        mesh.name = byColour.size > 1 ? `${m.name || g.name} ${++k}` : m.name || g.name;
        g.add(mesh);
        tris += list.length / 3;
      }
    }
    for (const c of node.children || []) g.add(build(c));
    return g;
  };
  const root = build(res.root);
  root.name = name;
  log(`${name}: ${res.meshes.length} solids, ${tris.toLocaleString()} triangles, ${mats.size} colours`);
  return root;
}

// Lay the board flat: its thinnest direction becomes +y, with more of the parts above it than below.
function layFlat(root) {
  root.updateMatrixWorld(true);
  let board = null;
  root.traverse((o) => { if (!board && /^board$/i.test(o.name)) board = o; });
  const b = new THREE.Box3().setFromObject(board || root), s = b.getSize(new THREE.Vector3());
  const thin = ['x', 'y', 'z'].reduce((a, c) => (s[c] < s[a] ? c : a));
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...['x', 'y', 'z'].map((c) => (c === thin ? 1 : 0))), new THREE.Vector3(0, 1, 0));
  const holder = new THREE.Group();
  holder.add(root);
  root.quaternion.premultiply(q);
  holder.updateMatrixWorld(true);
  const all = new THREE.Box3().setFromObject(holder), bb = new THREE.Box3().setFromObject(board || root);
  if (all.max.y - bb.max.y < bb.min.y - all.min.y) root.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI));
  holder.updateMatrixWorld(true);
  const c = new THREE.Box3().setFromObject(holder);
  root.position.sub(new THREE.Vector3((c.min.x + c.max.x) / 2, c.min.y, (c.min.z + c.max.z) / 2));
  holder.updateMatrixWorld(true);
  const f = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
  log(`  laid flat (board's thin axis was ${thin}): ${f.toArray().map((v) => v.toFixed(2)).join(' × ')} mm`);
  return holder;
}

const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(900, 420);
document.body.append(r.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#9aa3ab');
const sun = new THREE.DirectionalLight('#ffffff', 2.2);
sun.position.set(1, 2, 1.5);
scene.add(new THREE.HemisphereLight('#ffffff', '#555555', 1.8), sun);
let x = 0;
for (const [i, src] of params.getAll('src').entries()) {
  const out = params.getAll('out')[i];
  const buffer = await (await fetch(src)).arrayBuffer();
  const model = layFlat(convert(buffer, decodeURIComponent(src.split('/').pop()).replace(/\.ste?p$/i, '')));
  // glTF is in metres: export the millimetre model under a node scaled by 1/1000
  const part = model.children[0], metres = new THREE.Group();
  metres.name = part.name;
  metres.scale.setScalar(0.001);
  metres.add(part);
  const glb = await new GLTFExporter().parseAsync(metres, { binary: true });
  model.add(part);
  log(`  ${out}: ${(glb.byteLength / 1e6).toFixed(2)} MB`);
  if (params.has('save') && out) await fetch(`/out/${out}`, { method: 'PUT', body: glb });
  const b = new THREE.Box3().setFromObject(model);
  model.position.x = x - b.min.x; x += b.max.x - b.min.x + 10;
  scene.add(model);
}
const all = new THREE.Box3().setFromObject(scene), c = all.getCenter(new THREE.Vector3()), size = all.getSize(new THREE.Vector3());
const cam = new THREE.OrthographicCamera(-size.x * 0.6, size.x * 0.6, size.x * 0.28, -size.x * 0.28, 0.1, 5000);
cam.position.copy(c).add(new THREE.Vector3(size.x * 0.4, size.x * 0.7, size.x * 0.9));
cam.lookAt(c);
r.render(scene, cam);
log('done');
