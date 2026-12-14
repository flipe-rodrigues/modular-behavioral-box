// Module geometry from data: turns a template and a module file into the 2D outline and
// holes of every piece. No dependencies, so the same file runs in the browser (editor,
// configurator) and in Node (3D build, cut files, checks).
//
// Conventions (see docs/data/README.md):
// - millimetres, y up, seen from OUTSIDE the box, module in its locked position;
// - a shape is { kind: 'circle', c: [x, y], r } or { kind: 'poly', pts: [[x, y], ...] };
// - a feature is { type: 'circle' | 'rect' | 'slot' | 'polygon' | 'screw', ... } and becomes
//   a hole; a 'screw' hole takes its size from the screw the sheet calls for;
// - the sheet (thickness) decides the screw (fasteners.json), and everything that depends on
//   either (screw holes, nut slots, edge joints, margins) is worked out here from the two.

const TAU = Math.PI * 2;

/* ------------------------------------------------------------- features */

const rot = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const at = (pts, [cx, cy] = [0, 0], deg = 0) => pts.map((p) => { const [x, y] = rot(p, (deg * Math.PI) / 180); return [x + cx, y + cy]; });

// A feature (data) as a shape. `ctx` ({ thickness, screw }, from sheetContext) sizes screw holes.
export function featureShape(f, ctx) {
  switch (f.type) {
    case 'circle': return { kind: 'circle', c: f.at || [0, 0], r: f.d / 2 };
    case 'screw': {
      const d = ctx?.screw?.holes?.[f.fit];
      if (!d) throw new Error(`no "${f.fit}" hole size for screw ${ctx?.screw?.size ?? '(none: pass a sheet context)'}`);
      return { kind: 'circle', c: f.at || [0, 0], r: d / 2 };
    }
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
export function moduleParts(template, mod, ctx) {
  const T = ctx.thickness;
  const shape = (f) => featureShape(f, ctx);
  const parts = [];
  template.pieces.forEach((tp, k) => {
    const own = mod.pieces[tp.id];
    if (!own) return;
    const outline = shape(own.outline || tp.outline);
    const holes = [...(own.holes || tp.holes), ...(own.features || [])].map(shape);
    parts.push({ id: tp.id, name: tp.name, layer: tp.layer, material: tp.material, z: T * k, outline, holes });
  });
  for (const x of mod.extraPieces || []) {
    parts.push({ id: x.id, name: x.name, layer: x.layer, material: x.material, z: T * x.stack, outline: shape(x.outline), holes: (x.holes || []).map(shape), placementAssumed: !!x.placementAssumed });
  }
  return parts;
}

/* ---------------------------------------------------------------- sheet */

// The sheet a box is cut from decides its screw: { thickness, width, height, screw }.
export function sheetContext(sheet, fasteners) {
  const size = fasteners.bySheetThickness[String(sheet.thickness)];
  if (!size) throw new Error(`no screw size is set for ${sheet.thickness} mm sheet (fasteners.json has: ${Object.keys(fasteners.bySheetThickness).join(', ')} mm)`);
  return { ...sheet, screw: { size, ...fasteners.screws[size] } };
}

/* ---------------------------------------------------------------- walls */

export const LAYERS = ['inner', 'middle', 'outer'];
const arc = (c, r, a0, a1, maxErr = 0.01) => {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (2 * Math.acos(Math.max(-1, 1 - maxErr / r)))));
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; });
};
const turn = (pts, k) => pts.map(([x, y]) => (k % 4 === 0 ? [x, y] : k % 4 === 1 ? [-y, x] : k % 4 === 2 ? [-x, -y] : [y, -x]));
const dedupe = (pts) => pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });

// Outline of one wall layer: a w × h rectangle (half sizes a, b) whose edges are half tab,
// half recessed by one sheet thickness, turning like a pinwheel so that four walls meeting
// at a corner interlock. Seen from outside, each edge's tab is its first half going
// anticlockwise. Optional cross slots (screw + square nut) are cut into each edge's tab.
function pinwheel(a, b, T, r, slot) {
  const edge = (A, B) => { // the bottom edge for half sizes A (along) and B (across), anticlockwise
    const pts = arc([-A + T + r, -B + r], r, Math.PI, 1.5 * Math.PI);
    if (slot) {
      const x = -A / 2, w = slot.width / 2, nw = slot.nutWidth / 2, e1 = slot.nutFromEdge, e2 = e1 + slot.nutThickness, d = slot.depth;
      pts.push([x - w, -B], [x - w, -B + e1], [x - nw, -B + e1], [x - nw, -B + e2], [x - w, -B + e2], [x - w, -B + d],
        [x + w, -B + d], [x + w, -B + e2], [x + nw, -B + e2], [x + nw, -B + e1], [x + w, -B + e1], [x + w, -B]);
    }
    pts.push(...arc([-r, -B + r], r, 1.5 * Math.PI, 2 * Math.PI), [0, -B + T]);
    return pts;
  };
  return dedupe([...edge(a, b), ...turn(edge(b, a), 1), ...turn(edge(a, b), 2), ...turn(edge(b, a), 3)]);
}

// A rectangle of half sizes (a, b) with the same corner drawn at all four corners; the corner
// polyline is given for the top-right corner, relative to it, running anticlockwise.
function cornered(a, b, corner) {
  const pts = [];
  [[a, b], [-a, b], [-a, -b], [a, -b]].forEach(([cx, cy], k) => { for (const [x, y] of turn(corner, k)) pts.push([cx + x, cy + y]); });
  return dedupe(pts);
}

// Every wall layer, as { frame: { outline, holes }, lid: { outline, holes } } per layer, for a
// wall of cols × rows slots. `plain` lists "row,col" slots left solid. Holes are shapes.
export function wallLayers(template, ctx, cols, rows, plain = new Set()) {
  const W = template.wall, P = template.slot.pitch, T = ctx.thickness, S = ctx.screw;
  const r = Math.min(W.edge.cornerRadius, T);
  const cx = (cols * P) / 2 + W.edge.margin * T, cy = (rows * P) / 2 + W.edge.margin * T; // inside of the box
  const lx = ((cols - 2) * P) / 2, ly = ((rows - 2) * P) / 2;                          // lid corners
  const slots = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    slots.push({ key: `${row},${col}`, row, col, x: (col - (cols - 1) / 2) * P, y: ((rows - 1) / 2 - row) * P, lid: row > 0 && row < rows - 1 && col > 0 && col < cols - 1 });
  }
  const poly = (pts) => ({ kind: 'poly', pts });
  const slotHole = (L, s) => poly(W.slotHoles[L].map(([x, y]) => [x + s.x, y + s.y]));
  const circle = (d, c) => ({ kind: 'circle', c, r: d / 2 });
  const out = {};
  LAYERS.forEach((L, k) => {
    const a = cx + (k + 1) * T, b = cy + (k + 1) * T;
    const slot = L === W.joint.slotLayer ? { ...S.jointSlot, depth: W.joint.depth * T } : null;
    const frameHoles = slots.filter((s) => !s.lid && !plain.has(s.key)).map((s) => slotHole(L, s));
    frameHoles.push(poly(cornered(lx, ly, W.lid[L].hole)));
    if (L === W.lid.screws.frame) for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) frameHoles.push(circle(S.holes.lid, [sx * lx, sy * ly]));
    if (L === W.joint.headLayer) {
      // one screw per edge, through this layer into the cross slot of the wall alongside
      const am = cx + 2 * T, bm = cy + 2 * T, o = W.joint.headOffset * T; // middle layer half sizes; screw line
      for (const c of [[am / 2, -(cy + o)], [cx + o, bm / 2], [-am / 2, cy + o], [-(cx + o), -bm / 2]]) frameHoles.push(circle(S.holes.joint, c));
    }
    const lidHoles = slots.filter((s) => s.lid && !plain.has(s.key)).map((s) => slotHole(L, s));
    if (L === W.lid.screws.lid) for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) lidHoles.push(circle(S.holes.lid, [sx * lx, sy * ly]));
    out[L] = {
      frame: { outline: poly(pinwheel(a, b, T, r, slot)), holes: frameHoles },
      lid: { outline: poly(cornered(lx, ly, W.lid[L].lid)), holes: lidHoles },
    };
  });
  return { layers: out, slots, inside: [cx, cy] };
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
// modules that exist ("plain" is always allowed); with `fasteners`, the sheet is checked too.
export function checkBox(box, moduleIds, fasteners) {
  const problems = [];
  const sheet = box.sheet || {};
  if (!(sheet.thickness > 0)) problems.push('sheet.thickness is missing');
  else if (fasteners && !fasteners.bySheetThickness[String(sheet.thickness)]) problems.push(`sheet.thickness is ${sheet.thickness} mm: no screw is set for it (fasteners.json has ${Object.keys(fasteners.bySheetThickness).join(', ')} mm)`);
  for (const k of ['width', 'height']) if (sheet[k] !== undefined && !(sheet[k] > 0)) problems.push(`sheet.${k} must be a size in mm`);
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
