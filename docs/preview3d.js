// Pieces in 3D, shared by the box editor and the module editor: the acrylic materials (the
// viewer's "Acrylic" colours) and a tree of placed pieces, as built by lib/assembly.js, turned
// into three.js groups and meshes.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { extrudeArrays } from './lib/extrude.js';

const physical = (color, opts = {}) => {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.4, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.2, side: THREE.DoubleSide, ...opts });
  if (m.transparent) Object.assign(m, { depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  return m;
};
export const MATERIALS = {
  // cut matte side up, and that side faces into the box: no sheen, so the LED rings don't glare in it
  inner: physical('#f2f1ec', { roughness: 1, clearcoat: 0, specularIntensity: 0.25 }),
  matteBlack: physical('#16171a', { roughness: 1, clearcoat: 0, specularIntensity: 0.25 }), // a black slug in the inner layer
  middle: physical('#16171a', { roughness: 0.28 }),
  outer: physical('#cfe8ef', { roughness: 0.06, transparent: true, opacity: 0.4 }),
  back: physical('#c9ccd1', { roughness: 0.5 }),
  opal: physical('#f4f3ee', { roughness: 0.3, transparent: true, opacity: 0.8 }), // the poke's lens
  printed: physical('#d9822b', { roughness: 0.6, clearcoat: 0 }), // the lid's printed hinges and latch
  nylon: physical('#d9822b', { roughness: 0.6, clearcoat: 0 }), // the wall joints' screws and nuts: coloured as the printed hinges and latch
  score: physical('#f7f7f4', { roughness: 0.95, clearcoat: 0, transparent: true, opacity: 0.85 }), // a line scored on clear acrylic: frosted
  metal: physical('#a3aab2', { roughness: 0.32, metalness: 0.85, clearcoat: 0 }),
  spring: physical('#b8925a', { roughness: 0.35, metalness: 0.8, clearcoat: 0 }),
};

const v2 = (l) => l.map((p) => new THREE.Vector2(p.x, p.y));
const triangulate = (outer, holes) => THREE.ShapeUtils.triangulateShape(v2(outer), holes.map(v2));
const geoCache = new Map();
// After a module changes under the same name (one of your modules, edited in another tab).
export const clearGeometryCache = () => geoCache.clear();
// A piece's geometry: its loops (outline, then holes) extruded to its depth. Pieces with the
// same key share one geometry.
export function pieceGeometry(mesh) {
  const k = `${mesh.depth}|${mesh.key}`;
  if (!geoCache.has(k)) {
    if (geoCache.size > 400) geoCache.clear(); // edited pieces keep making new keys
    const { position, normal, index } = extrudeArrays(mesh.loops, mesh.depth, triangulate);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setIndex(index);
    geoCache.set(k, mergeVertices(g, 1e-4));
  }
  return geoCache.get(k);
}

// A module's components (circuit boards, a speaker: lib/assembly.js componentNodes) are 3D
// models, loaded once each and merged into one mesh per colour, in millimetres, so that each
// explodes whole and every module that holds one shares its geometry.
const loader = new GLTFLoader();
const models = new Map(); // url -> { ready: [{ geometry, material }] | null, promise }
function loadModel(url) {
  if (!models.has(url)) {
    const entry = { ready: null };
    entry.promise = loader.loadAsync(url).then(({ scene }) => {
      scene.updateMatrixWorld(true);
      const mm = new THREE.Matrix4().makeScale(1000, 1000, 1000); // glTF is in metres
      const byColour = new Map();
      scene.traverse((o) => {
        if (!o.isMesh) return;
        const m = o.material, key = `${m.color?.getHexString()}|${m.metalness}|${m.roughness}`;
        if (!byColour.has(key)) byColour.set(key, { material: Object.assign(m.clone(), { side: THREE.DoubleSide }), geos: [] });
        const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(mm, o.matrixWorld));
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
        byColour.get(key).geos.push(g.index ? g.toNonIndexed() : g);
      });
      entry.ready = [...byColour.values()].map(({ material, geos }) => ({ material, geometry: mergeGeometries(geos, false) }));
    }).catch((e) => { console.warn(`component model ${url}: ${e.message || e}`); entry.ready = []; });
    models.set(url, entry);
  }
  return models.get(url);
}
// Resolves when every component model that toThree asked for has loaded; build again then.
export const modelsLoaded = () => Promise.all([...models.values()].map((e) => e.promise));
export const modelsPending = () => [...models.values()].some((e) => !e.ready);

// "Flat", as in the viewer: the lighting off. No reflections or highlights (no environment map, no
// key light), an even light from all round instead, and each piece's edges drawn so that its shape
// stays readable. flatLighting returns set(flat, root); call it again after rebuilding root.
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x1d2329, transparent: true, opacity: 0.55 });
const edgeGeometries = new WeakMap(); // a mesh's geometry -> its edges, shared like the geometry
function showEdges(root, on) {
  const meshes = [];
  root?.traverse((o) => { if (o.isMesh && !o.userData.glow && !o.userData.pick) meshes.push(o); });
  for (const o of meshes) {
    let e = o.children.find((c) => c.userData.edges);
    if (on && !e) {
      if (!edgeGeometries.has(o.geometry)) edgeGeometries.set(o.geometry, new THREE.EdgesGeometry(o.geometry, 25));
      e = new THREE.LineSegments(edgeGeometries.get(o.geometry), edgeMaterial);
      e.userData.edges = true;
      e.raycast = () => {}; // clicks go to the piece, not its edges
      o.add(e);
    }
    if (e) e.visible = on;
  }
}
export function flatLighting(scene, key, hemi) {
  const env = scene.environment;
  return (flat, root) => {
    scene.environment = flat ? null : env;
    key.visible = !flat;
    hemi.intensity = flat ? 2.6 : 0.55;
    hemi.groundColor.set(flat ? 0xc4cbd2 : 0x9aa4ae);
    showEdges(root, flat);
  };
}

// A tree node ({ name, basis?, face?, translation?, rotation?, mesh?, model?, children }) as
// three.js groups. Every group that holds a piece is passed to onPiece (the parts explode.js
// moves). A component whose model is still loading is left out: see modelsLoaded.
export function toThree(node, onPiece = () => {}) {
  const g = new THREE.Group();
  g.name = node.name;
  if (node.basis) {
    const [U, W, N] = node.basis.map((v) => new THREE.Vector3(...v));
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, W, N));
    g.userData.face = node.face;
  }
  if (node.translation) g.position.set(...node.translation);
  if (node.rotation) g.quaternion.fromArray(node.rotation);
  if (node.mech) g.userData.mech = node.mech; // mechanisms.js
  if (node.slot) g.userData.slot = node.slot; // { face, key }: the slot this module is in
  if (node.model) {
    const { ready } = loadModel(node.model.url);
    if (ready?.length) {
      ready.forEach(({ geometry, material }, k) => { const m = new THREE.Mesh(geometry, material); m.name = `${node.model.name}_${k + 1}`; m.userData.noCap = !node.model.solid; g.add(m); });
      onPiece(g);
    }
  }
  if (node.mesh) { g.add(new THREE.Mesh(pieceGeometry(node.mesh), (/black slug$/.test(node.name) && MATERIALS.matteBlack) || MATERIALS[node.mesh.material] || MATERIALS.back)); onPiece(g); }
  for (const c of node.children || []) g.add(toThree(c, onPiece));
  return g;
}
