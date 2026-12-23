// Explode and section, shared by the viewer (index.html) and the box editor (editor.html),
// so both take a box apart the same way.
import * as THREE from 'three';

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
export const EXPLODE = {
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
// Hardware that never comes apart (a screw's shaft and head): the group moves whole, with the
// wall layer nearest the group's origin (assembly.js sets a joint screw's on the outer face, a
// joint nut's in the middle layer of the wall it drops into). The loader may number repeats.
const RIGID = /^joint (screw|nut)-\d+(_\d+)?$/i;
// A module's part that moves (assembly.js withMechanism: the lever) also moves whole, as one piece.
const WHOLE = / moving part(_\d+)?$/i;
const LAYER = / layer$/i;
const nameOf = (o) => (o.userData && o.userData.name) || o.name || '';

// Works out how every part moves; returns the stages, for applyExplode. root: the model, at
// rest; parts: the objects that move (each piece), all inside root.
export function prepareExplode(root, parts) {
  const ancestor = (obj, re) => { for (let o = obj; o && o !== root; o = o.parent) if (re.test(nameOf(o))) return o; return null; };
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const p of parts) box.expandByObject(p);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = size.length() / 2;
  const centreOf = (o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  // a part inside another part (a score on a piece) moves with it, not on its own
  const partSet = new Set(parts);
  const within = (obj) => { for (let o = obj.parent; o && o !== root; o = o.parent) if (partSet.has(o)) return true; return false; };
  const info = parts.map((obj) => {
    obj.userData.basePosition = obj.position.clone();
    if (within(obj)) { obj.userData.toLocal = new THREE.Matrix3(); return { part: obj, c: new THREE.Vector3(), carried: true }; }
    obj.userData.toLocal = new THREE.Matrix3().setFromMatrix4(obj.parent.matrixWorld).invert();
    const wall = ancestor(obj, WALL_NODE);
    const c = centreOf(obj);
    if (!wall) return { part: obj, c };
    const n = new THREE.Vector3().setFromMatrixColumn(wall.matrixWorld, 2).normalize();
    const groups = Object.fromEntries(NEST.map((l) => [l.key, ancestor(obj, l.node)]));
    const rigid = ancestor(obj, RIGID);
    const whole = ancestor(obj, WHOLE);
    return { part: obj, c, wall, n, p: (whole ? centreOf(whole) : c).dot(n), groups, rigid, at: rigid && new THREE.Vector3().setFromMatrixPosition(rigid.matrixWorld).dot(n) };
  });
  const walled = info.filter((i) => i.wall && !i.carried);
  if (!walled.length) { // radial fallback
    for (const i of info) {
      const d = i.c.sub(center), len = d.length();
      const dir = len > radius * 1e-4 ? d.multiplyScalar((len + radius * 0.3) / len) : d.set(0, 0, 0);
      i.part.userData.explode = { dir, by: { W: 1.2 } };
    }
    return [['W', 1]];
  }
  const isModule = (i) => !!i.groups.M;
  // per wall: where its stack starts and how far its layers span (inner to outer centre);
  // per group (a lid, a module): where it starts
  const base = new Map(), top = new Map();
  const lower = (k, v) => base.set(k, Math.min(base.get(k) ?? Infinity, v));
  const layers = new Map(); // per wall: where its layers' middles are
  for (const i of walled) {
    if (LAYER.test(nameOf(i.part)) && !isModule(i)) layers.set(i.wall, [...(layers.get(i.wall) || []), i.p]);
    if (i.rigid) continue;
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
    if (!i.wall || i.carried) { i.part.userData.explode = { dir: new THREE.Vector3(), by: {} }; continue; }
    const p0 = base.get(i.wall);
    const by = { W: dWall };
    for (const l of NEST) {
      const g = i.groups[l.key];
      if (g && active.has(l.key)) by[l.key] = clear(i.wall) - (base.get(g) - p0);
    }
    // S: wall and lid layers stretch from the wall's inner layer; a module's pieces spread
    // from its first piece.
    const near = i.rigid && (layers.get(i.wall) || [p0]).reduce((a, b) => (Math.abs(b - i.at) < Math.abs(a - i.at) ? b : a));
    by.S = isModule(i) ? (L + EXPLODE.piece) * (i.p - base.get(i.groups.M)) : L * ((i.rigid ? near : i.p) - p0);
    i.part.userData.explode = { dir: i.n, by };
  }
  return [...['W', ...NEST.map((l) => l.key)].filter((k) => active.has(k)), 'S'].map((k) => [k, EXPLODE.share[k]]);
}

// How far along each stage the slider is, 0–1, eased.
function stageProgress(stages, t) {
  const out = {};
  const total = (stages || []).reduce((s, [, w]) => s + w, 0) || 1;
  let at = 0;
  for (const [k, w] of stages || []) {
    const u = Math.min(1, Math.max(0, (t * total - at) / w));
    out[k] = u * u * (3 - 2 * u);
    at += w;
  }
  return out;
}

// Moves every part to slider position t (0 at rest, 1 fully apart).
export function applyExplode(root, parts, stages, t) {
  const s = stageProgress(stages, t);
  for (const obj of parts) {
    const { basePosition, explode, toLocal } = obj.userData;
    if (!basePosition || !explode) continue;
    const dist = Object.entries(explode.by).reduce((d, [k, v]) => d + (s[k] || 0) * v, 0);
    obj.position.copy(basePosition).add(explode.dir.clone().multiplyScalar(dist).applyMatrix3(toLocal));
  }
  root.updateMatrixWorld(true);
}

// Section: places plane across box along axis x, y or z, at t (0–1) of the way; it keeps
// the side below the cut, or above it when flipped.
export function placeSection(plane, box, { axis, t, flip }) {
  const i = { x: 0, y: 1, z: 2 }[axis];
  const min = box.min.getComponent(i), max = box.max.getComponent(i);
  const at = min + (max - min) * t;
  plane.normal.set(0, 0, 0).setComponent(i, flip ? 1 : -1);
  plane.constant = flip ? -at : at;
  return plane;
}
