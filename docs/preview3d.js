// Pieces in 3D, shared by the box editor and the module editor: the acrylic materials (the
// viewer's "Acrylic" colours) and a tree of placed pieces, as built by lib/assembly.js, turned
// into three.js groups and meshes.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { extrudeArrays } from './lib/extrude.js';

const physical = (color, opts = {}) => {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.4, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.2, side: THREE.DoubleSide, ...opts });
  if (m.transparent) Object.assign(m, { depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  return m;
};
export const MATERIALS = {
  inner: physical('#f2f1ec', { roughness: 0.55 }),
  middle: physical('#16171a', { roughness: 0.28 }),
  outer: physical('#cfe8ef', { roughness: 0.06, transparent: true, opacity: 0.4 }),
  back: physical('#c9ccd1', { roughness: 0.5 }),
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

// A tree node ({ name, basis?, face?, translation?, mesh?, children }) as three.js groups.
// Every group that holds a piece is passed to onPiece (the parts explode.js moves).
export function toThree(node, onPiece = () => {}) {
  const g = new THREE.Group();
  g.name = node.name;
  if (node.basis) {
    const [U, W, N] = node.basis.map((v) => new THREE.Vector3(...v));
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, W, N));
    g.userData.face = node.face;
  }
  if (node.translation) g.position.set(...node.translation);
  if (node.mesh) { g.add(new THREE.Mesh(pieceGeometry(node.mesh), MATERIALS[node.mesh.material] || MATERIALS.back)); onPiece(g); }
  for (const c of node.children || []) g.add(toThree(c, onPiece));
  return g;
}
