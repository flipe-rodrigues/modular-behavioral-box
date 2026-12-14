// Interactive 3D viewer for the modular behavioral box.
// Reads models/manifest.json, loads glTF/GLB (or STL) exports, and lets the
// visitor switch versions, isolate walls/modules, explode, section and inspect.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const MANIFEST_URL = new URLSearchParams(location.search).get('manifest') || 'models/manifest.json';
const HIGHLIGHT = new THREE.Color(0x19c3cf);

const state = {
  manifest: null,
  version: null,
  item: null,
  model: null,          // THREE.Group holding the current model (in mm, centred, resting on y = 0)
  parts: [],            // { obj, name, base, path, meshes[], box }
  groups: [],           // parts grouped by base name for the parts list
  look: 'acrylic',
  wire: false,
  explode: 0,
  section: { on: false, axis: 'y', t: 0.5, flip: false },
  selected: new Set(),
  sources: new Map(),   // url -> Promise<THREE.Object3D>
  available: new Map(), // url -> Promise<boolean>
  loadToken: 0,
};

/* ------------------------------------------------------------------ scene */

const stage = $('#stage');
const canvas = $('#canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.localClippingEnabled = false;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(35, 1, 1, 1e5);
scene.add(camera);
const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
keyLight.position.set(0.6, 1.0, 0.4);
camera.add(keyLight);
scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa4ae, 0.55));

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.autoRotateSpeed = 1.2;

const world = new THREE.Group();
scene.add(world);
let grid = null;
let dimsHelper = null;
const sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

/* ---------------------------------------------------------------- loaders */

const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
const gltfLoader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
const stlLoader = new STLLoader();

function extOf(url) {
  return url.split('?')[0].split('.').pop().toLowerCase();
}

// Loads a file once; every model that uses it gets a cheap clone (shared geometry).
function loadSource(url, onProgress) {
  if (!state.sources.has(url)) {
    const p = new Promise((resolve, reject) => {
      const progress = (e) => onProgress?.(e.total ? e.loaded / e.total : null);
      if (extOf(url) === 'stl') {
        stlLoader.load(url, (geom) => {
          const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial());
          mesh.name = url.split('/').pop().replace(/\.stl$/i, '');
          const g = new THREE.Group();
          g.add(mesh);
          g.userData.unit = 'mm';
          resolve(g);
        }, progress, reject);
      } else {
        gltfLoader.load(url, (gltf) => {
          const root = gltf.scene;
          root.userData.unit = root.userData.unit || 'm'; // glTF is metres by spec
          resolve(root);
        }, progress, reject);
      }
    });
    p.catch(() => state.sources.delete(url));
    state.sources.set(url, p);
  }
  return state.sources.get(url);
}

function isAvailable(url) {
  if (!state.available.has(url)) {
    state.available.set(url, fetch(url, { method: 'HEAD', cache: 'no-cache' }).then((r) => r.ok).catch(() => false));
  }
  return state.available.get(url);
}

/* ------------------------------------------------------------------ parts */

const GENERIC = /^(mesh|node|group|object|primitive|scene|root|body)?[_\s-]*\d*$/i;

function nameOf(o) {
  return (o.userData && o.userData.name) || o.name || '';
}

function pathOf(o, stopAt) {
  const names = [];
  for (let p = o; p && p !== stopAt; p = p.parent) {
    const n = nameOf(p);
    if (n) names.unshift(n);
  }
  return names.join(' / ');
}

function displayName(o, stopAt) {
  for (let p = o; p && p !== stopAt; p = p.parent) {
    const n = nameOf(p);
    if (n && !GENERIC.test(n)) return n;
  }
  return nameOf(o) || 'Unnamed part';
}

// SolidWorks names component instances "part-1", "part-2" (or "part<1>").
function baseName(name) {
  return name.replace(/(\s*-\s*\d+|\s*<\d+>)$/, '').trim() || name;
}

// One "part" per mesh, except a mesh split by material (glTF primitives, which load as
// sibling meshes named after their parent) counts once.
function collectParts(root) {
  const seen = new Set();
  const parts = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    let obj = o;
    const par = o.parent;
    const pn = par ? nameOf(par) : '';
    if (par && par !== root && par.children.length > 1 &&
        par.children.every((c) => c.isMesh && (!nameOf(c) || nameOf(c) === pn || nameOf(c).startsWith(pn + '_')))) obj = par;
    if (seen.has(obj)) return;
    seen.add(obj);
    const name = displayName(obj, root);
    parts.push({ obj, name, base: baseName(name), path: pathOf(obj, root), meshes: [] });
  });
  for (const part of parts) {
    part.obj.traverse((o) => { if (o.isMesh) { part.meshes.push(o); o.userData.part = part; } });
  }
  return parts;
}

function toRegex(pattern) {
  if (!pattern) return null;
  try { return new RegExp(pattern, 'i'); } catch { return null; }
}

// Keeps only parts that match item.filter / item.exclude, optionally only the first instance of each.
function filterParts(root, item) {
  const include = toRegex(item.filter);
  const exclude = toRegex(item.exclude);
  let parts = collectParts(root);
  let keep = parts.filter((p) => (!include || include.test(p.path)) && !(exclude && exclude.test(p.path)));
  if (item.firstInstance) {
    const firstOf = new Map();
    for (const p of keep) if (!firstOf.has(p.base)) firstOf.set(p.base, p);
    keep = [...firstOf.values()];
  }
  const keepSet = new Set(keep.map((p) => p.obj));
  for (const p of parts) if (!keepSet.has(p.obj)) p.obj.removeFromParent();
  return { keep, total: parts.length };
}

/* -------------------------------------------------------------- materials */

function materialRules() {
  return (state.version?.materials || state.manifest.materials || []).map((r) => ({ ...r, re: toRegex(r.match) }));
}

function ruleFor(part, rules) {
  const key = `${part.path} / ${part.name}`;
  return rules.find((r) => r.re && r.re.test(key)) || { color: '#c9ccd1' };
}

function applyLook() {
  const rules = materialRules();
  for (const part of state.parts) {
    const rule = ruleFor(part, rules);
    part.color = rule.color || '#c9ccd1';
    for (const mesh of part.meshes) {
      const hasNormals = !!mesh.geometry.attributes.normal;
      const base = mesh.userData.originalMaterial;
      let mat;
      if (state.look === 'original') {
        mat = (Array.isArray(base) ? base[0] : base).clone();
        part.color = '#' + (mat.color ? mat.color.getHexString() : 'c9ccd1');
      } else if (state.look === 'clay') {
        mat = new THREE.MeshStandardMaterial({ color: 0xdedbd5, roughness: 0.85, metalness: 0 });
        part.color = '#dedbd5';
      } else {
        const opacity = rule.opacity ?? 1;
        mat = new THREE.MeshPhysicalMaterial({
          color: rule.color || '#c9ccd1',
          roughness: rule.roughness ?? 0.4,
          metalness: rule.metalness ?? 0,
          clearcoat: rule.metalness ? 0 : 0.35,
          clearcoatRoughness: 0.2,
          transparent: opacity < 1,
          opacity,
          depthWrite: opacity >= 1,
        });
      }
      mat.side = THREE.DoubleSide;
      mat.flatShading = !hasNormals || mat.flatShading;
      if (mat.transparent) {
        // Bonded layers share a face plane. Push transparent faces back a little so the
        // opaque layer behind always wins there, instead of z-fighting in streaks.
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 1;
        mat.polygonOffsetUnits = 4;
      }
      mat.wireframe = state.wire;
      if (!mat.emissive) mat.emissive = new THREE.Color(0);
      mat.userData.baseEmissive = mat.emissive.clone();
      disposeMaterial(mesh.material);
      mesh.material = mat;
      mesh.renderOrder = mat.transparent ? 1 : 0;
    }
  }
  refreshHighlight();
  renderPartList();
}

// Materials that came from the loaded file are shared with the cache and must not be disposed.
const originalMaterials = new WeakSet();

function disposeMaterial(m) {
  (Array.isArray(m) ? m : [m]).forEach((x) => { if (x && !originalMaterials.has(x)) x.dispose(); });
}

function refreshHighlight() {
  for (const part of state.parts) {
    const on = state.selected.has(part);
    for (const mesh of part.meshes) {
      const mat = mesh.material;
      if (!mat.emissive) continue;
      if (on) { mat.emissive.copy(HIGHLIGHT); mat.emissiveIntensity = 0.45; }
      else { mat.emissive.copy(mat.userData.baseEmissive || new THREE.Color(0)); mat.emissiveIntensity = 1; }
    }
  }
}

/* ------------------------------------------------------------ model setup */

async function showItem(item) {
  const token = ++state.loadToken;
  state.item = item;
  updateHash();
  renderItemList();
  clearModel();
  hideMessage();
  $('#itemDesc').textContent = item.description || '';
  $('#itemStats').innerHTML = '';

  const src = item.source || state.version.source;
  if (!src) return showMessage('No model file', 'This entry has no <code>source</code> in the manifest.');

  showLoading(`Loading ${item.label}…`, 0);
  let original;
  try {
    original = await loadSource(src, (f) => { if (token === state.loadToken) setProgress(f); });
  } catch (err) {
    if (token !== state.loadToken) return;
    hideLoading();
    const missing = !(await isAvailable(src));
    renderItemList();
    return missing ? showMissing(src) : showMessage('Could not load this model', `${src}: ${err?.message || err}`);
  }
  if (token !== state.loadToken) return;
  hideLoading();

  // Clone so the cached source stays untouched; keep original materials for the "CAD" look.
  const root = original.clone(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.userData.originalMaterial = o.material;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => originalMaterials.add(m));
  });

  const { keep, total } = filterParts(root, item);
  if (!keep.length) {
    return showMessage('No parts matched',
      `The filter <code>${escapeHtml(item.filter || '')}</code> matched none of the ${total} parts in <code>${escapeHtml(src)}</code>. ` +
      'Open the full assembly to see the part names, then adjust <code>filter</code> in <code>models/manifest.json</code>.');
  }

  // Normalise to millimetres, apply manifest rotation, centre and rest on the ground.
  const unit = item.unit || state.version.unit || original.userData.unit || 'mm';
  const scale = { m: 1000, cm: 10, mm: 1, in: 25.4 }[unit] ?? 1;
  const model = new THREE.Group();
  const holder = new THREE.Group();
  holder.add(root);
  holder.scale.setScalar(scale);
  const rot = item.rotation || state.version.rotation;
  if (rot) holder.rotation.set(...rot.map(THREE.MathUtils.degToRad));
  model.add(holder);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const c = box.getCenter(new THREE.Vector3());
  holder.position.set(-c.x, -box.min.y, -c.z);
  model.updateMatrixWorld(true);

  state.model = model;
  state.parts = keep;
  world.add(model);
  prepareExplode();
  buildGroups();
  applyLook();
  setupGround();
  updateSection();
  updateDims();
  renderItemStats();
  applyExplode();
  frame(state.item.view || 'iso', false);
}

function clearModel() {
  deselect();
  if (state.model) {
    state.model.traverse((o) => { if (o.isMesh) disposeMaterial(o.material); });
    world.remove(state.model);
  }
  state.model = null;
  state.parts = [];
  state.groups = [];
  renderPartList();
  if (dimsHelper) { scene.remove(dimsHelper); dimsHelper = null; }
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid = null; }
  $('#dimsReadout').hidden = true;
}

function modelBox(visibleOnly = true) {
  const box = new THREE.Box3();
  for (const p of state.parts) {
    if (visibleOnly && !p.obj.visible) continue;
    box.expandByObject(p.obj);
  }
  return box;
}

function setupGround() {
  if (grid) { scene.remove(grid); grid.geometry.dispose(); }
  const size = modelBox(false).getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.z) * 2.2;
  const step = span > 1500 ? 100 : span > 400 ? 50 : 10;
  const n = Math.max(4, Math.ceil(span / step));
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  grid = new THREE.GridHelper(n * step, n, dark ? 0x3a434c : 0xc4cad1, dark ? 0x262c32 : 0xdde1e6);
  grid.material.transparent = true;
  grid.material.opacity = 0.7;
  grid.position.y = -0.05;
  scene.add(grid);
}

/* ---------------------------------------------------------------- explode */

// Staged explode, every part moving only along its wall's normal (the wall node's local z),
// so nothing slides sideways into its neighbours. Things nest (box > walls > lids > modules),
// and the slider has one stage per level of nesting, outermost first, then a last one:
//   W  walls move apart, each carrying everything on it;
//   L  lids come out of their walls whole, with their modules;
//   M  modules come out of their wall or lid whole;
//   S  everything splits into layers: wall and lid layers, and each module's pieces.
// Each "out" stage lifts a thing far enough to clear its container as it will be once split.
// A stage with nothing to do is skipped (one wall: no W; a model without lids: no L; a module
// on its own: only S), and the slider is shared among the rest, splitting getting the most.
// Models without "wall-N" nodes fall back to moving parts out from the centre.
const EXPLODE = {
  wall: 0.25,       // W: walls move this share of the model's largest size
  pullOut: 15,      // L, M: how far a lid or module clears the split stack below it, mm
  layer: 3,         // S: a gap of 3 thicknesses opens between layers
  piece: 2,         // S: extra gap between a module's pieces, in thicknesses
  share: { W: 1, L: 1, M: 1, S: 1.5 },
};
const NEST = [ // outermost first; each level is a stage, after the walls
  { key: 'L', node: /^lid(_\d+)?$/i }, // the loader numbers repeated names: lid, lid_1, …
  { key: 'M', node: / module-\d+$/i },
];
const WALL_NODE = /^wall-\d+$/i;
const ancestor = (obj, re) => { for (let o = obj; o && o !== state.model; o = o.parent) if (re.test(nameOf(o))) return o; return null; };

function prepareExplode() {
  state.model?.updateMatrixWorld(true);
  const box = modelBox(false);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = size.length() / 2;
  const centreOf = (o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  const info = state.parts.map((part) => {
    const obj = part.obj;
    obj.userData.basePosition = obj.position.clone();
    obj.userData.toLocal = new THREE.Matrix3().setFromMatrix4(obj.parent.matrixWorld).invert();
    const wall = ancestor(obj, WALL_NODE);
    const c = centreOf(obj);
    if (!wall) return { part: obj, c };
    const n = new THREE.Vector3().setFromMatrixColumn(wall.matrixWorld, 2).normalize();
    const groups = Object.fromEntries(NEST.map((l) => [l.key, ancestor(obj, l.node)]));
    return { part: obj, c, wall, n, p: c.dot(n), groups };
  });
  const walled = info.filter((i) => i.wall);
  if (!walled.length) { // radial fallback
    for (const i of info) {
      const d = i.c.sub(center), len = d.length();
      const dir = len > radius * 1e-4 ? d.multiplyScalar((len + radius * 0.3) / len) : d.set(0, 0, 0);
      i.part.userData.explode = { dir, by: { W: 1.2 } };
    }
    state.explodeStages = [['W', 1]];
    return;
  }
  const isModule = (i) => !!i.groups.M;
  // per wall: where its stack starts and how far its layers span (inner to outer centre);
  // per group (a lid, a module): where it starts
  const base = new Map(), top = new Map();
  const lower = (k, v) => base.set(k, Math.min(base.get(k) ?? Infinity, v));
  for (const i of walled) {
    lower(i.wall, i.p);
    if (!isModule(i)) top.set(i.wall, Math.max(top.get(i.wall) ?? -Infinity, i.p));
    for (const l of NEST) if (i.groups[l.key]) lower(i.groups[l.key], i.p);
  }
  const L = EXPLODE.layer;
  const clear = (wall) => { const span = Math.max(0, (top.get(wall) ?? base.get(wall)) - base.get(wall)); return span * (1 + L) + span + EXPLODE.pullOut; };
  // A level's stage runs only if something in it can come out of something that isn't in it.
  const active = new Set();
  if (new Set(walled.map((i) => i.wall)).size > 1) active.add('W');
  NEST.forEach((l, k) => {
    const inside = walled.filter((i) => i.groups[l.key]);
    const outer = NEST.slice(0, k).map((o) => o.key);
    if (inside.some((i) => walled.some((j) => j.wall === i.wall && !j.groups[l.key] && outer.every((o) => j.groups[o] === i.groups[o])))) active.add(l.key);
  });
  const dWall = EXPLODE.wall * Math.max(size.x, size.y, size.z);
  for (const i of info) {
    if (!i.wall) { i.part.userData.explode = { dir: new THREE.Vector3(), by: {} }; continue; }
    const p0 = base.get(i.wall);
    const by = { W: dWall };
    for (const l of NEST) {
      const g = i.groups[l.key];
      if (g && active.has(l.key)) by[l.key] = clear(i.wall) - (base.get(g) - p0);
    }
    // S: wall and lid layers stretch from the wall's inner layer; a module's pieces spread
    // from its first piece.
    by.S = isModule(i) ? (L + EXPLODE.piece) * (i.p - base.get(i.groups.M)) : L * (i.p - p0);
    i.part.userData.explode = { dir: i.n, by };
  }
  state.explodeStages = [...['W', ...NEST.map((l) => l.key)].filter((k) => active.has(k)), 'S'].map((k) => [k, EXPLODE.share[k]]);
}

// How far along each stage the slider is, 0–1, eased.
function stageProgress(t) {
  const out = {};
  const total = (state.explodeStages || []).reduce((s, [, w]) => s + w, 0) || 1;
  let at = 0;
  for (const [k, w] of state.explodeStages || []) {
    const u = Math.min(1, Math.max(0, (t * total - at) / w));
    out[k] = u * u * (3 - 2 * u);
    at += w;
  }
  return out;
}

function applyExplode() {
  const s = stageProgress(state.explode);
  for (const part of state.parts) {
    const { basePosition, explode, toLocal } = part.obj.userData;
    if (!basePosition || !explode) continue;
    const dist = Object.entries(explode.by).reduce((d, [k, v]) => d + (s[k] || 0) * v, 0);
    const local = explode.dir.clone().multiplyScalar(dist).applyMatrix3(toLocal);
    part.obj.position.copy(basePosition).add(local);
  }
  state.model?.updateMatrixWorld(true);
  updateDims();
}

/* ---------------------------------------------------------------- section */

function updateSection() {
  const { on, axis, t, flip } = state.section;
  $('#sectionPos').disabled = !on;
  $('#flipBtn').disabled = !on;
  if (!on || !state.model) { renderer.clippingPlanes = []; return; }
  const box = modelBox(false);
  const i = { x: 0, y: 1, z: 2 }[axis];
  const min = box.min.getComponent(i), max = box.max.getComponent(i);
  const at = min + (max - min) * t;
  const n = new THREE.Vector3().setComponent(i, flip ? 1 : -1);
  sectionPlane.normal.copy(n);
  sectionPlane.constant = flip ? -at : at;
  renderer.clippingPlanes = [sectionPlane];
}

/* ----------------------------------------------------------------- camera */

function frame(view = 'iso', animate = true, target = null) {
  const box = target || modelBox();
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius || 100;
  const dirs = {
    iso: new THREE.Vector3(1, 0.75, 1.25),
    front: new THREE.Vector3(0, 0, 1),
    side: new THREE.Vector3(1, 0, 0),
    top: new THREE.Vector3(0, 1, 0.0001),
    inside: new THREE.Vector3(-1, 0.75, -1.25), // iso from behind: the inside face of a front-wall part
  };
  const dir = (dirs[view] || dirs.iso).clone().normalize();
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * camera.aspect));
  const dist = (radius / Math.sin(fit / 2)) * 1.08;
  camera.near = Math.max(0.1, dist / 200);
  camera.far = dist * 50;
  camera.updateProjectionMatrix();
  const to = center.clone().addScaledVector(dir, dist);
  if (!animate) {
    camera.position.copy(to);
    controls.target.copy(center);
    controls.update();
    return;
  }
  const fromPos = camera.position.clone(), fromTarget = controls.target.clone();
  const t0 = performance.now(), dur = 450;
  const step = (now) => {
    const t = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(fromPos, to, e);
    controls.target.lerpVectors(fromTarget, center, e);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* --------------------------------------------------------------- dims */

const fmt = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

function sizeText(box) {
  const s = box.getSize(new THREE.Vector3());
  return `${fmt(s.x)} × ${fmt(s.z)} × ${fmt(s.y)} mm`;
}

function updateDims() {
  const on = $('#dimBtn').getAttribute('aria-pressed') === 'true';
  if (dimsHelper) { scene.remove(dimsHelper); dimsHelper = null; }
  $('#dimsReadout').hidden = !on || !state.model;
  if (!on || !state.model) return;
  const box = modelBox();
  if (box.isEmpty()) return;
  dimsHelper = new THREE.Box3Helper(box, new THREE.Color(0x0d7a83));
  scene.add(dimsHelper);
  const s = box.getSize(new THREE.Vector3());
  $('#dimsReadout').innerHTML = `W ${fmt(s.x)} mm<br>D ${fmt(s.z)} mm<br>H ${fmt(s.y)} mm`;
}

function renderItemStats() {
  const box = modelBox(false);
  const tris = state.parts.reduce((n, p) => n + p.meshes.reduce((m, mesh) => {
    const g = mesh.geometry;
    return m + (g.index ? g.index.count : g.attributes.position.count) / 3;
  }, 0), 0);
  const rows = [
    ['Size', sizeText(box)],
    ['Parts', `${state.parts.length}`],
    ['Unique parts', `${state.groups.length}`],
    ['Triangles', Math.round(tris).toLocaleString()],
  ];
  $('#itemStats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

/* ------------------------------------------------------------- part list */

function buildGroups() {
  const map = new Map();
  for (const p of state.parts) {
    if (!map.has(p.base)) map.set(p.base, { name: p.base, parts: [] });
    map.get(p.base).parts.push(p);
  }
  state.groups = [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

function renderPartList() {
  const list = $('#partList');
  const q = $('#partSearch').value.trim().toLowerCase();
  list.innerHTML = '';
  if (!state.groups.length) {
    list.innerHTML = '<li class="empty">No model loaded</li>';
    return;
  }
  for (const g of state.groups) {
    if (q && !g.name.toLowerCase().includes(q)) continue;
    const li = document.createElement('li');
    const visible = g.parts.some((p) => p.obj.visible);
    const selected = g.parts.some((p) => state.selected.has(p));
    li.className = selected ? 'selected' : '';
    li.innerHTML = `<input type="checkbox" ${visible ? 'checked' : ''} aria-label="Show ${escapeHtml(g.name)}">` +
      `<span class="swatch" style="background:${g.parts[0].color || '#ccc'}"></span>` +
      `<span class="name" title="${escapeHtml(g.parts[0].path)}">${escapeHtml(g.name)}</span>` +
      (g.parts.length > 1 ? `<span class="count">×${g.parts.length}</span>` : '');
    li.querySelector('input').addEventListener('click', (e) => {
      e.stopPropagation();
      g.parts.forEach((p) => { p.obj.visible = e.target.checked; });
      updateDims();
    });
    li.addEventListener('click', () => select(g.parts, true));
    li.addEventListener('mouseenter', () => hoverGroup(g.parts, true));
    li.addEventListener('mouseleave', () => hoverGroup(g.parts, false));
    list.appendChild(li);
  }
}

function hoverGroup(parts, on) {
  for (const p of parts) for (const mesh of p.meshes) {
    const mat = mesh.material;
    if (!mat.emissive || state.selected.has(p)) continue;
    if (on) { mat.emissive.copy(HIGHLIGHT); mat.emissiveIntensity = 0.25; }
    else { mat.emissive.copy(mat.userData.baseEmissive); mat.emissiveIntensity = 1; }
  }
}

/* -------------------------------------------------------------- selection */

function select(parts, fromList = false) {
  state.selected = new Set(parts);
  refreshHighlight();
  renderPartList();
  const first = parts[0];
  const box = new THREE.Box3();
  parts.forEach((p) => box.expandByObject(p.obj));
  $('#inspName').textContent = parts.length > 1 ? `${first.base} ×${parts.length}` : first.name;
  $('#inspPath').textContent = first.path;
  const tris = first.meshes.reduce((m, mesh) => m + (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count) / 3, 0);
  const single = new THREE.Box3().setFromObject(first.obj);
  $('#inspStats').innerHTML = [
    ['Part size', sizeText(single)],
    parts.length > 1 ? ['Instances', parts.length] : null,
    ['Triangles', Math.round(tris).toLocaleString()],
  ].filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('#inspector').hidden = false;
  if (fromList) {
    const item = [...$('#partList').children].find((li) => li.classList.contains('selected'));
    item?.scrollIntoView({ block: 'nearest' });
  }
}

function deselect() {
  state.selected.clear();
  refreshHighlight();
  $('#inspector').hidden = true;
  renderPartList();
}

const raycaster = new THREE.Raycaster();
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  downAt = null;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const meshes = state.parts.filter((p) => p.obj.visible).flatMap((p) => p.meshes);
  const hits = raycaster.intersectObjects(meshes, false)
    .filter((h) => !state.section.on || sectionPlane.distanceToPoint(h.point) >= 0)
    .filter((h) => isShown(h.object));
  if (!hits.length) return deselect();
  const part = hits[0].object.userData.part;
  if (e.shiftKey && state.selected.size) select([...state.selected, part]);
  else select([part]);
});

function isShown(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

$('#inspClose').addEventListener('click', deselect);
$('#isolateBtn').addEventListener('click', () => {
  for (const p of state.parts) p.obj.visible = state.selected.has(p);
  renderPartList();
  updateDims();
  frame('iso');
});
$('#hideBtn').addEventListener('click', () => {
  for (const p of state.selected) p.obj.visible = false;
  deselect();
  updateDims();
});
$('#focusBtn').addEventListener('click', () => {
  const box = new THREE.Box3();
  state.selected.forEach((p) => box.expandByObject(p.obj));
  frame('iso', true, box);
});
$('#showAllBtn').addEventListener('click', () => {
  state.parts.forEach((p) => { p.obj.visible = true; });
  renderPartList();
  updateDims();
});
$('#partSearch').addEventListener('input', renderPartList);

/* ---------------------------------------------------------------- toolbar */

$$('[data-view]').forEach((b) => b.addEventListener('click', () => frame(b.dataset.view)));
$('#fitBtn').addEventListener('click', () => frame('iso'));

$$('[data-look]').forEach((b) => b.addEventListener('click', () => {
  state.look = b.dataset.look;
  $$('[data-look]').forEach((x) => x.classList.toggle('active', x === b));
  applyLook();
}));

function toggle(btn, fn) {
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on));
    fn(on);
  });
}
toggle($('#wireBtn'), (on) => { state.wire = on; applyLook(); });
toggle($('#dimBtn'), () => updateDims());
toggle($('#spinBtn'), (on) => { controls.autoRotate = on; });

$('#shotBtn').addEventListener('click', () => {
  renderer.render(scene, camera);
  const a = document.createElement('a');
  a.download = `${state.version?.id || 'box'}-${state.item?.id || 'model'}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
});

$('#explode').addEventListener('input', (e) => { state.explode = +e.target.value; applyExplode(); });
$('#sectionOn').addEventListener('change', (e) => { state.section.on = e.target.checked; updateSection(); });
$('#sectionPos').addEventListener('input', (e) => { state.section.t = +e.target.value; updateSection(); });
$('#flipBtn').addEventListener('click', () => { state.section.flip = !state.section.flip; updateSection(); });
$$('[data-axis]').forEach((b) => b.addEventListener('click', () => {
  state.section.axis = b.dataset.axis;
  $$('[data-axis]').forEach((x) => x.classList.toggle('active', x === b));
  updateSection();
}));

window.addEventListener('keydown', (e) => {
  if (e.target.matches('input[type="search"]')) return;
  if (e.key === 'f' || e.key === 'F') frame('iso');
  if (e.key === 'Escape') deselect();
});

/* ------------------------------------------------------------------- menus */

function renderVersionTabs() {
  const nav = $('#versionTabs');
  nav.innerHTML = '';
  for (const v of state.manifest.versions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.role = 'tab';
    b.textContent = v.label || v.id;
    b.setAttribute('aria-selected', String(v === state.version));
    b.addEventListener('click', () => selectVersion(v));
    nav.appendChild(b);
  }
}

function selectVersion(v, itemId) {
  state.version = v;
  renderVersionTabs();
  $('#versionTitle').textContent = v.title || v.label;
  $('#versionDesc').textContent = v.description || '';
  const item = v.items.find((i) => i.id === itemId) || v.items[0];
  renderItemList();
  showItem(item);
}

async function renderItemList() {
  const ul = $('#itemList');
  const v = state.version;
  ul.innerHTML = '';
  let lastGroup = null;
  for (const item of v.items) {
    if (item.group && item.group !== lastGroup) {
      const h = document.createElement('li');
      h.className = 'item-group';
      h.textContent = item.group;
      ul.appendChild(h);
      lastGroup = item.group;
    }
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<span>${escapeHtml(item.label)}</span>`;
    if (item === state.item) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => showItem(item));
    li.appendChild(b);
    ul.appendChild(li);
    const src = item.source || v.source;
    if (src) isAvailable(src).then((ok) => {
      if (!ok && !b.querySelector('.badge')) b.insertAdjacentHTML('beforeend', '<span class="badge">not exported</span>');
    });
  }
}

/* --------------------------------------------------------------- messages */

function showLoading(text, f) {
  $('#loadingText').textContent = text;
  setProgress(f);
  $('#loading').hidden = false;
}
function setProgress(f) {
  $('#progressBar').style.width = f == null ? '35%' : `${Math.round(f * 100)}%`;
}
function hideLoading() { $('#loading').hidden = true; }

function showMessage(title, body, action = '') {
  hideLoading();
  $('#msgTitle').textContent = title;
  $('#msgBody').innerHTML = body;
  $('#msgAction').innerHTML = action;
  $('#message').hidden = false;
}
function hideMessage() { $('#message').hidden = true; }

function showMissing(src) {
  const guide = state.manifest.repo ? `${state.manifest.repo}/blob/main/docs/EXPORTING.md` : 'EXPORTING.md';
  showMessage('This model has not been exported yet',
    `The viewer expects <code>${escapeHtml(src)}</code>, exported from SolidWorks.`,
    `<a href="${guide}" target="_blank" rel="noopener">How to export it from SolidWorks →</a>`);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------------------------------------------- hash */

function updateHash() {
  const h = `#${state.version.id}/${state.item.id}`;
  if (location.hash !== h) history.replaceState(null, '', h);
}

function fromHash() {
  const [vid, iid] = location.hash.slice(1).split('/');
  const v = state.manifest.versions.find((x) => x.id === vid) || state.manifest.versions[0];
  selectVersion(v, iid);
}

window.addEventListener('hashchange', () => {
  const [vid, iid] = location.hash.slice(1).split('/');
  if (vid === state.version?.id && iid === state.item?.id) return;
  fromHash();
});

/* ------------------------------------------------------------------- boot */

async function boot() {
  resize();
  $$('[data-look]').forEach((x) => x.classList.toggle('active', x.dataset.look === state.look));
  try {
    const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.manifest = await res.json();
  } catch (err) {
    return showMessage('Could not read the model list', `${MANIFEST_URL}: ${escapeHtml(err.message || err)}`);
  }
  if (state.manifest.title) {
    $('#title').textContent = state.manifest.title;
  }
  if (state.manifest.repo) $('#repoLink').href = state.manifest.repo;
  else $('#repoLink').hidden = true;
  fromHash();
}

boot();
