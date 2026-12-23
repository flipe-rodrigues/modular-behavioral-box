// A v3 box as a tree of placed pieces, from data: the template, fasteners, modules and a box
// file. Shared by the build script (which writes it as a GLB) and the editor (which shows it
// with three.js), so both show exactly the same box. No dependencies.
//
// Node names match what the viewer expects ("v3 box / wall-N / lid / poke module-1 / ...").
// Units are mm. A node is { name, children?, basis?, translation?, mesh? }:
// - basis: [U, W, N], the wall's own axes on the box (columns of a rotation);
// - translation: [x, y, z] in the parent's frame;
// - mesh: { key, id, name, material, loops, depth }, where key names identical geometry,
//   material is inner | middle | outer | back, and loops is the outline then its holes.
import * as G from './geometry.js';
import * as CAM from './cameras.js';

const lidChecks = new Map(); // lid hardware checks, by wall size, hinge edge and sheet

// Outward normal N and in-plane axes U, W (U × W = N) of each wall: U to the right and W up,
// seen from outside the box.
export const FACES = [
  { name: 'front', N: [0, 0, 1], U: [1, 0, 0], W: [0, 1, 0] },
  { name: 'right', N: [1, 0, 0], U: [0, 0, -1], W: [0, 1, 0] },
  { name: 'back', N: [0, 0, -1], U: [-1, 0, 0], W: [0, 1, 0] },
  { name: 'left', N: [-1, 0, 0], U: [0, 0, 1], W: [0, 1, 0] },
  { name: 'top', N: [0, 1, 0], U: [1, 0, 0], W: [0, 0, -1] },
  { name: 'bottom', N: [0, -1, 0], U: [1, 0, 0], W: [0, 0, 1] },
];

// The rotation, as a quaternion [x, y, z, w], of a 3 × 3 matrix given by its rows.
function quaternionOf([[a, b, c], [d, e, f], [g, h, i]]) {
  const t = a + e + i;
  if (t > 0) { const s = 0.5 / Math.sqrt(t + 1); return [(h - f) * s, (c - g) * s, (d - b) * s, 0.25 / s]; }
  if (a > e && a > i) { const s = 2 * Math.sqrt(1 + a - e - i); return [0.25 * s, (b + d) / s, (c + g) / s, (h - f) / s]; }
  if (e > i) { const s = 2 * Math.sqrt(1 + e - a - i); return [(b + d) / s, 0.25 * s, (f + h) / s, (c - g) / s]; }
  const s = 2 * Math.sqrt(1 + i - a - e); return [(c + g) / s, (f + h) / s, 0.25 * s, (d - b) / s];
}
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const inFrame = (f, [x, y, z]) => [0, 1, 2].map((k) => f.U[k] * x + f.W[k] * y + f.N[k] * z); // a wall's local point in the box

// A piece's scores, as thin bands on its outer face (children of the piece's node, so they move with it).
export const scoreNodes = (name, p, T) => (p.scores || []).map((P, i) => ({ name: `${name} score${i ? ` ${i + 1}` : ''}`, translation: [0, 0, T - 0.08], mesh: { key: `score|${name}|${i}`, id: `${name} score ${i + 1}`, name: `${name} score`, material: 'score', loops: G.scoreBand(P), depth: 0.1 } }));
const NAME_BY_LAYER = { inner: 'inner layer', middle: 'middle layer', outer: 'outer layer' };
const loopsOf = (outline, holes) => [G.toPolygon(outline, 0.02), ...holes.map((h) => G.toPolygon(h, 0.02))];

// modules: { id: module json }. Returns { problems } if the box file is not valid, else
// { problems: [], ctx, size, half, outside, root, modules, wallFor, counts, plainSlots, emptySlots, lids }.
// Walls listed in box.noLid (the floor if the box file has none) are one piece per layer, with their inner modules in the wall itself.
// Every other wall has a lid, hinged on the edge box.hinges names for it (G.defaultHinge if none),
// with its hinges and two latches (G.lidHardware) on the wall and the lid.
// cameras: the camera catalogue (cameras.json), to draw the cameras box.cameras places.
export function boxModel({ template, fasteners, modules: modFiles, box, cameras: catalogue }) {
  const problems = G.checkBox(box, new Set(Object.keys(modFiles)), fasteners);
  if (problems.length) return { problems };
  const ctx = G.sheetContext(box.sheet, fasteners);
  // every module the box uses must pass its checks on this sheet (some fit one sheet only)
  const used = new Set([box.fill ?? 'blank', ...Object.values(box.walls || {}).flatMap((w) => Object.values(w))]);
  used.delete(G.PLAIN);
  used.delete(G.EMPTY);
  for (const id of used) {
    for (const x of G.checkModule(template, modFiles[id], ctx).filter((c) => c.level === 'error')) {
      problems.push(`${modFiles[id].name || id} on ${ctx.thickness} mm sheet: ${x.piece ? `${x.piece}${x.feature != null ? ` hole ${x.feature + 1}` : ''}: ` : ''}${x.text}`);
    }
  }
  if (problems.length) return { problems };
  template = G.sizedTemplate(template, ctx);
  const T = ctx.thickness, P = template.slot.pitch;
  const size = G.boxSize(box);
  const fill = box.fill ?? 'blank';
  const inside = (n) => (n * P) / 2 + template.wall.edge.margin * T; // half the inside across n slots
  const half = [inside(size.wide), inside(size.tall), inside(size.deep)];
  const outside = half.map((h) => 2 * (h + 3 * T));

  const modules = {}, components = {}, mechanisms = {};
  for (const [id, mod] of Object.entries(modFiles)) {
    if (!used.has(id)) continue; // a module that fits another sheet only may not build on this one
    // template pieces are named by their layer; a module's own extra pieces keep their names
    const extra = new Set((mod.extraPieces || []).map((x) => x.id));
    modules[id] = G.moduleParts(template, mod, ctx).map((p) => ({ ...p, name: (!extra.has(p.id) && NAME_BY_LAYER[p.layer]) || p.name, loops: loopsOf(p.outline, p.holes) }));
    components[id] = G.moduleComponents(mod, ctx);
    mechanisms[id] = G.moduleMechanism(mod, ctx);
  }

  const layout = box.walls || {};
  const typeAt = (face, key) => layout[face]?.[key] ?? fill;
  const noLid = new Set(G.noLidOf(box));
  const wallCache = new Map();
  const wallFor = (fi) => {
    const f = FACES[fi];
    const { cols, rows } = G.wallGrid(f.name, size);
    const plain = new Set();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (typeAt(f.name, `${r},${c}`) === G.PLAIN) plain.add(`${r},${c}`);
    const lid = !box.coupon && !noLid.has(f.name);
    const hinge = box.hinges?.[f.name] ?? G.defaultHinge(f.name, cols, rows);
    const vents = !!template.wall.vents && (!!box.coupon || G.ventsOf(box).includes(f.name)); // built-in vents (box.vents, the ceiling unless it says; every wall of a coupon box)
    const key = `${cols}x${rows}${lid ? `|hinge ${hinge}` : '|no lid'}${vents ? '|vents' : ''}|${[...plain].sort().join(';')}`;
    if (!wallCache.has(key)) {
      const t = box.coupon ? G.couponTemplate(template) : template;
      const w = G.wallLayers(t, ctx, cols, rows, plain, { lid, hinge, vents, pins: !!box.coupon });
      wallCache.set(key, { key, cols, rows, plain, lid, hinge, ...w, hardwareParts: w.hardware ? G.lidHardware(template, ctx, w.hardware) : [], joint: G.jointHardware(t, ctx, cols, rows) });
    }
    return wallCache.get(key);
  };

  // every lid's hardware must clear the slot openings and peek holes (a lid edge one slot long has no room)
  for (const fi of FACES.keys()) {
    const w = wallFor(fi);
    if (!w.lid) continue;
    const found = lidChecks.get(`${w.cols}x${w.rows}|${w.hinge}|${ctx.thickness}`) ?? G.checkLid(template, ctx, w.cols, w.rows, w.hinge);
    lidChecks.set(`${w.cols}x${w.rows}|${w.hinge}|${ctx.thickness}`, found);
    if (found.length) problems.push(`${FACES[fi].name} wall's lid: ${found[0]}${w.cols === 3 && w.rows === 3 ? '. A wall 3 slots each way has no room for the hinges and latches: make it without a lid' : '. Hinge it on an edge at least 4 slots long, or make the wall without a lid'}`);
  }
  if (problems.length) return { problems };

  // the cameras the box file places (lib/cameras.js), by "wall|slot"
  const camerasAt = new Map();
  if (box.cameras && catalogue && modFiles[CAM.CAMERA]) {
    const pb = CAM.plannerBox({ template, fasteners, modules: modFiles, box });
    const { out, problems: cp } = CAM.placedCameras(pb, catalogue, box.cameras);
    if (cp.length) return { problems: cp };
    for (const c of out) camerasAt.set(`${c.slot.wall}|${c.slot.key}`, { pb, c });
  }

  const counts = {};
  let plainSlots = 0, emptySlots = 0, lids = 0;
  const root = { name: 'v3 box', children: [] };
  const wallNodes = FACES.map((f, fi) => ({ name: `wall-${fi + 1}`, face: f.name, basis: [f.U, f.W, f.N], children: [] }));
  let joints = 0;
  FACES.forEach((f, fi) => {
    const h = f.N.reduce((s, n, k) => s + Math.abs(n) * half[k], 0); // distance of the inside face
    const w = wallFor(fi);
    const notes = [w.lid ? '' : 'no lid', w.plain.size ? `${w.plain.size} none` : ''].filter(Boolean);
    const tag = notes.length ? ` (${notes.join(', ')})` : '';
    plainSlots += w.plain.size;
    const wn = wallNodes[fi];
    const layer = (part, L, li) => {
      const { outline, holes } = w.layers[L][part];
      const name = `${part === 'frame' ? 'wall' : 'lid'} ${L} layer`;
      return { name, translation: [0, 0, h + T * li], mesh: { key: `${w.key}|${part}|${L}`, id: `${name}|${w.key}`, name: `${name}${tag}`, material: L, loops: loopsOf(outline, holes), depth: T } };
    };
    G.LAYERS.forEach((L, li) => wn.children.push(layer('frame', L, li)));
    const lid = w.lid ? { name: 'lid', mech: lidMechanism(template, ctx, w.hardware, h), children: G.LAYERS.map((L, li) => layer('lid', L, li)) } : null;
    if (lid) { wn.children.push(lid); lids++; }
    // the vents' black plugs, glued into the outer layer (cut from the middle layer's sheet)
    for (const v of w.vents || []) {
      const rel = (l) => l.map(([x, y]) => [x - v.at[0], y - v.at[1]]), key = `vent plug|${T}|${v.turn.toFixed(3)}`;
      (v.part === 'lid' && lid ? lid : wn).children.push({ name: 'vent plug', translation: [v.at[0], v.at[1], h + 2 * T], mesh: { key, id: key, name: 'vent plug (black, cut from the middle layer)', material: 'middle', loops: [rel(v.plug.outline), ...v.plug.holes.map(rel)], depth: T } });
    }
    for (const p of w.hardwareParts) {
      const [x, y, z] = p.translation;
      (p.attach === 'lid' && lid ? lid : wn).children.push({ name: p.name, translation: [x, y, h + 3 * T + z], rotation: p.rotation, mesh: { key: `hw|${p.key}`, id: `hw|${p.key}`, name: p.name, material: p.material, loops: p.loops, depth: p.depth } });
    }
    // The joint screws through this wall's outer layer, each one piece (shaft and head in one group,
    // set on the outer face, so they explode together, with the outer layer), and their nuts, in
    // the wall alongside whose slit they drop in through (they explode with that wall's middle
    // layer: explode.js moves a "joint screw-N" or "joint nut-N" group whole, with the layer nearest
    // its origin). Nylon.
    const piece = (p, z = 0) => ({ name: p.name, translation: [0, 0, z], mesh: { key: `joint|${p.key}`, id: `joint|${p.key}`, name: p.name, material: 'nylon', loops: p.loops, depth: p.depth } });
    for (let j = 0; j < w.joint.parts.length / 3; j++) {
      const ps = w.joint.parts.filter((p) => p.joint === j), [x, y] = ps[0].at, n = ++joints, top = h + 3 * T;
      wn.children.push({ name: `joint screw-${n}`, translation: [x, y, top], children: ps.filter((p) => p.kind === 'screw').map((p) => piece(p, h + p.z - top)) });
      // the nut, in the frame of the wall alongside: the one whose outward normal is this edge's outward direction
      const nut = ps.find((p) => p.kind === 'nut'), out = inFrame(f, [...nut.out, 0]);
      const ai = FACES.findIndex((g) => dot(g.N, out) > 0.5), A = FACES[ai];
      const at = inFrame(f, [x, y, h + nut.z]), basis = [f.U, f.W, f.N];
      wallNodes[ai].children.push({ name: `joint nut-${n}`, translation: [dot(A.U, at), dot(A.W, at), dot(A.N, at)],
        rotation: quaternionOf([A.U, A.W, A.N].map((r) => basis.map((c) => dot(r, c)))), children: [piece(nut)] });
    }
    for (const s of w.slots) {
      const type = typeAt(f.name, s.key);
      if (type === G.EMPTY) emptySlots++;
      if (G.noModule(type)) continue;
      // turned in its slot so its cable leaves the way the wall wants (G.moduleTurn)
      // and then as much more as the box file turns that slot (G.slotTurnOf)
      const k = (G.moduleTurn(modFiles[type], f.name, s.x, s.y) + G.slotTurnOf(box, f.name, s.key) / 90) % 4;
      counts[type] = (counts[type] || 0) + 1;
      // a camera's module, bored along its camera's axis (lib/cameras.js), is its own
      const cat = camerasAt.get(`${f.name}|${s.key}`);
      const bored = cat && cat.c.pose.mode === 'bore';
      const parts = bored
        ? G.moduleParts(template, CAM.mountModule(cat.pb, modFiles, cat.c, k), ctx).map((p) => ({ ...p, name: NAME_BY_LAYER[p.layer] || p.name, loops: loopsOf(p.outline, p.holes) }))
        : modules[type];
      const meshKey = bored ? `${type}|${f.name}|${s.key}` : type;
      (s.lid && lid ? lid : wn).children.push({
        name: `${type} module-${counts[type]}`, slot: { face: f.name, key: s.key }, translation: [s.x, s.y, 0],
        mech: { kind: 'lock', angle: template.lock.insertAngle }, // see mechanisms.js
        ...(k ? { rotation: [0, 0, Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)] } : {}),
        children: withMechanism(type, mechanisms[type], [
          ...parts.map((p) => ({ name: `${type} module ${p.name}`, moves: p.moves, ...lifted(G.partPose(p), h), mesh: { key: `${meshKey}|${p.name}`, id: `${type} module ${p.name}`, name: `${type} module ${p.name}`, material: G.lookOf(p), loops: p.loops, depth: T }, children: scoreNodes(`${type} module ${p.name}`, p, T) })),
          ...componentNodes(type, components[type], h),
          ...cameraNodes(cat, catalogue, k),
        ], h),
      });
    }
    root.children.push(wn);
  });
  return { problems: [], ctx, size, half, outside, root, modules, components, wallFor, typeAt, counts, plainSlots, emptySlots, lids };
}

// How a lid swings open (see mechanisms.js): about its hinge pins' axis, in the wall's frame (the
// lid node's parent), turning its far edge out of the box. The pins lie along the hinge edge, at
// the lid's edge (y = -B in the lid's canonical frame, see hingedLid) and a knuckle's radius above
// the wall's outer face (see lidHardware). angle: how far the lid opens, degrees.
export const LID_OPENS = 110;
function lidMechanism(template, ctx, hw, h) {
  if (!hw) return undefined;
  const rk = template.wall.lid.hinged.hinge.knuckleDiameter / 2;
  const turn = ([x, y]) => { for (let i = 0; i < ((hw.turns % 4) + 4) % 4; i++) [x, y] = [-y, x]; return [x, y]; };
  return { kind: 'lid', point: [...turn([0, -hw.B]), h + 3 * ctx.thickness + rk], axis: [...turn([1, 0]), 0], angle: LID_OPENS };
}

// A camera, its lens and its printed cradle (lib/cameras.js) as nodes in its module's frame,
// turned back by the module's k quarter turns. The cameras are components (not cut, noCap).
function cameraNodes(at, catalogue, k) {
  if (!at) return [];
  return CAM.cradleParts(at.pb, catalogue, at.c, k).map((p, i) => ({
    name: `camera module ${p.name}`, translation: p.translation, rotation: p.rotation,
    mesh: { key: `camera|${at.c.slot.wall}|${at.c.slot.key}|${i}|${p.translation.map((x) => x.toFixed(2)).join(',')}`, id: `camera module ${p.name}`, name: `camera module ${p.name}`, material: p.material, loops: [p.loops[0].map(([x, y]) => [x, y])], depth: p.depth },
  }));
}

// A piece's place in its module (G.partPose), the inner side of the face disc at z = h.
const lifted = (pose, h) => ({ ...pose, translation: [pose.translation[0], pose.translation[1], pose.translation[2] + h] });

// A module's nodes, those that move with its mechanism (G.moduleMechanism) put under one node that
// carries it as its mech (see mechanisms.js). The inner side of the face disc is at z = h.
export function withMechanism(type, m, nodes, h = 0) {
  if (!m || !nodes.some((n) => n.moves)) return nodes;
  const [x, z] = m.pivot;
  const beam = m.beam && { from: [m.beam.at[0], m.beam.from, h + m.beam.at[1]], to: [m.beam.at[0], m.beam.to, h + m.beam.at[1]], lever: m.beam.lever, blockedAt: m.beam.blockedAt };
  const mech = { kind: m.kind, point: [x, 0, h + z], axis: [0, -1, 0], angle: m.angle, ...(beam && { beam }) };
  return [...nodes.filter((n) => !n.moves), { name: `${type} module moving part`, mech, children: nodes.filter((n) => n.moves) }];
}

// A module's components (G.moduleComponents) as nodes in the module's frame, the inner side of
// its face disc at z = h. A node's model is { url, name }: url is relative to docs/, the file is
// in metres as glTF is, and its y axis goes along the module's axis (see G.moduleComponents);
// rotation is a quaternion [x, y, z, w].
export function componentNodes(type, list, h = 0) {
  return (list || []).map((c) => {
    const a = (c.angle * Math.PI) / 180, s = Math.SQRT1_2;
    // the model's y to the module's z and its z to -y (a quarter turn about x), then the angle about z
    const qx = [s, 0, 0, s], qz = [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
    const rotation = [qz[3] * qx[0], qz[2] * qx[0], qz[2] * qx[3], qz[3] * qx[3]]; // qz · qx
    return { name: `${type} module ${c.name}`, moves: c.moves, translation: [c.at[0], c.at[1], h + c.z], rotation, model: { url: c.model, name: `${type} module ${c.name}`, solid: c.solid } };
  });
}
