// Module geometry from data: turns a template and a module file into the 2D outline and
// holes of every piece. No dependencies, so the same file runs in the browser (editor,
// configurator) and in Node (3D build, cut files, checks).
//
// Conventions (see docs/data/README.md):
// - millimetres, y up, seen from OUTSIDE the box, module in its locked position;
// - a shape is { kind: 'circle', c: [x, y], r } or { kind: 'poly', pts: [[x, y], ...] };
// - a feature is { type: 'circle' | 'rect' | 'slot' | 'polygon', ... } and becomes a hole.

const TAU = Math.PI * 2;

/* ------------------------------------------------------------- features */

const rot = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const at = (pts, [cx, cy] = [0, 0], deg = 0) => pts.map((p) => { const [x, y] = rot(p, (deg * Math.PI) / 180); return [x + cx, y + cy]; });

// A feature (data) as a shape.
export function featureShape(f) {
  switch (f.type) {
    case 'circle': return { kind: 'circle', c: f.at || [0, 0], r: f.d / 2 };
    case 'rect': {
      const w = f.w / 2, h = f.h / 2;
      return { kind: 'poly', pts: at([[-w, -h], [w, -h], [w, h], [-w, h]], f.at, f.angle) };
    }
    case 'slot': { // stadium: straight sides, round ends
      const r = f.width / 2, s = f.length / 2 - r, n = 16, pts = [];
      for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (Math.PI * i) / n; pts.push([s + r * Math.cos(a), r * Math.sin(a)]); }
      for (let i = 0; i <= n; i++) { const a = Math.PI / 2 + (Math.PI * i) / n; pts.push([-s + r * Math.cos(a), r * Math.sin(a)]); }
      return { kind: 'poly', pts: at(pts, f.at, f.angle) };
    }
    case 'polygon': return { kind: 'poly', pts: at(f.points, f.at, f.angle) };
    default: throw new Error(`unknown feature type: ${f.type}`);
  }
}

// A shape as a polygon, with chords at most maxErr from a true circle.
export function toPolygon(s, maxErr = 0.01) {
  if (s.kind === 'poly') return s.pts;
  const n = Math.max(24, Math.ceil(TAU / (2 * Math.acos(Math.max(-1, 1 - maxErr / s.r)))));
  return Array.from({ length: n }, (_, i) => [s.c[0] + s.r * Math.cos((TAU * i) / n), s.c[1] + s.r * Math.sin((TAU * i) / n)]);
}

/* --------------------------------------------------------------- pieces */

// Every piece of a module: [{ id, name, layer, material, z, outline, holes }].
// Template pieces come first, in stacking order; a module uses the ones it lists, adds its
// features as holes, and may carry its own extra pieces.
export function moduleParts(template, mod) {
  const T = template.sheet.thickness;
  const parts = [];
  template.pieces.forEach((tp, k) => {
    const own = mod.pieces[tp.id];
    if (!own) return;
    const outline = featureShape(own.outline || tp.outline);
    const holes = [...(own.holes || tp.holes), ...(own.features || [])].map(featureShape);
    parts.push({ id: tp.id, name: tp.name, layer: tp.layer, material: tp.material, z: T * k, outline, holes });
  });
  for (const x of mod.extraPieces || []) {
    parts.push({ id: x.id, name: x.name, layer: x.layer, material: x.material, z: T * x.stack, outline: featureShape(x.outline), holes: (x.holes || []).map(featureShape), placementAssumed: !!x.placementAssumed });
  }
  return parts;
}

/* ---------------------------------------------------------------- boxes */

export const BOX_SIZE = { min: 3, max: 7, default: 5 }; // slots per side
export const PLAIN = 'plain'; // a slot with no module: the wall is left solid there

// Slots across and down each wall, from the box size (wide × deep × tall), seen from outside.
export function wallGrid(name, { wide, deep, tall }) {
  switch (name) {
    case 'front': case 'back': return { cols: wide, rows: tall };
    case 'left': case 'right': return { cols: deep, rows: tall };
    case 'top': case 'bottom': return { cols: wide, rows: deep };
    default: throw new Error(`unknown wall: ${name}`);
  }
}

// Checks a box file; returns a list of problems (empty if fine). `moduleIds` is the set of
// modules that exist; "plain" is always allowed.
export function checkBox(box, moduleIds) {
  const problems = [];
  const size = { wide: BOX_SIZE.default, deep: BOX_SIZE.default, tall: BOX_SIZE.default, ...(box.size || {}) };
  for (const [k, v] of Object.entries(size)) {
    if (!Number.isInteger(v) || v < BOX_SIZE.min || v > BOX_SIZE.max) problems.push(`size.${k} is ${v}: it must be a whole number from ${BOX_SIZE.min} to ${BOX_SIZE.max}`);
  }
  const known = (id) => id === PLAIN || moduleIds.has(id);
  if (box.fill !== undefined && !known(box.fill)) problems.push(`fill "${box.fill}" is not a module`);
  for (const [wall, slots] of Object.entries(box.walls || {})) {
    let grid;
    try { grid = wallGrid(wall, size); } catch (e) { problems.push(e.message); continue; }
    for (const [key, id] of Object.entries(slots)) {
      const m = /^(\d+),(\d+)$/.exec(key);
      if (!m || +m[1] >= grid.rows || +m[2] >= grid.cols) problems.push(`${wall} slot "${key}" is outside its ${grid.cols} × ${grid.rows} grid`);
      if (!known(id)) problems.push(`${wall} slot "${key}": "${id}" is not a module`);
    }
  }
  return problems;
}
