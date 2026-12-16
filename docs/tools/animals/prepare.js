// Prepares the viewer's to-scale animals (docs/models/animals/*.glb) from the downloaded originals.
// See README.md in this folder for the sources, their licences and how to run it.
//
// For each animal: bake every material's texture and colour into vertex colours, drop the parts the
// viewer doesn't need, turn and scale it (nose toward +x, standing on y = 0, millimetres), paint
// the strain's coat if needed, then reduce it by vertex clustering (each cell's vertex placed where
// it best fits its triangles' planes) to a size a web page can load.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const params = new URLSearchParams(location.search);
const log = (...a) => { console.log(...a); document.querySelector('#log').textContent += a.join(' ') + '\n'; };
const srgb = (hex) => new THREE.Color(hex); // three converts sRGB hex to linear

/* ---------------------------------------------------------------- the animals */

const ANIMALS = {
  rat: {
    out: 'rat-long-evans.glb',
    // "Lab Rat" by victorberdugo1 (CC BY 4.0): an albino rat, given a Long-Evans coat here
    skip: (mat) => mat === 'BIGOTE',                       // whiskers: flat strips that don't reduce well
    glossy: (mat) => /^(cristal|Material_131|Material_132)$/.test(mat), // the eyes
    noseAxis: '+x',
    // body length (nose to rump) of an adult rat; the tail keeps the model's proportion
    body: { length: 220, without: (mat) => mat === 'TAIL' },
    coat: longEvans,
    eyes: '#0b0a0a',
    cell: 1.5,
  },
  mouse: {
    out: 'mouse-c57bl6.glb',
    // the C57BL/6 scan, © 2026 Washington University in St. Louis (CC BY-NC-SA 4.0)
    skip: (mat) => mat === 'Material',                     // a stray 2 mm cube in the scan
    glossy: () => false,
    noseAxis: params.get('mouseNose') || '-z',
    body: null,                                            // a scan in millimetres: kept at its own size
    coat: null,
    cell: 0.7,
  },
};

/* ------------------------------------------------------------------ baking */

const pixels = new Map();
function sampler(tex) {
  if (!pixels.has(tex)) {
    const img = tex.image, c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    pixels.set(tex, { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data });
  }
  const { w, h, d } = pixels.get(tex);
  return (u, v, out) => {
    const x = Math.min(w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * w)));
    const y = Math.min(h - 1, Math.max(0, Math.floor((v - Math.floor(v)) * h))); // glTF: v down, flipY false
    const k = 4 * (y * w + x);
    return out.setRGB(d[k] / 255, d[k + 1] / 255, d[k + 2] / 255, THREE.SRGBColorSpace);
  };
}

// Every kept triangle in world space, with a colour per corner and its material's name.
function bake(scene, spec) {
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material, name = m.name || '';
    if (spec.skip(name)) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv'), n = pos.count;
    const col = new Float32Array(n * 3), c = new THREE.Color(), sample = m.map && uv ? sampler(m.map) : null;
    for (let i = 0; i < n; i++) {
      if (sample) sample(uv.getX(i), uv.getY(i), c); else c.setRGB(1, 1, 1);
      c.multiply(m.color);
      col.set([c.r, c.g, c.b], 3 * i);
    }
    parts.push({ name, glossy: spec.glossy(name), pos: Float32Array.from(pos.array), col });
  });
  return parts;
}

/* ---------------------------------------------------------- turn and scale */

const AXES = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
function place(parts, spec) {
  // turn about y so the nose points to +x
  const [ax, , az] = AXES[spec.noseAxis];
  const a = -Math.atan2(az, ax), ca = Math.cos(a), sa = Math.sin(a);
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) {
    const x = p.pos[i], z = p.pos[i + 2];
    p.pos[i] = ca * x - sa * z; p.pos[i + 2] = sa * x + ca * z;
  }
  const box = (keep) => { const b = new THREE.Box3(); for (const p of parts) if (keep(p)) for (let i = 0; i < p.pos.length; i += 3) b.expandByPoint(new THREE.Vector3(p.pos[i], p.pos[i + 1], p.pos[i + 2])); return b; };
  const all = box(() => true);
  const body = spec.body ? box((p) => !spec.body.without(p.name)) : all;
  const s = spec.body ? spec.body.length / (body.max.x - body.min.x) : 1;
  const cx = (body.min.x + body.max.x) / 2, cz = (body.min.z + body.max.z) / 2, y0 = all.min.y;
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) {
    p.pos[i] = (p.pos[i] - cx) * s; p.pos[i + 1] = (p.pos[i + 1] - y0) * s; p.pos[i + 2] = (p.pos[i + 2] - cz) * s;
  }
  const b = box(() => true), bb = spec.body ? box((p) => !spec.body.without(p.name)) : b;
  log(`  placed: scale ${s.toFixed(5)}; whole ${b.getSize(new THREE.Vector3()).toArray().map((v) => v.toFixed(1)).join(' × ')} mm; body ${(bb.max.x - bb.min.x).toFixed(1)} mm long, ${(bb.max.y - bb.min.y).toFixed(1)} high`);
  return { body: bb, all: b };
}

/* ------------------------------------------------------------------- coats */

// Long-Evans: white, with a dark hood over the head, neck and shoulders and a stripe down the
// middle of the back to the tail. Paws and tail stay as they are; the ears darken too.
function longEvans(parts, { body }) {
  const L = body.max.x - body.min.x, H = body.max.y - body.min.y;
  const hood = srgb('#2a2421');
  // the top of the back and its half-width, along the body (for the stripe)
  const N = 60, top = new Float32Array(N).fill(-Infinity), half = new Float32Array(N);
  const bin = (x) => Math.min(N - 1, Math.max(0, Math.floor(((x - body.min.x) / L) * N)));
  for (const p of parts) if (p.name === 'BODY') for (let i = 0; i < p.pos.length; i += 3) {
    const k = bin(p.pos[i]); top[k] = Math.max(top[k], p.pos[i + 1]); half[k] = Math.max(half[k], Math.abs(p.pos[i + 2]));
  }
  const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const wobble = (x, y, z) => 3.5 * Math.sin(0.19 * x + 0.13 * z + 0.07 * y) * Math.cos(0.15 * y - 0.11 * x) + 1.6 * Math.sin(0.41 * z + 0.29 * x - 0.2 * y);
  const c = new THREE.Color();
  for (const p of parts) {
    const ear = p.name === 'material' || p.name === 'EAR2';
    if (!['BODY', 'HEAD'].includes(p.name) && !ear) continue;
    for (let i = 0; i < p.pos.length; i += 3) {
      const x = p.pos[i], y = p.pos[i + 1], z = p.pos[i + 2], u = (x - body.min.x) / L, w = wobble(x, y, z);
      // hood: from the shoulders forward; its lower edge drops toward the head, the chin stays pale
      // (the edge runs back over the shoulders, so the hood flows into the stripe)
      const shoulder = body.min.x + (0.53 - 0.1 * (y - body.min.y) / H) * L + w, low = body.min.y + H * (0.55 - 0.4 * smooth(0.55, 0.72, u));
      let k = smooth(shoulder - 2, shoulder + 2, x) * smooth(low - 2, low + 2, y + 0.5 * w);
      // stripe: along the spine, a little wider over the hips
      const j = bin(x), sw = (0.2 + 0.08 * Math.sin(Math.PI * u)) * half[j] + 0.4 * w, depth = 0.1 * H;
      k = Math.max(k, smooth(sw + 1.5, sw - 1.5, Math.abs(z)) * smooth(top[j] - depth - 2, top[j] - depth + 2, y) * smooth(0.04, 0.1, u));
      if (ear) k = 0.85;
      c.setRGB(p.col[i], p.col[i + 1], p.col[i + 2]).lerp(hood, k);
      p.col.set([c.r, c.g, c.b], i);
    }
  }
}

/* ------------------------------------------------------------------ reduce */

// Vertex clustering: snap the corners to a grid of cell-sized cubes, one vertex per occupied cube,
// at the point that best fits the planes of its triangles (or their mean, if that is ill-posed or
// strays out of the cube); triangles that collapse are dropped, and duplicates kept once.
function cluster(parts, cell) {
  const cells = new Map(), Q = [], S = [];
  const id = (x, y, z) => {
    const k = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    let i = cells.get(k);
    if (i === undefined) { i = cells.size; cells.set(k, i); Q.push(new Float64Array(10)); S.push(new Float64Array(7)); }
    return i;
  };
  const tris = [], seen = new Set();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (const p of parts) for (let t = 0; t < p.pos.length; t += 9) {
    const v = [0, 3, 6].map((o) => { const i = id(p.pos[t + o], p.pos[t + o + 1], p.pos[t + o + 2]); const s = S[i]; for (let q = 0; q < 3; q++) { s[q] += p.pos[t + o + q]; s[3 + q] += p.col[t + o + q]; } s[6]++; return i; });
    a.fromArray(p.pos, t); b.fromArray(p.pos, t + 3); c.fromArray(p.pos, t + 6);
    n.subVectors(b, a).cross(c.clone().sub(a));
    const area = n.length();
    if (area > 1e-12) {
      n.divideScalar(area); const d = -n.dot(a), w = area;
      for (const i of v) { const q = Q[i]; q[0] += w * n.x * n.x; q[1] += w * n.x * n.y; q[2] += w * n.x * n.z; q[3] += w * n.y * n.y; q[4] += w * n.y * n.z; q[5] += w * n.z * n.z; q[6] += w * d * n.x; q[7] += w * d * n.y; q[8] += w * d * n.z; q[9] += w; }
    }
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    const key = [...v].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key); tris.push(v[0], v[1], v[2]);
  }
  const m = cells.size, pos = new Float32Array(3 * m), col = new Float32Array(3 * m);
  for (let i = 0; i < m; i++) {
    const s = S[i], q = Q[i], mean = [s[0] / s[6], s[1] / s[6], s[2] / s[6]];
    let p = mean;
    if (q[9] > 0) { // solve A p = -b
      const [A, B, C, D, E, F] = [q[0], q[1], q[2], q[3], q[4], q[5]], r = [-q[6], -q[7], -q[8]];
      const det = A * (D * F - E * E) - B * (B * F - E * C) + C * (B * E - D * C);
      const scale = (A + D + F) ** 3;
      if (Math.abs(det) > 1e-3 * scale) {
        const x = (r[0] * (D * F - E * E) - B * (r[1] * F - E * r[2]) + C * (r[1] * E - D * r[2])) / det;
        const y = (A * (r[1] * F - E * r[2]) - r[0] * (B * F - E * C) + C * (B * r[2] - r[1] * C)) / det;
        const z = (A * (D * r[2] - r[1] * E) - B * (B * r[2] - r[1] * C) + r[0] * (B * E - D * C)) / det;
        if (Math.max(Math.abs(x - mean[0]), Math.abs(y - mean[1]), Math.abs(z - mean[2])) < cell) p = [x, y, z];
      }
    }
    pos.set(p, 3 * i); col.set([s[3] / s[6], s[4] / s[6], s[5] / s[6]], 3 * i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(tris);
  g.computeVertexNormals();
  return g;
}

/* -------------------------------------------------------------------- run */

async function prepare(kind) {
  const spec = ANIMALS[kind], src = params.get(kind);
  if (!src) return null;
  log(`${kind}: ${src}`);
  const gltf = await new GLTFLoader().loadAsync(src);
  const parts = bake(gltf.scene, spec);
  log(`  ${parts.length} parts, ${parts.reduce((s, p) => s + p.pos.length / 9, 0).toLocaleString()} triangles; materials ${[...new Set(parts.map((p) => p.name))].join(', ')}`);
  const where = place(parts, spec);
  if (spec.coat) spec.coat(parts, where);
  const cell = +(params.get(kind + 'Cell') || spec.cell);
  const group = new THREE.Group();
  group.name = kind;
  for (const glossy of [false, true]) {
    const set = parts.filter((p) => p.glossy === glossy);
    if (!set.length) continue;
    const g = cluster(set, glossy ? cell / 3 : cell);
    if (glossy && spec.eyes) { const e = srgb(spec.eyes); const c = g.getAttribute('color'); for (let i = 0; i < c.count; i++) c.setXYZ(i, e.r, e.g, e.b); }
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: glossy ? `${kind} eyes` : `${kind} coat`, vertexColors: true, roughness: glossy ? 0.12 : 0.85, side: THREE.DoubleSide }));
    mesh.name = glossy ? `${kind} eyes` : kind;
    group.add(mesh);
    log(`  ${mesh.name}: ${g.index.count / 3} triangles, ${g.getAttribute('position').count} vertices (cells ${glossy ? (cell / 3).toFixed(2) : cell} mm)`);
  }
  const glb = await new GLTFExporter().parseAsync(group, { binary: true });
  log(`  ${spec.out}: ${(glb.byteLength / 1e6).toFixed(2)} MB`);
  if (params.has('save')) await fetch(`/out/${spec.out}`, { method: 'PUT', body: glb });
  return group;
}

// A plain preview: each animal from the side and from above.
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(900, 600);
document.body.append(r.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#9aa3ab');
const sun = new THREE.DirectionalLight('#ffffff', 2);
sun.position.set(1, 2, 1.5);
scene.add(new THREE.HemisphereLight('#ffffff', '#555555', 2), sun);
let x = 0;
for (const kind of Object.keys(ANIMALS)) {
  const g = await prepare(kind);
  if (!g) continue;
  const b = new THREE.Box3().setFromObject(g);
  g.position.x = x - b.min.x; x += b.max.x - b.min.x + 20;
  scene.add(g);
}
const all = new THREE.Box3().setFromObject(scene), c = all.getCenter(new THREE.Vector3()), size = all.getSize(new THREE.Vector3());
const view = params.get('view') || 'side';
const cam = new THREE.OrthographicCamera(-size.x * 0.6, size.x * 0.6, size.x * 0.4, -size.x * 0.4, 1, 5000);
cam.position.copy(c).add(view === 'top' ? new THREE.Vector3(0, 1000, 0.01) : view === 'front' ? new THREE.Vector3(1000, 200, 0) : new THREE.Vector3(150, 250, 1000));
cam.lookAt(c);
cam.zoom = +(params.get('zoom') || 1);
if (params.has('at')) { const [ax, ay] = params.get('at').split(',').map(Number); cam.setViewOffset(900, 600, ax * 900 - 450 / cam.zoom, ay * 600 - 300 / cam.zoom, 900 / cam.zoom, 600 / cam.zoom); cam.zoom = 1; }
cam.updateProjectionMatrix();
r.render(scene, cam);
log('done');
