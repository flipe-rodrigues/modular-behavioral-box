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
    case 'key': { // hex socket for the sheet's key (ctx.key.hex across flats; an optional key.kerf draws it smaller), a flat at the top
      const af = ctx?.key?.hex && ctx.key.hex - (ctx.key.kerf ?? 0);
      if (!af) throw new Error(`no hex key is set for ${ctx?.thickness ?? '?'} mm sheet (fasteners.json sheets)`);
      const R = af / Math.sqrt(3);
      return { kind: 'poly', pts: at(Array.from({ length: 6 }, (_, i) => [R * Math.cos((i * Math.PI) / 3), R * Math.sin((i * Math.PI) / 3)]), f.at, f.angle) };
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

/* ---------------------------------------------------------- safe edges */

// Rounds every corner that points into the material (a convex corner of a piece, or a
// reflex corner of a hole) to radius r, so no cut piece has an edge sharp enough to cut a
// finger. Only ever removes material, so fits and clearances can only get looser. Where a
// feature is too small for r (a narrow slot), the corner gets the largest radius that fits.
// pts: a closed polygon; isHole: whether the material is outside it. A vertex [x, y, rmax] is
// rounded to at most rmax.
const ROUND_TURN = 12 * Math.PI / 180; // a vertex turning more than this is a corner…
const SMOOTH_TOL = 0.05;                // outlines are first smoothed to within this (mm)
const BEND = 8 * Math.PI / 180;         // a side curving less than this counts as straight
const FINE = 8 * Math.PI / 180;         // the most a fillet turns at one vertex
// Douglas–Peucker on a closed loop: drops vertices within tol of the line through their
// neighbours (outlines traced from the drawings have 0.04 mm staircases in their corners).
function simplifyLoop(l, tol) {
  if (l.length < 8) return l;
  let a = 0, b = 0, best = -1;
  for (let i = 0; i < l.length; i++) { const d = (l[i][0] - l[0][0]) ** 2 + (l[i][1] - l[0][1]) ** 2; if (d > best) { best = d; b = i; } }
  const keep = Uint8Array.from(l, (p) => (p.length > 2 ? 1 : 0)); keep[a] = keep[b] = 1;
  const dp = (i, j) => { // i < j, possibly wrapping
    const idx = []; for (let k = i; k !== j; k = (k + 1) % l.length) idx.push(k); idx.push(j);
    const st = [[0, idx.length - 1]];
    while (st.length) {
      const [p, q] = st.pop(), A = l[idx[p]], B = l[idx[q]], L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1e-12;
      let md = 0, mi = -1;
      for (let k = p + 1; k < q; k++) { const P = l[idx[k]], d = Math.abs((B[0] - A[0]) * (A[1] - P[1]) - (A[0] - P[0]) * (B[1] - A[1])) / L; if (d > md) { md = d; mi = k; } }
      if (md > tol) { keep[idx[mi]] = 1; st.push([p, mi], [mi, q]); }
    }
  };
  dp(a, b); dp(b, a);
  return l.filter((_, i) => keep[i]);
}
export function soften(pts, isHole, r) {
  if (!(r > 0) || pts.length < 3) return pts;
  // A fillet meets its sides at a slight angle when a side bends near the corner; the next
  // pass rounds that small kink too.
  let out = simplifyLoop(pts, SMOOTH_TOL);
  for (let pass = 0; pass < 3; pass++) out = softenOnce(out, isHole, r);
  return out.map((p) => [p[0], p[1]]);
}
function softenOnce(pts, isHole, r) {
  let a2 = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
  const flip = isHole ? a2 > 0 : a2 < 0;
  let l = flip ? pts.slice().reverse() : pts.slice(); // now the material is on the left
  const n = l.length;
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1]], len = (v) => Math.hypot(v[0], v[1]);
  const seg = (i) => sub(l[(i + 1) % n], l[i]);
  const turn = (i) => { const u = seg((i - 1 + n) % n), v = seg(i); return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]); };
  const tu = l.map((_, i) => turn(i));
  // …unless it is a vertex of a traced or drawn curve that is already rounder than r: such a
  // vertex sits within a few hundredths of a millimetre of the curve through its neighbours.
  const sharp = l.map((_, i) => {
    if (tu[i] <= ROUND_TURN) return false;
    const leg = Math.min(len(seg((i - 1 + n) % n)), len(seg(i)));
    const rho = leg / (2 * Math.sin(tu[i] / 2));     // radius of the curve it would be part of
    const sag = (leg / 2) * Math.tan(tu[i] / 4);      // how far it sticks out from that curve's chord
    return rho < r || sag > 0.05;
  });
  if (!sharp.some(Boolean)) return pts;
  // runs of consecutive sharp vertices: one corner each (a traced corner may take several)
  let s0 = sharp.findIndex((v, i) => v && !(sharp[(i - 1 + n) % n] && len(seg((i - 1 + n) % n)) < 0.6 * r));
  if (s0 < 0) return pts; // one continuous sharp run: a tiny polygon, leave it
  const runs = [];
  for (let k = 0, i = s0; k < n; k++, i = (i + 1) % n) {
    if (!sharp[i]) continue;
    const prev = (i - 1 + n) % n; // one corner if it follows a sharp vertex closely
    if (sharp[prev] && runs.length && len(seg(prev)) < 0.6 * r) runs.at(-1).push(i); else runs.push([i]);
  }
  // A run that nearly doubles back (the round end of a narrow arm turns 180°) becomes several corners
  // of at most about 90° each, rounded one by one.
  for (let k = 0; k < runs.length; k++) {
    const run = runs[k], total = run.reduce((t, i) => t + tu[i], 0);
    if (total <= 150 * Math.PI / 180 || run.length < 2) continue;
    const parts = Math.ceil(total / (90 * Math.PI / 180)), out = [[]];
    let acc = 0;
    for (const i of run) { if (acc >= (total * out.length) / parts && out.length < parts) out.push([]); out.at(-1).push(i); acc += tu[i]; }
    runs.splice(k, 1, ...out.filter((x) => x.length));
    k += out.length - 1;
  }
  const used = new Set(); // vertices a fillet replaces
  const fillets = new Map(); // first vertex of a run -> arc points
  for (const run of runs) {
    const i0 = run[0], i1 = run.at(-1);
    const a = seg((i0 - 1 + n) % n), b = seg(i1), la = len(a), lb = len(b);
    const ua = [a[0] / la, a[1] / la], ub = [b[0] / lb, b[1] / lb];
    const T = Math.atan2(ua[0] * ub[1] - ua[1] * ub[0], ua[0] * ub[0] + ua[1] * ub[1]);
    if (T < ROUND_TURN || T > 175 * Math.PI / 180) continue;
    // where the incoming and outgoing edges meet
    const A0 = l[i0], B0 = l[i1], den = ua[0] * ub[1] - ua[1] * ub[0];
    const s = ((B0[0] - A0[0]) * ub[1] - (B0[1] - A0[1]) * ub[0]) / den;
    const P = [A0[0] + ua[0] * s, A0[1] + ua[1] * s];
    // room along each edge: back over nearly straight vertices, half of what is shared with the next corner
    // (a side that bends less than BEND still counts as straight: the fillet then sits at most
    // a few thousandths of a millimetre off it)
    const room = (from, dir) => {
      let d = Math.max(0, dir < 0 ? s : len(sub(B0, P))), i = from, bend = 0;
      for (let k = 0; k < n; k++) {
        const j = dir < 0 ? (i - 1 + n) % n : (i + 1) % n, L = len(sub(l[j], l[i]));
        bend += Math.abs(tu[j]);
        if (sharp[j] || bend > BEND) return { d: d + L / 2, stop: j };
        d += L; i = j;
      }
      return { d, stop: i };
    };
    const ra = room(i0, -1), rb = room(i1, +1);
    const cap = Math.min(r, ...run.map((i) => l[i][2] ?? r));
    const t = Math.tan(T / 2), rr = Math.min(cap, ra.d / t, rb.d / t);
    if (rr < 0.05) continue;
    const d = rr * t, A = [P[0] - ua[0] * d, P[1] - ua[1] * d], B = [P[0] + ub[0] * d, P[1] + ub[1] * d];
    const C = [A[0] - ua[1] * rr, A[1] + ua[0] * rr]; // centre: to the left of the incoming edge
    const a0 = Math.atan2(A[1] - C[1], A[0] - C[0]);
    // fine enough to sit within 0.01 mm of the circle, and no step turning more than 8° (so the
    // next pass sees a curve, not corners)
    const steps = Math.max(2, Math.ceil(T / FINE), Math.ceil(T / (2 * Math.acos(Math.max(-1, 1 - 0.01 / rr)))));
    const arc = Array.from({ length: steps + 1 }, (_, k) => [C[0] + rr * Math.cos(a0 + (T * k) / steps), C[1] + rr * Math.sin(a0 + (T * k) / steps)]);
    // drop the run and the straight vertices the fillet now covers
    const covered = (q, from, u) => (q[0] - from[0]) * u[0] + (q[1] - from[1]) * u[1];
    for (let k = 0, i = i0; k < n; k++) { i = (i - 1 + n) % n; if (i === ra.stop || covered(l[i], A, ua) <= 1e-9) break; used.add(i); }
    for (let k = 0, i = i1; k < n; k++) { i = (i + 1) % n; if (i === rb.stop || covered(l[i], B, ub) >= -1e-9) break; used.add(i); }
    for (const i of run) used.add(i);
    fillets.set(i0, arc);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (fillets.has(i)) out.push(...fillets.get(i));
    if (!used.has(i)) out.push(l[i]);
  }
  const clean = out.filter((p, i) => { const q = out[(i + out.length - 1) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  return flip ? clean.reverse() : clean;
}
const softShape = (s, isHole, r) => (s.kind !== 'poly' ? s : { kind: 'poly', pts: r > 0 ? soften(s.pts, isHole, r) : s.pts.map((p) => [p[0], p[1]]) });
// The check that nothing sharp is left: a disc of SAFE_RADIUS (mm) inside the material must
// reach every corner to within SAFE_GAP. A sharp 90° corner leaves it 0.12 mm short; a corner
// rounded to 0.25 mm or more passes; so do corners blunter than about 130° (not sharp to touch).
export const SAFE_RADIUS = 0.3, SAFE_GAP = 0.03;
// The corners of a closed polygon that the disc cannot reach, as [{ at: [x, y], gap }].
export function sharpCorners(pts, isHole, R = SAFE_RADIUS, eps = SAFE_GAP) {
  let a2 = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
  const l = (isHole ? a2 > 0 : a2 < 0) ? pts.slice().reverse() : pts, n = l.length; // material on the left
  const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const unit = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const found = [];
  for (let i = 0; i < n; i++) {
    const v = l[i], u = unit(l[(i - 1 + n) % n], v), w = unit(v, l[(i + 1) % n]);
    if (u[0] * w[1] - u[1] * w[0] < Math.sin(2 * Math.PI / 180)) continue; // not a convex corner
    let bx = -u[1] - w[1], by = u[0] + w[0]; const bl = Math.hypot(bx, by); bx /= bl; by /= bl; // into the material
    const near = [];
    for (let k = 0; k < n; k++) { const a = l[k], b = l[(k + 1) % n]; if (segDist(v, a, b) < 6 * R) near.push([a, b]); }
    const fits = (t) => { const c = [v[0] + bx * t, v[1] + by * t]; return near.every(([a, b]) => segDist(c, a, b) >= R - 1e-9); };
    if (fits(R + eps)) continue;
    let lo = R + eps, hi = 5 * R;
    if (!fits(hi)) { found.push({ at: [v[0], v[1]], gap: Infinity }); continue; } // thinner than the disc
    for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; }
    if (!found.some((c) => Math.hypot(c.at[0] - v[0], c.at[1] - v[1]) < 1)) found.push({ at: [v[0], v[1]], gap: hi - R });
  }
  return found;
}
// The two corner radii used throughout (template edges, mm; they don't scale with the sheet):
// minRadius for every small corner, largeRadius for the big ones (the walls' corners and teeth,
// the lids and their openings). Only the joint nut's bearing corners differ (nutBearingRadius).
export const cornerRadius = (template) => template.edges?.minRadius ?? 1;
export const largeRadius = (template) => template.edges?.largeRadius ?? 3;

/* --------------------------------------------------------------- pieces */

// Every piece of a module: [{ id, name, layer, material, z, outline, holes }].
// Template pieces come first, in stacking order; a module uses the ones it lists, adds its
// features as holes, and may carry its own extra pieces.
// On a smaller sheet each spring arm stays at least minWidth wide (template.springArm; width is the
// arm as drawn for the rat box): the slot beside it moves toward the plate's centre by what the arm
// would lose, keeping its own scaled width.
// The arm's outer edge and hook, which do the locking, stay where scaling puts them. The plate's
// edges on either side of the slot's mouth (the body's and the hook's inner edge) follow over `fade` = [body, hook] mm
// so nothing folds back. One arm is described
// (zone [xmin, xmax, ymin, ymax] round its slot, in rat units); the others are it turned by 90°.
export function keepArmWidth(outline, arm, k) {
  if (!arm || k === 1 || outline?.type !== 'polygon') return outline;
  const shift = (arm.minWidth - arm.width * k) / k; // in rat units: what the arm needs to stay minWidth wide
  if (!(shift > 0)) return outline;
  const [x0, x1, y0, y1] = arm.zone, [Fb, Fh] = arm.fade ?? [2, 1];
  const len = Math.hypot(...arm.inward), n = arm.inward.map((v) => v / len);
  const cw = ([x, y], q) => { for (let i = 0; i < q; i++) [x, y] = [y, -x]; return [x, y]; };
  const ccw = ([x, y], q) => { for (let i = 0; i < q; i++) [x, y] = [-y, x]; return [x, y]; };
  const points = outline.points.map(([px, py]) => {
    const p = [px / k, py / k];
    for (let q = 0; q < 4; q++) {
      const [u, v] = cw(p, q);
      const fade = (out, F) => Math.max(0, 1 - out / F); // out: how far past the zone, toward the body or the hook
      const w = v > y1 || u > x1 ? 0 : (u >= x0 ? 1 : fade(x0 - u, Fb)) * (v >= y0 ? 1 : fade(y0 - v, Fh));
      if (w > 0) { const d = ccw(n, q); return [(p[0] + d[0] * shift * w) * k, (p[1] + d[1] * shift * w) * k]; }
    }
    return [px, py];
  });
  return { ...outline, points };
}
// How a piece is drawn in 3D: by its layer's acrylic, unless it is cut from a sheet of its own
// (the poke's opal lens), or printed (the camera mount).
export const OWN_LOOKS = ['opal', 'printed'];
// How a piece looks: by the sheet it is cut from where that is known (a black slug in the inner
// layer is black), else by its layer.
const LOOK_OF_SHEET = { white: 'inner', black: 'middle', clear: 'outer' };
export const lookOf = (p) => (OWN_LOOKS.includes(p.material) ? p.material : LOOK_OF_SHEET[p.material] ?? p.layer);

// A score (a line the laser marks on a piece without cutting through: "scores" in a module's
// piece, each a feature whose outline is the line) as a band w wide along it: [outside, inside].
export const SCORE_WIDTH = 0.4;
export function scoreBand(P, w = SCORE_WIDTH) {
  const area = P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const L = area < 0 ? [...P].reverse() : P, n = L.length;
  const off = (d) => L.map((p, i) => {
    const a = L[(i - 1 + n) % n], b = L[(i + 1) % n];
    const t1 = [p[0] - a[0], p[1] - a[1]], t2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(...t1) || 1, l2 = Math.hypot(...t2) || 1;
    const n1 = [t1[1] / l1, -t1[0] / l1], n2 = [t2[1] / l2, -t2[0] / l2]; // outward, anticlockwise loop
    const m = [n1[0] + n2[0], n1[1] + n2[1]], ml = Math.hypot(...m) || 1, cos = (m[0] * n1[0] + m[1] * n1[1]) / ml;
    const k = d / Math.max(cos, 0.3);
    return [p[0] + (m[0] / ml) * k, p[1] + (m[1] / ml) * k];
  });
  return [off(w / 2), off(-w / 2)];
}
// Where a module's piece goes in the module's frame, its drawing extruded one thickness along its
// own z: flat in the stack, or, with "stand", upright (the lever's pieces). An upright piece is
// drawn as [z, x], out of the box and along the module's x, and fills y from stand to stand + T.
export const partPose = (p) => (p.stand == null
  ? { translation: [0, 0, p.z] }
  : { translation: [0, p.stand, 0], rotation: [-0.5, -0.5, -0.5, 0.5] });
export function moduleParts(template, mod, ctx) {
  template = sizedTemplate(template, ctx);
  mod = scaleModule(mod, ctx.scale ?? 1);
  const T = ctx.thickness;
  const shape = (f) => featureShape(f, ctx);
  const parts = [];
  template.pieces.forEach((tp, k) => {
    const own = mod.pieces[tp.id];
    if (!own) return;
    const R = cornerRadius(template);
    let drawn = own.outline || tp.outline;
    if (tp.id === 'spring') drawn = keepArmWidth(drawn, template.springArm, template.scaledBy ?? 1);
    const outline = softShape(shape(drawn), false, R);
    const holes = [...(own.holes || tp.holes), ...(own.features || [])].map((f) => softShape(shape(f), true, R));
    const scores = (own.scores || []).map((f) => toPolygon(shape(f), 0.02));
    parts.push({ id: tp.id, name: tp.name, layer: tp.layer, material: own.material ?? tp.material, z: T * k, outline, holes, scores });
  });
  for (const x of mod.extraPieces || []) {
    const R = cornerRadius(template);
    // a slug ("slug": true) is what a hole cut in place leaves: its outline is that hole as cut, rounded where the hole is
    parts.push({ id: x.id, name: x.name, layer: x.layer, material: x.material, z: x.stand == null ? T * x.stack : 0, ...(x.stand != null && { stand: x.stand }), ...(x.moves && { moves: true }), outline: softShape(shape(x.outline), !!x.slug, R), holes: (x.holes || []).map((f) => softShape(shape(f), true, R)), scores: (x.scores || []).map((f) => toPolygon(shape(f), 0.02)), placementAssumed: !!x.placementAssumed });
  }
  return parts;
}

/* ---------------------------------------------------------------- sheet */

// The sheet a box is cut from decides its screw, its animal and its scale:
// { thickness, width, height, screw, animal, scale }.
export function sheetContext(sheet, fasteners) {
  const size = fasteners.bySheetThickness[String(sheet.thickness)];
  if (!size) throw new Error(`no screw size is set for ${sheet.thickness} mm sheet (fasteners.json has: ${Object.keys(fasteners.bySheetThickness).join(', ')} mm)`);
  const s = fasteners.sheets?.[String(sheet.thickness)] || {};
  return { ...sheet, screw: { size, ...fasteners.screws[size] }, animal: s.animal ?? null, scale: s.scale ?? 1, key: s.key ?? null };
}

/* ---------------------------------------------------------------- scale */

// The template and the module files are drawn for the 5 mm sheet (rat). On another sheet
// every size and position is multiplied by ctx.scale, except the screw interfaces (screw
// holes and nut slots, sized by the sheet's screw) and the edge radii (template.edges).
// Sizes given in sheet thicknesses (wall margin, joint depth) follow the sheet already.
const scalePts = (pts, k) => pts.map(([x, y, ...rest]) => [x * k, y * k, ...rest]);
export function scaleFeature(f, k) {
  if (k === 1 || !f) return f;
  const g = { ...f };
  if (f.at) g.at = [f.at[0] * k, f.at[1] * k];
  // sized by the screw or the key, or for people (finger holes: "scale": false), not by the scale
  if (f.type === 'screw' || f.type === 'key' || f.scale === false) return g;
  for (const key of ['d', 'w', 'h', 'length', 'width']) if (typeof f[key] === 'number') g[key] = f[key] * k;
  if (Array.isArray(f.points)) g.points = scalePts(f.points, k);
  return g;
}
const scalePiece = (p, k) => ({
  ...p,
  ...(p.outline && { outline: scaleFeature(p.outline, k) }),
  ...(p.holes && { holes: p.holes.map((f) => scaleFeature(f, k)) }),
  ...(p.features && { features: p.features.map((f) => scaleFeature(f, k)) }),
  ...(p.scores && { scores: p.scores.map((f) => scaleFeature(f, k)) }),
  ...(p.stand != null && { stand: p.stand * k }),
});
const scaleMechanism = (m, k) => ({
  ...m,
  pivot: m.pivot?.map((v) => v * k),
  ...(m.beam && { beam: { ...m.beam, at: m.beam.at.map((v) => v * k), from: m.beam.from * k, to: m.beam.to * k, lever: m.beam.lever * k } }),
});
// A module file at the sheet's scale.
export function scaleModule(mod, k) {
  if (k === 1 || !mod?.pieces) return mod;
  return {
    ...mod,
    pieces: Object.fromEntries(Object.entries(mod.pieces).map(([id, p]) => [id, p && typeof p === 'object' ? scalePiece(p, k) : p])),
    ...(mod.extraPieces && { extraPieces: mod.extraPieces.map((x) => scalePiece(x, k)) }),
    ...(mod.mechanism && { mechanism: scaleMechanism(mod.mechanism, k) }),
  };
}
// Peek hole diameter: a screw hole size (peek.fit, not scaled) or a size of its own.
export const peekDiameter = (template, ctx) => (template.wall.peek?.fit ? ctx.screw.holes[template.wall.peek.fit] : template.wall.peek?.diameter);
// Every size in a data object times k, except counts and printing fits (UNSCALED keys).
const UNSCALED = new Set(['play', 'knuckles', 'nutPlay']);
const scaleDeep = (v, k, key) => (typeof v === 'number' ? (UNSCALED.has(key) ? v : v * k)
  : Array.isArray(v) ? v.map((x) => scaleDeep(x, k, key))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([q, x]) => [q, scaleDeep(x, k, q)])) : v);
// The template at the sheet's scale (cached).
const sizedCache = new WeakMap();
export function sizedTemplate(template, ctx) {
  const k = ctx?.scale ?? 1;
  if (k === 1 || template.scaledBy) return template;
  if (!sizedCache.has(template)) sizedCache.set(template, new Map());
  const memo = sizedCache.get(template);
  if (!memo.has(k)) {
    const W = template.wall;
    const corners = (o) => Object.fromEntries(Object.entries(o).map(([key, v]) => [key, Array.isArray(v) ? scalePts(v, k) : v]));
    memo.set(k, {
      ...template,
      scaledBy: k,
      screws: { ...template.screws, pattern: template.screws.pattern * k },
      slot: { ...template.slot, pitch: template.slot.pitch * k },
      pieces: template.pieces.map((p) => scalePiece(p, k)),
      wall: {
        ...W,
        lid: Object.fromEntries(Object.entries(W.lid).map(([key, v]) => [key, key === 'hinged' ? scaleDeep(v, k) : key === 'screws' || !v || typeof v !== 'object' ? v : corners(v)])),
        slotHoles: Object.fromEntries(Object.entries(W.slotHoles).map(([L, v]) => [L, scalePts(v, k)])),
        ...(W.vents && { vents: scaleDeep(W.vents, k) }),
        ...(W.peek && { peek: { ...W.peek, ...(W.peek.diameter != null && { diameter: W.peek.diameter * k }), at: scalePts(W.peek.at, k) } }),
      },
    });
  }
  return memo.get(k);
}

/* ---------------------------------------------------------------- walls */

export const LAYERS = ['inner', 'middle', 'outer'];
const arc = (c, r, a0, a1, maxErr = 0.01) => {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (2 * Math.acos(Math.max(-1, 1 - maxErr / r)))));
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; });
};
const turn = (pts, k) => pts.map(([x, y, ...rest]) => [...(k % 4 === 0 ? [x, y] : k % 4 === 1 ? [-y, x] : k % 4 === 2 ? [-x, -y] : [y, -x]), ...rest]);
const dedupe = (pts) => pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });

// Outline of one wall layer: a w × h rectangle (half sizes a, b) whose edges alternate between
// tabs (teeth) and recesses one sheet thickness deep, 2n of them on each edge (n = teeth.n), so
// that two walls meeting at an edge interlock tooth into recess, one joint screw in each. The
// first tooth starts at the corner going anticlockwise seen from outside and the edge ends in a
// recess, so the four edges turn like a pinwheel and the walls at a corner interlock too. The
// teeth's ends are the same in every layer: they divide the middle layer's edge (this layer's
// half size plus teeth.toMiddle) into 2n equal parts. Optional cross slots (screw + hex nut) are
// cut into the teeth, at slot.along: fractions of the middle layer's half size (jointAlong).
function pinwheel(a, b, T, r, slot, teeth = { n: 1, toMiddle: 0 }) {
  const edge = (A, B) => { // the bottom edge for half sizes A (along) and B (across), anticlockwise
    const n = teeth.n, M = A + teeth.toMiddle, ends = Array.from({ length: 2 * n - 1 }, (_, k) => -M + ((k + 1) * M) / n);
    const xs = slot ? slot.along.map((f) => -f * M).sort((p, q) => p - q) : [];
    const pts = arc([-A + T + r, -B + r], r, Math.PI, 1.5 * Math.PI);
    for (let k = 0; k < 2 * n; k++) {
      const x0 = k ? ends[k - 1] : -Infinity, x1 = k < 2 * n - 1 ? ends[k] : Infinity;
      if (k % 2 === 0) { // a tooth, with its cross slots
        for (const x of xs.filter((v) => v > x0 && v < x1)) {
          const w = slot.width / 2, nw = slot.nutWidth / 2, e1 = slot.nutFromEdge, e2 = e1 + slot.nutThickness, d = slot.depth;
          // the nut bears on the face at e1: its two inner corners carry a smaller radius (a third
          // coordinate, read by soften), so the face stays as wide as it can
          const rb = slot.bearingRadius ?? 0;
          pts.push([x - w, -B], [x - w, -B + e1, rb], [x - nw, -B + e1], [x - nw, -B + e2], [x - w, -B + e2], [x - w, -B + d],
            [x + w, -B + d], [x + w, -B + e2], [x + nw, -B + e2], [x + nw, -B + e1], [x + w, -B + e1, rb], [x + w, -B]);
        }
        pts.push(...arc([x1 - r, -B + r], r, 1.5 * Math.PI, 2 * Math.PI), [x1, -B + T]);
      } else if (k < 2 * n - 1) pts.push([x1, -B + T], ...arc([x1 + r, -B + r], r, Math.PI, 1.5 * Math.PI)); // a recess, then the next tooth
    }
    return pts;
  };
  return dedupe([...edge(a, b), ...turn(edge(b, a), 1), ...turn(edge(a, b), 2), ...turn(edge(b, a), 3)]);
}

// The nut pockets of the four joint slots (as pinwheel cuts them in a layer of half sizes a, b),
// as rectangles: cut through the wall's outer layer too, they let the nuts drop in from outside
// once the walls stand together (wall.joint.slitLayer).
function nutSlits(a, b, slot, along) {
  const pocket = (A, B, f) => rectPts(slot.nutWidth / 2, slot.nutThickness / 2, -f * A, -B + slot.nutFromEdge + slot.nutThickness / 2);
  return along.flatMap((f) => [pocket(a, b, f), turn(pocket(b, a, f), 1), turn(pocket(a, b, f), 2), turn(pocket(b, a, f), 3)]);
}

// Where the joint screws go along a wall's edge (template wall.joint.perEdge, both walls'
// together, 2 if unset as in v2): one in the middle of each of the edge's 2n teeth and recesses
// (pinwheel), so they are spread evenly along the whole edge. Each wall has half of them: its
// screw holes in its recesses, at these fractions of the middle layer's half size from the middle
// of the edge (signed, along the edge anticlockwise), and its cross slots in its teeth, at the
// same fractions negated (where the wall alongside has its holes).
export function jointAlong(template) {
  const n = jointTeeth(template);
  return Array.from({ length: n }, (_, j) => -1 + (2 * j + 1.5) / n);
}
// The template for a test coupon's walls: one slot long, their edges take fewer joint screws, and
// so fewer teeth, than the box's (wall.joint.perEdgeCoupon).
export const couponTemplate = (template) => ({ ...template, wall: { ...template.wall, joint: { ...template.wall.joint, perEdge: template.wall.joint.perEdgeCoupon ?? template.wall.joint.perEdge } } });
// Teeth on each wall edge: one per screw of the wall's own.
export const jointTeeth = (template) => Math.max(1, Math.round((template.wall.joint.perEdge ?? 2) / 2));

// The joint screw holes (wall.joint.headLayer) as [x, y, outward direction of their edge], for a
// wall whose inside is cx × cy (half sizes) and whose middle layer reaches T further.
function jointHoles(template, T, cx, cy) {
  const am = cx + 2 * T, bm = cy + 2 * T, o = template.wall.joint.headOffset * T;
  return jointAlong(template).flatMap((f) => [[f * am, -(cy + o), [0, -1]], [cx + o, f * bm, [1, 0]], [-f * am, cy + o, [0, 1]], [-(cx + o), -f * bm, [-1, 0]]]);
}

// A rectangle of half sizes (a, b) with the same corner drawn at all four corners; the corner
// polyline is given for the top-right corner, relative to it, running anticlockwise.
function cornered(a, b, corner) {
  const pts = [];
  [[a, b], [-a, b], [-a, -b], [a, -b]].forEach(([cx, cy], k) => { for (const [x, y] of turn(corner, k)) pts.push([cx + x, cy + y]); });
  return dedupe(pts);
}

/* ----------------------------------------------------------- hinged lid */

// A lid's edges seen from outside, in quarter turns from the bottom one. The hinge goes on one
// of them (box.hinges, per wall) and the latch on the opposite one.
export const LID_EDGES = ['bottom', 'right', 'top', 'left'];
// The hinge edge a wall gets if the box file names none: the top edge of the top and bottom walls
// (the lid opens away from you), the left of the others (a door); the other way round if that edge
// is one slot long (no room for the hardware there).
export function defaultHinge(wall, cols = BOX_SIZE.default, rows = BOX_SIZE.default) {
  const pick = wall === 'top' || wall === 'bottom' ? 'top' : 'left';
  const along = (e) => (e === 'top' || e === 'bottom' ? cols : rows) - 2;
  return along(pick) >= 2 ? pick : pick === 'top' ? 'left' : 'top';
}
const rectPts = (a, b, cx = 0, cy = 0) => [[cx - a, cy - b], [cx + a, cy - b], [cx + a, cy + b], [cx - a, cy + b]];

// The hinged lid of a wall whose lid spans half sizes (lx, ly), drawn with its hinge on the
// bottom edge and the latch on the top one, then turned to the hinge edge. Returns per layer the
// lid's outline and holes and the wall's lid hole and holes, and the hardware placed for the 3D
// model and the printed parts (see lidHardware). Canonical frame: x along the hinge edge, y from
// the hinge (-B) to the latch (+B); z from the outer face, outward. The slot pattern turns into
// itself by quarter turns, so hardware drawn here fits every edge.
export function hingedLid(template, ctx, lx, ly, edge = 'bottom') {
  const H = template.wall.lid.hinged, P = template.slot.pitch, S = ctx.screw;
  const k = LID_EDGES.indexOf(edge);
  if (k < 0) throw new Error(`unknown lid edge: ${edge}`);
  const [A, B] = k % 2 ? [ly, lx] : [lx, ly];
  const g = H.gap, L = H.ledge, hg = H.hinge, la = H.latch;
  const poly = (pts) => ({ kind: 'poly', pts: turn(pts, k) });
  const circle = (d, [x, y]) => ({ kind: 'circle', c: turn([[x, y]], k)[0], r: d / 2 });
  // The lid is symmetric: every edge has the same screw spots, at the two junctions between four
  // slots next to the corners (x = -A + P and A - P along the edge, one spot in the middle of an
  // edge two slots long; an edge one slot long has no junction, so no spot: such a lid hinges on a
  // long edge, and on a 3 mm sheet, where screws are tapped, in the slot's middle), each with two screw holes sa either side and sd in from the middle of the gap
  // (the hinges' pivot line). The hinge edge's spots take the hinges and the opposite edge's the
  // two latches, whose housings use the same two holes; the side edges' stay free, so the hinge
  // can go on any edge. Edges are numbered from the bottom anticlockwise; on edge s, local x runs
  // along it anticlockwise and local y is -across at the gap's middle (turn by s to this frame).
  const [sd, sa] = hg.screws;
  const spotsAlong = (half) => { const m = Math.round((2 * half) / P); return m > 1 ? [...new Set([-half + P, half - P])] : S.lidNuts === false ? [0] : []; };
  const sides = [0, 1, 2, 3].map((s) => ({ s, along: s % 2 ? B : A, across: s % 2 ? A : B }));
  const local = (p, s) => turn([p], (4 - s) % 4)[0], canon = (p, s) => turn([p], s)[0];
  const spots = sides.flatMap(({ s, along, across }) => spotsAlong(along).map((x) => ({ side: s, x, screws: [[x - sa, -across + sd], [x + sa, -across + sd]].map((p) => canon(p, s)) })));
  const lidHoleList = spots.flatMap((sp) => sp.screws);
  const hinges = spots.filter((sp) => sp.side === 0).map(({ x, screws }) => ({ x, lidScrews: screws, wallScrews: [[x - sa, -B - sd], [x + sa, -B - sd]] }));
  const yE = B - g / 2, yF = B + g / 2;
  // the keeper: a foot either side of the bolt, wide enough for a screw's head sunk in it
  const cw = la.bolt[0] + 2 * H.play, recess = S.holes.snug * 0.92 + 0.4;
  const foot = Math.max((la.keeper[0] - cw) / 2, 2 * recess + 1.6), keeperWidth = cw + 2 * foot;
  const screwY = Math.max(la.keeperScrew, 0.25 + recess + 0.8), keeperLength = Math.max(la.keeper[1], screwY + recess + 0.8);
  const latches = spots.filter((sp) => sp.side === 2).map(({ screws }) => {
    const x = (screws[0][0] + screws[1][0]) / 2;
    return { x, edge: yE, wallEdge: yF, housingScrews: screws, keeperScrews: [-1, 1].map((s) => [x + s * (cw / 2 + foot / 2), yF + screwY]), keeperWidth, keeperLength };
  });
  // Every hardware screw passes the outer layer (a clearance hole) into a nylon hex nut in the
  // middle layer, in a channel from the lid opening's edge (H.nutLayer): the nut slides in from
  // the opening, its flats against the channel's sides so it cannot turn, to the channel's end
  // under the screw. The lid has a channel at every hole, on every edge; the wall has them at the
  // hinges' and the keepers' screws, out of its opening. Channels are the nut's width across flats
  // plus nutPlay a side, and end in the nut's shape: the two far faces of a hexagon that wide across
  // flats, centred on the screw (its far corner 2/√3 of the half width past the screw), so the
  // channel stops short of the cavities beside it everywhere but on its axis.
  // Not on a sheet whose screw has lidNuts: false (fasteners.json): there the screws are tapped into
  // the outer layer.
  const nutted = S.lidNuts !== false, nut = S.nutSize, np = H.nutPlay ?? 0.15;
  const chHalf = nut.acrossFlats / 2 + np, chPast = (2 * chHalf) / Math.sqrt(3), shoulder = chHalf / Math.sqrt(3);
  // a channel for the screw at canonical point c on edge s, from the edge line at local y = edgeY
  const channel = (c, s, edgeY) => {
    const [x, y] = local(c, s), d = Math.sign(y - edgeY), to = y + d * chPast, sh = y + d * shoulder;
    return { side: s, x, hw: chHalf, to, shoulder: sh, rect: [[x - chHalf, edgeY], [x + chHalf, edgeY], [x + chHalf, sh], [x, to], [x - chHalf, sh]].map((p) => canon(p, s)) };
  };
  const keeperList = latches.flatMap((l) => l.keeperScrews), wallSide = [...hinges.flatMap((h) => h.wallScrews), ...keeperList];
  const lidUsed = [...hinges.flatMap((h) => h.lidScrews), ...latches.flatMap((l) => l.housingScrews)];
  const wallChannels = nutted ? wallSide.map((c) => { const s = c[1] < 0 ? 0 : 2; return channel(c, s, -sides[s].across - g / 2); }) : []; // hinges on edge 0, keepers on 2
  const lidChannels = nutted ? spots.flatMap((sp) => sp.screws.map((c) => channel(c, sp.side, -sides[sp.side].across + g / 2))) : [];
  const nuts = nutted ? [...wallSide.map((c) => ({ c, attach: 'wall' })), ...lidUsed.map((c) => ({ c, attach: 'lid' }))] : [];
  const screwHole = nutted ? S.holes.clearance : S.holes.tap;
  const bySide = (list) => [0, 1, 2, 3].map((s) => list.filter((n) => n.side === s));
  const layers = {};
  for (const Ly of LAYERS) {
    const e = Ly === 'inner' ? L : 0;
    const lidHoles = [], frameHoles = [];
    if (Ly === 'outer') {
      lidHoles.push(...lidHoleList.map((p) => circle(screwHole, p)));
      frameHoles.push(...wallSide.map((p) => circle(screwHole, p)));
    }
    const nutsHere = Ly === (H.nutLayer ?? 'middle');
    layers[Ly] = {
      lidOutline: poly(notchedRect(A - g / 2 - e, B - g / 2 - e, bySide(nutsHere ? lidChannels : []), largeRadius(template))),
      hole: poly(notchedRect(A + g / 2 - e, B + g / 2 - e, bySide(nutsHere ? wallChannels : []), largeRadius(template))),
      lidHoles, frameHoles,
    };
  }
  return { layers, hardware: { edge, turns: k, A, B, hinges, latches, nuts, lidHoles: lidHoleList, channels: [...wallChannels, ...lidChannels] } };
}

// A rectangle of half sizes (a, b), anticlockwise as rectPts, its corners rounded to r, with
// notches into its edges: notches[s] for edge s (from the bottom, anticlockwise), each { x, hw,
// to, shoulder? } in that edge's own frame (x along it anticlockwise, y = -across at the edge; see
// hingedLid): hw either side of x, from the edge to y = to (out of the rectangle for a hole's
// channel, into it for an outline's); with a shoulder, the notch ends in a point at to, its sides
// running straight to the shoulder (a hexagonal end).
function notchedRect(a, b, notches, r = 0) {
  const edge = (along, across, list) => [
    ...(r > 0 ? arc([-along + r, -across + r], r, Math.PI, 1.5 * Math.PI) : [[-along, -across]]),
    ...[...list].sort((p, q) => p.x - q.x).flatMap((n) => [[n.x - n.hw, -across], [n.x - n.hw, n.shoulder ?? n.to], ...(n.shoulder != null ? [[n.x, n.to]] : []), [n.x + n.hw, n.shoulder ?? n.to], [n.x + n.hw, -across]]),
  ];
  return [0, 1, 2, 3].flatMap((s) => turn(edge(s % 2 ? b : a, s % 2 ? a : b, notches[s] || []), s));
}

// A channel as a rectangle (for checks): from its edge to its end.
const channelRect = (n) => n.rect;

// Quarter turns about z as a quaternion, times a quaternion q (both [x, y, z, w]).
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
// An extrusion's axis: its loops are drawn in (u, v) and pushed along the third axis.
// z: (u, v) = (x, y); x: (u, v) = (y, z); y: (u, v) = (z, x).
const AXIS_Q = { z: [0, 0, 0, 1], x: [0.5, 0.5, 0.5, 0.5], y: [-0.5, -0.5, -0.5, 0.5] };

// The lid's hardware as extruded solids, placed on the wall: [{ name, part, attach: 'wall' | 'lid',
// material: 'printed' | 'metal' | 'spring', key, loops, depth, translation, rotation, footprint }],
// with translation in the wall's frame, z from the wall's outer face. part names the printed part
// a solid belongs to (for the print files), or the bought part; footprint is its outline on the
// wall in the lid's canonical frame (hinge at the bottom, see hingedLid).
// A short hash of a piece's loops, to 0.01 mm: pieces drawn where they sit share a mesh only if
// they are the same shape in the same place.
function fingerprint(loops) {
  let h = 2166136261;
  for (const l of loops) for (const p of l) for (const c of p) { h ^= Math.round(c * 100); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function lidHardware(template, ctx, hardware) {
  const H = template.wall.lid.hinged, hg = H.hinge, la = H.latch, pl = H.play, S = ctx.screw;
  const { turns: k, B, hinges, latches } = hardware;
  const out = [];
  const circ = (c, r, n = 40) => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos((TAU * i) / n), c[1] + r * Math.sin((TAU * i) / n)]);
  const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  const round = (pts, r) => soften(pts, false, r);
  const qk = [0, 0, Math.sin((k * Math.PI) / 4), Math.cos((k * Math.PI) / 4)];
  // a solid: loops in its axis' (u, v), pushed along the axis from `from` for depth
  const edge = cornerRadius(template); // every printed edge is rounded at least this much
  const add = (name, part, attach, material, axis, loops, from, depth, key) => {
    if (material === 'printed') loops = loops.map((l, i) => soften(l, i > 0, edge));
    const at = axis === 'z' ? [0, 0, from] : axis === 'x' ? [from, 0, 0] : [0, from, 0];
    const us = loops[0].map((p) => p[0]), vs = loops[0].map((p) => p[1]);
    const footprint = axis === 'z' ? loops[0] : axis === 'x' ? rect(from, Math.min(...us), from + depth, Math.max(...us)) : rect(Math.min(...vs), from, Math.max(...vs), from + depth);
    out.push({ name, part, attach, material, key: `${key}|${depth}|${fingerprint(loops)}`, loops, depth, translation: turn([at], k)[0], rotation: qmul(qk, AXIS_Q[axis]), footprint });
  };
  // the hinges: three knuckles over the gap, the wall's leaf has the two at the ends
  const rk = hg.knuckleDiameter / 2, nk = hg.knuckles, seg = hg.knuckleLength / nk, half = hg.length / 2, kz = hg.knuckleLength / 2;
  const clearHole = (c) => circ(c, S.holes.clearance / 2 + pl / 2, 24);
  const headR = S.holes.snug * 0.92, headH = S.holes.snug, nutH = S.holes.snug * 1.33, washer = 0.6;
  for (const h of hinges) {
    for (const [attach, sign] of [['wall', -1], ['lid', 1]]) {
      const part = `hinge ${attach} leaf`, name = `${part} (printed)`;
      const own = (i) => (i % 2 === 0) === (attach === 'wall');
      // the leaf reaches the pivot under its own knuckles, and keeps clear of the rest
      const cut = rk + pl, pts = [[h.x - half, cut]];
      for (let i = 0; i < nk; i++) if (own(i)) { const a = h.x - kz + i * seg, b = a + seg; pts.push([a, cut], [a, 0], [b, 0], [b, cut]); }
      pts.push([h.x + half, cut], [h.x + half, hg.leaf], [h.x - half, hg.leaf]);
      const leaf = round(pts.map(([x, y]) => [x, -B + sign * y]), edge);
      add(name, part, attach, 'printed', 'z', [leaf, ...(attach === 'lid' ? h.lidScrews : h.wallScrews).map(clearHole)], 0, hg.thickness, `${part}`);
      for (let i = 0; i < nk; i++) if (own(i)) add(name, part, attach, 'printed', 'x', [circ([-B, rk], rk), circ([-B, rk], S.holes.clearance / 2 + pl / 2, 24)], h.x - kz + i * seg, seg, 'knuckle');
    }
    // the pin: a steel screw along the pivot, head at one end, washer and nut at the other
    add('hinge pin screw', 'pin screw', 'wall', 'metal', 'x', [circ([-B, rk], S.holes.snug / 2 * 0.95, 24)], h.x - kz, hg.knuckleLength + washer + nutH + 1, 'pin');
    add('hinge pin screw head', 'pin screw', 'wall', 'metal', 'x', [circ([-B, rk], headR, 24)], h.x - kz - headH, headH, 'pin head');
    add('hinge spring washer', 'washer', 'wall', 'metal', 'x', [circ([-B, rk], headR * 1.05, 24), circ([-B, rk], S.holes.snug / 2 + 0.1, 24)], h.x + kz, washer, 'washer');
    add('hinge nut', 'nut', 'wall', 'metal', 'x', [circ([-B, rk], headR * 1.1, 6)], h.x + kz + washer, nutH, 'nut');
  }
  // the nylon hex nuts in their channels, against the outer layer's underside (nylon)
  const nut = S.nutSize, T = ctx.thickness, nf = nut.acrossFlats / 2, ne = Math.min(nut.acrossCorners, (2 * nut.acrossFlats) / Math.sqrt(3)) / 2;
  // the nylon screws: pan heads on the printed part, through it and the outer layer into the nut
  // (or tapped into the outer layer, without nuts)
  const shaftR = (S.holes.clearance / 2) * 0.85;
  const screw = (c, attach, top) => {
    const length = lidScrewLength(template, ctx, top), name = `${attach} hardware screw (nylon)`;
    add(name, 'screw', attach, 'nylon', 'z', [circ(c, shaftR, 24)], top - length, length, `hardware screw ${length}`);
    add(name, 'screw', attach, 'nylon', 'z', [circ(c, headR, 24)], top, headH, 'hardware screw head');
  };
  for (const h of hinges) { for (const c of h.lidScrews) screw(c, 'lid', hg.thickness); for (const c of h.wallScrews) screw(c, 'wall', hg.thickness); }
  for (const n of hardware.nuts || []) add(`${n.attach === 'lid' ? 'lid' : 'wall'} hardware nut (nylon)`, 'nut', n.attach, 'nylon', 'z', [hexNut(n.c[0], n.c[1], nf, ne), circ(n.c, S.holes.tap / 2, 24)], -T - nut.thickness, nut.thickness, 'hardware nut');
  // the latches: each bolt slides along y at x = xb
  for (const latch of latches) {
  const [bw, bh, bl] = la.bolt, [pa, pw] = la.peg, kl = latch.keeperLength, kw = latch.keeperWidth, [f0, f1, fd] = la.flange;
  const xb = latch.x, yE = latch.edge, yF = latch.wallEdge;
  const cw = bw + 2 * pl, ch = bh + 2 * pl, top = la.base + ch + la.roof, hw = cw / 2 + la.wall;
  const tip = yF + la.engage, back = tip - bl, travel = yF - yE + la.engage + 0.5;
  const front = yE - 0.25, rear = back - la.spring - la.wall;
  const cr = edge;
  // the housing: a floor with a front flange (screwed), two sides, a roof with the peg's slot, a
  // back. The flange reaches past the screws (the lid's holes, shared with the hinges) by a wall.
  const clrR = S.holes.clearance / 2 + pl / 2, sxs = latch.housingScrews.map((c) => c[0] - xb);
  const fdeep = Math.max(fd, yE - Math.min(...latch.housingScrews.map((c) => c[1])) + clrR + la.wall);
  const fl = Math.min(f0, Math.min(...sxs) - clrR - la.wall), fr = Math.max(f1, Math.max(...sxs) + clrR + la.wall);
  const floor = round([[xb + fl, front], [xb + fl, yE - fdeep], [xb - hw, yE - fdeep], [xb - hw, rear], [xb + hw, rear], [xb + hw, yE - fdeep], [xb + fr, yE - fdeep], [xb + fr, front]], cr);
  add('latch housing (printed)', 'latch housing', 'lid', 'printed', 'z', [floor, ...latch.housingScrews.map(clearHole)], 0, la.base, 'housing floor');
  for (const s of [-1, 1]) add('latch housing (printed)', 'latch housing', 'lid', 'printed', 'z', [s < 0 ? rect(xb - hw, rear, xb - cw / 2, front) : rect(xb + cw / 2, rear, xb + hw, front)], la.base, ch, `housing side ${s}`);
  const slot = rect(xb - pw / 2 - pl, back - travel - pl, xb + pw / 2 + pl, back + pa + pl);
  add('latch housing (printed)', 'latch housing', 'lid', 'printed', 'z', [rect(xb - hw, rear, xb + hw, front), slot], la.base + ch, la.roof, 'housing roof');
  add('latch housing (printed)', 'latch housing', 'lid', 'printed', 'z', [rect(xb - cw / 2, rear, xb + cw / 2, rear + la.wall)], la.base, ch, 'housing back');
  // the bolt, out: its side (y, z) pushed across x, and the peg
  const [cha, chv] = la.chamfer;
  add('latch bolt (printed)', 'latch bolt', 'lid', 'printed', 'x', [[[back, la.base], [tip - cha, la.base], [tip, la.base + chv], [tip, la.base + bh], [back, la.base + bh]]], xb - bw / 2, bw, 'bolt');
  add('latch bolt (printed)', 'latch bolt', 'lid', 'printed', 'z', [rect(xb - pw / 2, back, xb + pw / 2, back + pa)], la.base + bh, top - la.base - bh + la.pegHeight, 'peg');
  add('latch spring', 'spring', 'lid', 'spring', 'y', [circ([la.base + bh / 2, xb], bh / 2 - 0.2, 24), circ([la.base + bh / 2, xb], bh / 2 - 0.6, 24)], rear + la.wall, back - rear - la.wall, 'spring');
  // the keeper: two feet (screwed, heads sunk) and a roof over the bolt's tip
  const ky0 = yF + 0.25, ky1 = yF + kl;
  for (const s of [-1, 1]) {
    const foot = s < 0 ? rect(xb - kw / 2, ky0, xb - cw / 2, ky1) : rect(xb + cw / 2, ky0, xb + kw / 2, ky1);
    const screws = latch.keeperScrews.filter(([x]) => Math.sign(x - xb) === s);
    add('latch keeper (printed)', 'latch keeper', 'wall', 'printed', 'z', [foot, ...screws.map(clearHole)], 0, la.base, `keeper foot ${s}`);
    add('latch keeper (printed)', 'latch keeper', 'wall', 'printed', 'z', [foot, ...screws.map((c) => circ(c, headR + 0.4, 24))], la.base, ch, `keeper foot top ${s}`);
  }
  add('latch keeper (printed)', 'latch keeper', 'wall', 'printed', 'z', [round(rect(xb - kw / 2, ky0, xb + kw / 2, ky1), cr), ...latch.keeperScrews.map((c) => circ(c, headR + 0.4, 24))], la.base + ch, la.roof, 'keeper roof');
  for (const c of latch.housingScrews) screw(c, 'lid', la.base);
  for (const c of latch.keeperScrews) screw(c, 'wall', la.base);
  }
  return out;
}

// What one hinged lid takes besides its acrylic: printed parts and bought ones, as [name, count],
// with screw lengths for this sheet: the leaf, housing and keeper screws pass the printed part and
// the outer layer into a nut in the middle layer, at least through the nut and short of the inner layer.
// The nylon screw for lid hardware whose screwed part is `part` thick: through it and the outer
// layer into a nut in the middle layer, short of the inner layer by 0.3 mm (or, without nuts, as
// long as fits in the outer layer, tapped). The template must be sized.
export function lidScrewLength(template, ctx, part) {
  const T = ctx.thickness, M = ctx.screw.size, nut = ctx.screw.nutSize;
  const lengths = [3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30];
  if (ctx.screw.lidNuts === false) return lengths.filter((l) => l <= part + T).pop();
  const l = (ctx.screw.lengths || lengths).find((v) => v >= part + T + nut.thickness && v <= part + 2 * T - 0.3);
  if (!l) throw new Error(`no ${M} screw length from ${(part + T + nut.thickness).toFixed(1)} to ${(part + 2 * T - 0.3).toFixed(1)} mm for the lid hardware`);
  return l;
}

export function lidBill(template, ctx, hardware) {
  template = sizedTemplate(template, ctx);
  const H = template.wall.lid.hinged, hg = H.hinge, la = H.latch, T = ctx.thickness, M = ctx.screw.size, nut = ctx.screw.nutSize;
  const lengths = [3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30];
  const nutted = ctx.screw.lidNuts !== false, into = (part) => lidScrewLength(template, ctx, part);
  const pin = lengths.find((l) => l >= hg.knuckleLength + 0.6 + ctx.screw.holes.snug * 1.33 + 1);
  const nh = hardware.hinges.length, nl = hardware.latches.length, r = (v) => Math.round(v * 10) / 10;
  const latchScrews = hardware.latches.reduce((a, l) => a + l.housingScrews.length + l.keeperScrews.length, 0);
  return {
    printed: [['hinge wall leaf', nh], ['hinge lid leaf', nh], ['latch housing', nl], ['latch bolt', nl], ['latch keeper', nl]],
    bought: [
      [`${M} × ${into(hg.thickness)} screw (hinge leaves)`, 4 * nh],
      [`${M} × ${into(la.base)} screw (latch housings and keepers)`, latchScrews],
      ...(nutted ? [[`${M} ${ctx.screw.nut} (hinge leaves, latch housings and keepers)`, 4 * nh + latchScrews]] : []),
      [`${M} × ${pin} steel screw (hinge pin)`, nh],
      [`${M} conical spring washer (hinge pin)`, nh],
      [`${M} nylon-insert nut (hinge pin)`, nh],
      [`compression spring, ${r(la.bolt[1] - 0.4)} mm across at most, about ${r(la.spring * 1.4)} mm long free (latches)`, nl],
    ],
  };
}

// A hinged lid's hardware against the wall's slot openings and peek holes in the outer layer (at
// every slot, module or not, so modules can change later): each printed part stays clear of
// them, and each screw hole leaves a bridge of acrylic. Returns problems as text, worst first.
export function checkLid(template, ctx, cols, rows, hinge) {
  template = sizedTemplate(template, ctx);
  if (!template.wall.lid.hinged) return [];
  const w = wallLayers(template, ctx, cols, rows, new Set(), { hinge });
  const hw = w.hardware, k = hw.turns, s = ctx.scale ?? 1;
  const back = (pts) => turn(pts, 4 - k); // the wall's frame to the lid's canonical one
  const peekD = template.wall.peek?.layer === 'outer' ? peekDiameter(template, ctx) : 0;
  const openings = w.slots.flatMap((sl) => [back(template.wall.slotHoles.outer.map(([x, y]) => [x + sl.x, y + sl.y])),
    ...(peekD ? template.wall.peek.at.map(([x, y]) => back(toPolygon({ kind: 'circle', c: [x + sl.x, y + sl.y], r: peekD / 2 }, 0.02))) : [])]);
  const boxes = openings.map(bounds);
  const clear = (poly) => { const bp = bounds(poly); return Math.min(Infinity, ...openings.filter((o, i) => !apart(bp, boxes[i], 10)).map((o) => (poly.some((p) => inPoly(p, o)) || o.some((p) => inPoly(p, poly)) ? -1 : gapBetween(poly, o)))); };
  const found = new Map();
  for (const p of lidHardware(template, ctx, hw)) if (p.material === 'printed') { const v = clear(p.footprint); if (v < 0.5 * s) found.set(p.part, Math.min(found.get(p.part) ?? Infinity, v)); }
  const cavities = w.slots.map((sl) => back(template.wall.slotHoles.middle.map(([x, y]) => [x + sl.x, y + sl.y])));
  for (const n of hw.channels || []) {
    const r = channelRect(n), v = Math.min(...cavities.map((o) => (r.some((p) => inPoly(p, o)) || o.some((p) => inPoly(p, r)) ? -1 : gapBetween(r, o))));
    const what = 'nut channel';
    if (v < MIN_WEB) found.set(what, Math.min(found.get(what) ?? Infinity, v));
  }
  const S = (ctx.screw.lidNuts !== false ? ctx.screw.holes.clearance : ctx.screw.holes.tap) / 2;
  const screws = { 'hinge screw': hw.hinges.flatMap((h) => [...h.lidScrews, ...h.wallScrews]), 'latch housing screw': hw.latches.flatMap((l) => l.housingScrews), 'latch keeper screw': hw.latches.flatMap((l) => l.keeperScrews), 'free lid screw hole': hw.lidHoles };
  for (const [what, list] of Object.entries(screws)) for (const c of list) { const v = clear(toPolygon({ kind: 'circle', c, r: S }, 0.02)); if (v < 1.2 * s) found.set(what, Math.min(found.get(what) ?? Infinity, v)); }
  return [...found].sort((a, b) => a[1] - b[1]).map(([what, v]) => (what === 'nut channel' ? `a nut channel for the lid hardware ${v < 0 ? 'runs into a spring plate cavity' : `leaves only ${v.toFixed(2)} mm of acrylic by a spring plate cavity`} (hinged on the ${hinge})` : `the ${what} ${v < 0 ? 'overlaps a slot opening or peek hole' : `is ${v.toFixed(2)} mm from a slot opening or peek hole`} (hinged on the ${hinge})`));
}

// Every wall layer, as { frame: { outline, holes }, lid: { outline, holes } } per layer, for a
// wall of cols × rows slots. `plain` lists "row,col" slots left solid. Holes are shapes.
// With `lid: false` the wall is one piece per layer: every slot is in the frame, with no lid
// cut-out and no lid screw holes, and each layer's `lid` is null.
// With the template's hinged lid (wall.lid.hinged), the lid is hinged on edge `hinge` (LID_EDGES)
// and the result has its `hardware`; without it, the lid is screwed at its corners (v2).
// With `vents` (and the template's wall.vents), the wall gets built-in vents (placeVents), listed
// in the result's `vents`. With `pins` (the test coupon), it gets four holes through every layer
// to pin or screw the layers together (placePins), listed in the result's `pins`.
export function wallLayers(template, ctx, cols, rows, plain = new Set(), { lid = true, hinge = 'bottom', vents = false, pins = false } = {}) {
  template = sizedTemplate(template, ctx);
  const W = template.wall, P = template.slot.pitch, T = ctx.thickness, S = ctx.screw;
  const r = Math.min(largeRadius(template), T);
  const cx = (cols * P) / 2 + W.edge.margin * T, cy = (rows * P) / 2 + W.edge.margin * T; // inside of the box
  const lx = ((cols - 2) * P) / 2, ly = ((rows - 2) * P) / 2;                          // lid corners
  const slots = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    slots.push({ key: `${row},${col}`, row, col, x: (col - (cols - 1) / 2) * P, y: ((rows - 1) / 2 - row) * P, lid: lid && row > 0 && row < rows - 1 && col > 0 && col < cols - 1 });
  }
  const poly = (pts) => ({ kind: 'poly', pts });
  const slotHole = (L, s) => poly(W.slotHoles[L].map(([x, y]) => [x + s.x, y + s.y]));
  const circle = (d, c) => ({ kind: 'circle', c, r: d / 2 });
  const out = {};
  const hinged = lid && W.lid.hinged ? hingedLid(template, ctx, lx, ly, hinge) : null;
  LAYERS.forEach((L, k) => {
    const a = cx + (k + 1) * T, b = cy + (k + 1) * T;
    const slot = L === W.joint.slotLayer ? { ...S.jointSlot, depth: W.joint.depth * T, bearingRadius: template.edges?.nutBearingRadius ?? 0, along: jointAlong(template) } : null;
    const peekD = peekDiameter(template, ctx);
    const peek = (s) => (W.peek && L === W.peek.layer ? W.peek.at.map(([x, y]) => circle(peekD, [x + s.x, y + s.y])) : []);
    const frameHoles = slots.filter((s) => !s.lid && !plain.has(s.key)).flatMap((s) => [slotHole(L, s), ...peek(s)]);
    if (hinged) frameHoles.push(hinged.layers[L].hole, ...hinged.layers[L].frameHoles);
    else if (lid) frameHoles.push(poly(cornered(lx, ly, W.lid[L].hole)));
    if (lid && !hinged && L === W.lid.screws.frame) for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) frameHoles.push(circle(S.holes.lid, [sx * lx, sy * ly]));
    if (L === W.joint.slitLayer) frameHoles.push(...nutSlits(cx + 2 * T, cy + 2 * T, S.jointSlot, jointAlong(template)).map(poly)); // over the middle layer's nut pockets
    if (L === W.joint.headLayer) {
      // the joint screws, through this layer into the cross slots of the wall alongside
      for (const [x, y] of jointHoles(template, T, cx, cy)) frameHoles.push(circle(S.holes.joint, [x, y]));
    }
    const lidHoles = slots.filter((s) => s.lid && !plain.has(s.key)).flatMap((s) => [slotHole(L, s), ...peek(s)]);
    if (hinged) lidHoles.push(...hinged.layers[L].lidHoles);
    else if (L === W.lid.screws.lid) for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) lidHoles.push(circle(S.holes.lid, [sx * lx, sy * ly]));
    const R = cornerRadius(template), soft = (outline, holes) => ({ outline: softShape(outline, false, R), holes: holes.map((h) => softShape(h, true, R)) });
    out[L] = {
      frame: soft(poly(pinwheel(a, b, T, r, slot, { n: jointTeeth(template), toMiddle: (1 - k) * T })), frameHoles),
      lid: hinged ? soft(hinged.layers[L].lidOutline, lidHoles) : lid ? soft(poly(cornered(lx, ly, W.lid[L].lid)), lidHoles) : null,
    };
  });
  const ventList = vents && W.vents ? placeVents(template, ctx, out, cols, rows, [cx, cy], hinged) : [];
  const pinList = pins ? placePins(template, ctx, out, [cx, cy]) : [];
  return { layers: out, slots, inside: [cx, cy], ...(hinged && { hardware: hinged.hardware }), vents: ventList, pins: pinList };
}

// The wall joints' screws and nuts, in the frame of the wall whose outer layer the screws pass
// (z from its inside face, outward): through each joint hole (wall.joint.headLayer), head on the
// outer face, into the cross slot of the wall alongside, and the nylon hex nut in that slot's
// pocket, bearing on the pocket's face nearest the edge (where tightening pulls it), with a flat
// resting on the middle layer of the wall the screw passes and its corners along the edge
// (fasteners' nutSize). The screw is the shortest stock length (fasteners' lengths) that passes
// the nut by a millimetre and stays in the slot. Returns { length, parts: [{ name, kind: 'screw' |
// 'nut', joint (0, 1, …: one per screw), out (the edge's outward direction, [x, y]), key, at: [x, y],
// loops (relative to at), z, depth }] }: parts with the same key have the same loops.
export function jointHardware(template, ctx, cols, rows) {
  template = sizedTemplate(template, ctx);
  const W = template.wall, P = template.slot.pitch, T = ctx.thickness, S = ctx.screw, js = S.jointSlot, nut = S.nutSize;
  const cx = (cols * P) / 2 + W.edge.margin * T, cy = (rows * P) / 2 + W.edge.margin * T, o = W.joint.headOffset * T;
  const need = T + js.nutFromEdge + nut.thickness + 1, most = T + W.joint.depth * T - 0.5;
  const length = (S.lengths || []).find((l) => l >= need && l <= most);
  if (!length) throw new Error(`no ${S.size} screw length from ${need.toFixed(1)} to ${most.toFixed(1)} mm for the wall joints`);
  const circ = (c, r, n = 24) => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos((2 * Math.PI * i) / n), c[1] + r * Math.sin((2 * Math.PI * i) / n)]);
  const headR = S.holes.snug * 0.92, headH = S.holes.snug;
  const parts = [];
  // the head holes, as wallLayers cuts them, with the outward direction of their edge
  for (const [x, y, u] of jointHoles(template, T, cx, cy)) {
    const v = [-u[1], u[0]], inside = u[0] ? cx : cy, along = x * v[0] + y * v[1];
    const at = (s, t) => [u[0] * s + v[0] * t - x, u[1] * s + v[1] * t - y]; // relative to the hole
    // the hexagon: a flat on this wall's middle layer (n0, outward from the middle of the wall),
    // its corners along the edge, cut back to the nut's real width across corners
    const n0 = inside + T, f = nut.acrossFlats / 2, e = Math.min(nut.acrossCorners ?? Infinity, (2 * nut.acrossFlats) / Math.sqrt(3)) / 2, c = n0 + f;
    const k = `${T}|${length}`, j = parts.length / 3;
    parts.push({ name: 'joint screw', kind: 'screw', joint: j, out: u, key: `screw|${k}`, at: [x, y], loops: [circ([0, 0], (Math.min(S.holes.joint, js.width) / 2) * 0.95)], z: 3 * T - length, depth: length });
    parts.push({ name: 'joint screw head', kind: 'screw', joint: j, out: u, key: `head|${k}`, at: [x, y], loops: [circ([0, 0], headR)], z: 3 * T, depth: headH });
    parts.push({ name: 'joint nut', kind: 'nut', joint: j, out: u, key: `nut|${k}|${u}`, at: [x, y], loops: [hexNut(c, along, f, e).map(([s, t]) => at(s, t)), circ([0, 0], S.holes.tap / 2)], z: 2 * T - js.nutFromEdge - nut.thickness, depth: nut.thickness });
  }
  return { length, parts };
}

// A hex nut's outline (anticlockwise) centred at (s, t), flats f from the centre across s, corners
// along t cut back to e from the centre (a real nut's rounded corners).
function hexNut(s, t, f, e) {
  const R = (2 * f) / Math.sqrt(3), pts = [];
  for (let k = 0; k < 6; k++) { const a = (Math.PI / 3) * k; pts.push([R * Math.cos(a), R * Math.sin(a)]); } // corners at ±s first…
  // …turned a quarter so the corners lie along t, then the two corners clipped at |t| = e
  const turned = pts.map(([a, b]) => [-b, a]), out = [];
  for (let i = 0; i < 6; i++) {
    const p = turned[i], q = turned[(i + 1) % 6], inP = Math.abs(p[1]) <= e + 1e-9, inQ = Math.abs(q[1]) <= e + 1e-9;
    if (inP) out.push(p);
    if (inP !== inQ) { const lim = Math.sign(inP ? q[1] : p[1]) * e, k = (lim - p[1]) / (q[1] - p[1]); out.push([p[0] + k * (q[0] - p[0]), lim]); }
  }
  return out.map(([a, b]) => [s + a, t + b]);
}

// Built-in vents (template.wall.vents): air passes through the wall but not straight through,
// and the clear outer layer lets no light straight in. Relative to the vent's centre:
// - inner layer: four slots (two joined circles of `hole` across, `slot` long), pointing out
//   from the centre, their middles `slotAt` from it;
// - middle layer: the plug's shape cut out, a circle of `body` across with four rounded legs
//   (`leg`: [width, reach past the circle]) between the slots, and the same four slots cut in
//   it: the plug falls out of the black sheet with its slots, and its hole is the air pocket;
// - outer layer: the plug's shape turned 45° (its legs over the slots of the inner layer), with a
//   glue hole of `glue` across at each leg's tip; the black plug is glued into it, turned 45°,
//   so its slots fall between the inner ones and its legs keep it from turning.
// Vents go where they fit: at every slot junction and along the wall's edges and corners (moved
// inward by up to `reach` until they fit), wherever every layer's cut clears every hole and edge
// by `web`, all in the frame or all in the lid, inside the box, clear of the lid's printed hinges
// and latch; at each spot the vent is tried as drawn, then turned 45°. The vents' holes are added
// to `layers`; returns [{ at, part, turn (radians), plug: { outline, holes } (the plug in place
// in the outer layer), slots: the plug's slots as cut in the middle layer }].
export function ventShapes(template, ctx, at = [0, 0], turnBy = 0) {
  const V = sizedTemplate(template, ctx).wall.vents, R = V.body / 2, [lw, lr] = V.leg, h = lw / 2, tip = R + lr - h, gr = V.glue / 2;
  // a star around the centre: the circle, and along each axis a leg (and a bulb at its tip)
  const bulb = (c, r, a) => (c * Math.abs(Math.sin(a)) <= r && Math.cos(a) > 0 ? c * Math.cos(a) + Math.sqrt(r * r - c * c * Math.sin(a) ** 2) : 0);
  const legR = (a) => { const s = Math.abs(Math.sin(a)); return Math.max(bulb(tip, h, a), Math.cos(a) > 0 && s > 1e-9 && (h / s) * Math.cos(a) <= tip ? h / s : 0); };
  const star = (legsAt, withGlue) => {
    const pts = [];
    for (let i = 0; i < 1440; i++) {
      const p = (2 * Math.PI * i) / 1440; let r = R;
      for (let k = 0; k < 4; k++) { const a = p - legsAt - (k * Math.PI) / 2; r = Math.max(r, legR(a), withGlue ? bulb(tip + h, gr, a) : 0); }
      pts.push([r * Math.cos(p), r * Math.sin(p)]);
    }
    return soften(pts, true, cornerRadius(template));
  };
  const capsule = (a) => { const r = V.hole / 2, s = V.slot / 2 - r, pts = [];
    for (let i = 0; i <= 16; i++) { const t = -Math.PI / 2 + (Math.PI * i) / 16; pts.push([V.slotAt + s + r * Math.cos(t), r * Math.sin(t)]); }
    for (let i = 0; i <= 16; i++) { const t = Math.PI / 2 + (Math.PI * i) / 16; pts.push([V.slotAt - s + r * Math.cos(t), r * Math.sin(t)]); }
    return pts.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]); };
  const place = (pts, a) => pts.map(([x, y]) => [at[0] + x * Math.cos(a) - y * Math.sin(a), at[1] + x * Math.sin(a) + y * Math.cos(a)]);
  const slots = [0, 1, 2, 3].map((k) => capsule((k * Math.PI) / 2));
  const body = star(Math.PI / 4, false), outer = star(0, true), q = Math.PI / 4;
  return {
    inner: slots.map((s) => place(s, turnBy)),
    middle: [place(body, turnBy)],
    middleSlots: slots.map((s) => place(s, turnBy)),
    outer: [place(outer, turnBy)],
    plug: { outline: place(body, turnBy + q), holes: slots.map((s) => place(s, turnBy + q)) },
  };
}
function placeVents(template, ctx, layers, cols, rows, [cx, cy], hinged) {
  const V = template.wall.vents, P = template.slot.pitch, s = ctx.scale ?? 1;
  const parts = LAYERS.map((L) => ['frame', 'lid'].filter((part) => layers[L][part]).map((part) => {
    const holes = layers[L][part].holes.map((h) => toPolygon(h, 0.05));
    return { part, outline: toPolygon(layers[L][part].outline, 0.05), holes, boxes: holes.map(bounds) };
  }));
  const printed = hinged ? lidHardware(template, ctx, hinged.hardware).filter((p) => p.material === 'printed').map((p) => turn(p.footprint, hinged.hardware.turns)) : [];
  const far = V.body / 2 + V.leg[1] + V.glue + V.web; // past every cut of a vent
  const apartBy = (p, o, d) => !p.some((x) => insidePoly(x, o)) && !o.some((x) => insidePoly(x, p)) && gapBetween(p, o) >= d;
  const fits = (c, a) => {
    if (Math.abs(c[0]) + V.body / 2 + V.web > cx || Math.abs(c[1]) + V.body / 2 + V.web > cy) return null;
    const cut = ventShapes(template, ctx, c, a), box = [c[0] - far, c[1] - far, c[0] + far, c[1] + far];
    let where = null;
    for (const [li, list] of parts.entries()) {
      // the part the vent is in: inside its outline and not in one of its holes (a lid lies in the frame's lid opening)
      const L = LAYERS[li], q = list.find((x) => insidePoly(c, x.outline) && !x.holes.some((h, i) => !apart([c[0], c[1], c[0], c[1]], x.boxes[i], 0) && insidePoly(c, h)));
      if (!q || (where && q.part !== where)) return null;
      where = q.part;
      for (const p of cut[L]) {
        if (p.some((x) => !insidePoly(x, q.outline)) || gapBetween(p, q.outline) < V.web) return null;
        if (q.holes.some((h, i) => !apart(box, q.boxes[i], 0) && !apartBy(p, h, V.web))) return null;
      }
    }
    return cut.outer.every((p) => printed.every((f) => apartBy(p, f, V.web))) ? { where, cut } : null;
  };
  const line = (n) => Array.from({ length: n + 1 }, (_, k) => (k - n / 2) * P);
  const found = [];
  line(cols).forEach((x, i) => line(rows).forEach((y, j) => {
    const d = [i === 0 ? 1 : i === cols ? -1 : 0, j === 0 ? 1 : j === rows ? -1 : 0], n = Math.hypot(...d);
    for (let t = 0; t <= (n ? V.reach : 0) + 1e-9; t += 0.5 * s) {
      const at = n ? [x + (d[0] / n) * t, y + (d[1] / n) * t] : [x, y];
      for (const a of [0, Math.PI / 4]) { const f = fits(at, a); if (f) { found.push({ at, part: f.where, turn: a, cut: f.cut }); return; } }
    }
  }));
  const poly = (pts) => ({ kind: 'poly', pts });
  for (const { part, cut } of found) for (const L of LAYERS) layers[L][part].holes.push(...cut[L].map(poly));
  return found.map(({ at, part, turn: a, cut }) => ({ at, part, turn: a, plug: cut.plug, slots: cut.middleSlots }));
}

// Four holes through every layer of a wall without a lid (the test coupon), for the sheet's
// screws, to pin its layers in line while they are glued or to clamp them without glue: as far
// out as they fit, a quarter turn apart (as the stepped edges are, so every coupon is the same),
// each clear of the edges and of every other hole in every layer by wall.pins.web (scaled).
// The holes are added to `layers`; returns their centres.
function placePins(template, ctx, layers, [cx, cy]) {
  const r = ctx.screw.holes.lid / 2, need = r + (template.wall.pins?.web ?? 2) * (ctx.scale ?? 1), step = 0.5;
  const parts = LAYERS.map((L) => {
    const holes = layers[L].frame.holes.map((h) => toPolygon(h, 0.05));
    return { outline: toPolygon(layers[L].frame.outline, 0.05), holes, boxes: holes.map(bounds) };
  });
  const clear = (c) => parts.every((x) => insidePoly(c, x.outline) && edgeDist(c, x.outline) >= need
    && x.holes.every((h, i) => apart([c[0] - need, c[1] - need, c[0] + need, c[1] + need], x.boxes[i], 0) || (!insidePoly(c, h) && edgeDist(c, h) >= need)));
  const quarter = (c, k) => { let [x, y] = c; for (let i = 0; i < k; i++) [x, y] = [-y, x]; return [x, y]; };
  const spots = [];
  const T = ctx.thickness; // the inner layer reaches T past the inside
  for (let x = 0; x <= cx + T; x += step) for (let y = 0; y <= cy + T; y += step) spots.push([x, y]);
  spots.sort((a, b) => Math.hypot(...b) - Math.hypot(...a));
  const c = spots.find((p) => [0, 1, 2, 3].every((k) => clear(quarter(p, k))));
  if (!c) throw new Error('test coupon: no room for its pin holes');
  const at = [0, 1, 2, 3].map((k) => quarter(c, k));
  for (const L of LAYERS) layers[L].frame.holes.push(...at.map((p) => ({ kind: 'circle', c: p, r })));
  return at;
}

/* ---------------------------------------------------------- peek holes */

const insidePoly = ([x, y], l) => {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [xi, yi] = l[i], [xj, yj] = l[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const edgeDist = (p, l) => {
  let d = Infinity;
  for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return d;
};

// Peek holes: where each spring arm's tip sits when the module is locked, so the black arm
// shows through the outer layer when locked, and the white inner layer when not. Polygons
// are centred on the slot, module locked as drawn. For each arm (the plate's farthest point
// in each quarter) it returns the point within `reach` mm of the tip that is farthest from
// the arm's edges, the cavity wall and the outer opening, and that distance.
export function peekPoints(spring, cavity, opening, reach = 4) {
  const quarter = ([x, y]) => Math.floor((((Math.atan2(y, x) % TAU) + TAU) % TAU) / (TAU / 4)) % 4;
  const tips = [0, 1, 2, 3].map((q) => spring.filter((p) => quarter(p) === q).reduce((a, p) => (Math.hypot(...p) > Math.hypot(...a) ? p : a)));
  const clear = (c) => (insidePoly(c, spring) && insidePoly(c, cavity) && !insidePoly(c, opening)
    ? Math.min(edgeDist(c, spring), edgeDist(c, cavity), edgeDist(c, opening)) : -1);
  return tips.map((t) => {
    let best = { at: t, clearance: -1 };
    const search = (c0, span, step) => {
      for (let dx = -span; dx <= span + 1e-9; dx += step) for (let dy = -span; dy <= span + 1e-9; dy += step) {
        const c = [c0[0] + dx, c0[1] + dy];
        if (Math.hypot(c[0] - t[0], c[1] - t[1]) > reach) continue;
        const v = clear(c);
        if (v > best.clearance) best = { at: c, clearance: v };
      }
    };
    search(t, reach, 0.1);
    search(best.at, 0.1, 0.01);
    return { at: best.at.map((v) => Math.round(v * 1000) / 1000), clearance: best.clearance };
  });
}

/* ---------------------------------------------------------------- boxes */

// How many quarter turns (anticlockwise seen from outside) a module is turned in its slot, so that
// its cable leaves the way the box wants: a module's `cable` is the direction, in the module's own
// frame, its cable connector faces (the sensor board's Ethernet socket). On the side walls the cable
// points down; on the floor and the ceiling it points away from the middle of the wall, along the
// slot's larger offset (along the wall's height axis on a diagonal), and down the wall's frame in
// the middle slot. The twist-lock and the peek holes turn into themselves by quarter turns, so a
// module locks the same in any of the four. Modules without `cable` are not turned.
export function moduleTurn(mod, face, x, y) {
  const c = mod?.cable;
  if (!c) return 0;
  const want = face === 'top' || face === 'bottom'
    ? (Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6 ? [0, -1] : Math.abs(x) > Math.abs(y) + 1e-6 ? [Math.sign(x), 0] : [0, Math.sign(y)])
    : [0, -1];
  const ang = Math.atan2(want[1], want[0]) - Math.atan2(c[1], c[0]);
  return ((Math.round(ang / (Math.PI / 2)) % 4) + 4) % 4;
}

// A slot's turn (the box file's turns: wall, then slot, then degrees, anticlockwise seen from
// outside): the module is turned that much more in its slot than moduleTurn turns it. The
// twist-lock and the peek holes turn into themselves by quarter turns, so any quarter turn locks.
export const SLOT_TURNS = [0, 90, 180, 270];
export const slotTurnOf = (box, wall, key) => box.turns?.[wall]?.[key] ?? 0;

// Walls made without a lid when the box file has no noLid: the floor, which nobody opens.
export const DEFAULT_NO_LID = ['bottom'];
export const noLidOf = (box) => box.noLid ?? DEFAULT_NO_LID;
// Walls with built-in vents (template wall.vents) when the box file has no vents list: the
// ceiling. A test coupon box has them in every wall.
export const DEFAULT_VENTS = ['top'];
export const ventsOf = (box) => box.vents ?? DEFAULT_VENTS;
export const BOX_SIZE = { min: 3, max: 7, default: 5 }; // slots per side
// A box file's size in slots. A test coupon box (box.coupon) is six test coupons: one slot per
// wall, no lids, vents in every wall, and pin holes (see v3/test-coupon).
export const boxSize = (box) => ({ ...(box.coupon ? { wide: 1, deep: 1, tall: 1 } : { wide: BOX_SIZE.default, deep: BOX_SIZE.default, tall: BOX_SIZE.default }), ...(box.size || {}) });
export const PLAIN = 'plain'; // a slot with no module: the wall is left solid there
export const EMPTY = 'empty'; // a slot with no module, its hole cut in the wall as for any module
export const noModule = (id) => id === PLAIN || id === EMPTY;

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
// modules that exist ("plain" and "empty" are always allowed); with `fasteners`, the sheet is checked too.
export const LIGHT_COLOR = /^(#[0-9a-f]{6}|off)$/i; // a LED ring's colour, or off
export function checkBox(box, moduleIds, fasteners) {
  const problems = [];
  const sheet = box.sheet || {};
  if (!(sheet.thickness > 0)) problems.push('sheet.thickness is missing');
  else if (fasteners && !fasteners.bySheetThickness[String(sheet.thickness)]) problems.push(`sheet.thickness is ${sheet.thickness} mm: no screw is set for it (fasteners.json has ${Object.keys(fasteners.bySheetThickness).join(', ')} mm)`);
  for (const k of ['width', 'height']) if (sheet[k] !== undefined && !(sheet[k] > 0)) problems.push(`sheet.${k} must be a size in mm`);
  const size = boxSize(box);
  if (box.coupon !== undefined && typeof box.coupon !== 'boolean') problems.push('coupon must be true or false');
  for (const [k, v] of Object.entries(size)) {
    if (box.coupon) { if (v !== 1) problems.push(`size.${k} is ${v}: a test coupon box has one slot per wall`); }
    else if (!Number.isInteger(v) || v < BOX_SIZE.min || v > BOX_SIZE.max) problems.push(`size.${k} is ${v}: it must be a whole number from ${BOX_SIZE.min} to ${BOX_SIZE.max}`);
  }
  if (box.noLid !== undefined) {
    if (!Array.isArray(box.noLid)) problems.push('noLid must be a list of walls');
    else for (const wall of box.noLid) { try { wallGrid(wall, size); } catch { problems.push(`noLid: "${wall}" is not a wall`); } }
  }
  if (box.vents !== undefined) {
    if (!Array.isArray(box.vents)) problems.push('vents must be a list of walls');
    else for (const wall of box.vents) { try { wallGrid(wall, size); } catch { problems.push(`vents: "${wall}" is not a wall`); } }
  }
  if (box.hinges !== undefined) {
    if (!box.hinges || typeof box.hinges !== 'object' || Array.isArray(box.hinges)) problems.push('hinges must map walls to edges');
    else for (const [wall, e] of Object.entries(box.hinges)) {
      try { wallGrid(wall, size); } catch { problems.push(`hinges: "${wall}" is not a wall`); continue; }
      if (!LID_EDGES.includes(e)) problems.push(`hinges: ${wall} is hinged on "${e}": it must be ${LID_EDGES.join(', ')}`);
    }
  }
  const known = (id) => noModule(id) || moduleIds.has(id);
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
  if (box.turns !== undefined) {
    if (!box.turns || typeof box.turns !== 'object' || Array.isArray(box.turns)) problems.push('turns must map walls to slots');
    else for (const [wall, slots] of Object.entries(box.turns)) {
      let grid;
      try { grid = wallGrid(wall, size); } catch (e) { problems.push(`turns: ${e.message}`); continue; }
      for (const [key, deg] of Object.entries(slots || {})) {
        const m = /^(\d+),(\d+)$/.exec(key);
        if (!m || +m[1] >= grid.rows || +m[2] >= grid.cols) problems.push(`turns: ${wall} slot "${key}" is outside its ${grid.cols} × ${grid.rows} grid`);
        if (!SLOT_TURNS.includes(deg)) problems.push(`turns: ${wall} slot "${key}" is turned ${deg}°: it must be ${SLOT_TURNS.join(', ')}`);
      }
    }
  }
  // lights: the colour of the LED ring in a slot, only for looks (docs/ring-lights.js)
  if (box.lights !== undefined) {
    if (!box.lights || typeof box.lights !== 'object' || Array.isArray(box.lights)) problems.push('lights must map walls to slots');
    else for (const [wall, slots] of Object.entries(box.lights)) {
      let grid;
      try { grid = wallGrid(wall, size); } catch (e) { problems.push(`lights: ${e.message}`); continue; }
      for (const [key, color] of Object.entries(slots || {})) {
        const m = /^(\d+),(\d+)$/.exec(key);
        if (!m || +m[1] >= grid.rows || +m[2] >= grid.cols) problems.push(`lights: ${wall} slot "${key}" is outside its ${grid.cols} × ${grid.rows} grid`);
        if (!LIGHT_COLOR.test(color)) problems.push(`lights: ${wall} slot "${key}" is "${color}": it must be a colour, "#rrggbb", or "off"`);
      }
    }
  }
  // cameras: { model, mounts: [{ wall, slot, lens, aim: [x, y, z] }] }, each mount in a camera slot
  // (lib/cameras.js; the model and lenses are checked against cameras.json there)
  if (box.cameras !== undefined) {
    const c = box.cameras;
    if (!c || typeof c !== 'object' || typeof c.model !== 'string' || !Array.isArray(c.mounts)) problems.push('cameras must be { model, mounts: [...] }');
    else c.mounts.forEach((m, i) => {
      let grid;
      try { grid = wallGrid(m?.wall, size); } catch { problems.push(`cameras: mount ${i + 1}'s wall "${m?.wall}" is not a wall`); return; }
      const k = /^(\d+),(\d+)$/.exec(m.slot ?? '');
      if (!k || +k[1] >= grid.rows || +k[2] >= grid.cols) problems.push(`cameras: mount ${i + 1}'s slot "${m.slot}" is outside the ${m.wall} wall's ${grid.cols} × ${grid.rows} grid`);
      else if ((box.walls?.[m.wall]?.[m.slot] ?? box.fill ?? 'blank') !== 'camera') problems.push(`cameras: ${m.wall} slot ${m.slot} has a camera but no camera module`);
      if (typeof m.lens !== 'string') problems.push(`cameras: mount ${i + 1} has no lens`);
      if (!Array.isArray(m.aim) || m.aim.length !== 3 || !m.aim.every(Number.isFinite)) problems.push(`cameras: mount ${i + 1}'s aim must be [x, y, z] in mm`);
    });
  }
  return problems;
}

/* --------------------------------------------------------------- module check */

// Polygon helpers for the module check.
const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
const inPoly = (p, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c; } return c; };
const cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
const crosses = (A, B) => { for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) if (cross(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return true; return false; };
// Distance between two polygon outlines (0 if they cross)
const gapBetween = (A, B) => {
  if (crosses(A, B)) return 0;
  let d = Infinity;
  for (const p of A) for (let j = 0; j < B.length; j++) d = Math.min(d, segD(p, B[j], B[(j + 1) % B.length]));
  for (const p of B) for (let j = 0; j < A.length; j++) d = Math.min(d, segD(p, A[j], A[(j + 1) % A.length]));
  return d;
};
const bounds = (P) => P.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
const apart = (a, b, m) => a[0] > b[2] + m || b[0] > a[2] + m || a[1] > b[3] + m || b[1] > a[3] + m;

// The acrylic that must be left between a hole and the piece's edge, another hole or a
// screw hole (mm). Thinner webs crack, and a laser may burn through them. The thinnest in the
// core modules, all cut and tested, is 1.25 mm.
export const MIN_WEB = 1;
const FEATURE_FIELDS = {
  circle: ['d'], rect: ['w', 'h'], slot: ['length', 'width'], polygon: [], screw: [], key: [],
};
// The pieces every module must have: they make it fit and lock.
export const REQUIRED_PIECES = ['face', 'spring', 'outer'];

// Checks a module file against the template; returns [{ level: 'error' | 'warning', piece,
// feature (index into the piece's features, if any), text }]. Errors make the module unusable
// (it can't be built, or would break when cut); warnings are worth a look.
// Sizes are checked as cut, on the sheet ctx gives: the module and template at its scale, and
// minWeb (given for the 5 mm sheet) scaled with them.
export function checkModule(template, mod, ctx, minWeb = MIN_WEB) {
  const k = ctx?.scale ?? 1;
  template = sizedTemplate(template, ctx);
  mod = scaleModule(mod, k);
  minWeb = +(minWeb * k).toFixed(3);
  const out = [];
  const err = (piece, feature, text) => out.push({ level: 'error', piece, feature, text });
  const warn = (piece, feature, text) => out.push({ level: 'warning', piece, feature, text });
  if (!mod || typeof mod !== 'object') return [{ level: 'error', text: 'not a module file' }];
  if (mod.schema && mod.schema !== 'mbb-module/1') err(null, null, `schema is "${mod.schema}", not mbb-module/1`);
  if (!/^[a-z][a-z0-9-]*$/.test(mod.id || '')) err(null, null, 'id must be lower case letters, digits and dashes, starting with a letter');
  if (noModule(mod.id)) err(null, null, `the id "${mod.id}" is taken: box files use it for a slot with no module`);
  if (!(mod.name || '').trim()) err(null, null, 'the module has no name');
  const pieces = mod.pieces || {};
  for (const id of REQUIRED_PIECES) if (!pieces[id]) err(id, null, `the ${template.pieces.find((p) => p.id === id)?.name || id} is missing: every module needs it to fit and lock`);
  for (const id of Object.keys(pieces)) if (!template.pieces.some((p) => p.id === id)) err(id, null, `"${id}" is not a piece of the template`);
  for (const tp of template.pieces) {
    const own = pieces[tp.id];
    if (!own) continue;
    const feats = own.features || [];
    let outline, fixed;
    try {
      outline = toPolygon(featureShape(own.outline || tp.outline, ctx), 0.02);
      fixed = (own.holes || tp.holes || []).map((f) => toPolygon(featureShape(f, ctx), 0.02));
    } catch (e) { err(tp.id, null, e.message); continue; }
    const shapes = feats.map((f, i) => {
      const need = FEATURE_FIELDS[f.type];
      if (!need) { err(tp.id, i, `unknown hole type "${f.type}"`); return null; }
      for (const k of need) if (!(f[k] > 0)) { err(tp.id, i, `${k} must be a size in mm`); return null; }
      if (f.type === 'slot' && f.length < f.width) { err(tp.id, i, 'a slot must be at least as long as it is wide'); return null; }
      if (f.type === 'polygon' && !(Array.isArray(f.points) && f.points.length >= 3)) { err(tp.id, i, 'a polygon needs at least 3 points'); return null; }
      try { const P = toPolygon(featureShape(f, ctx), 0.02); return { P, b: bounds(P) }; } catch (e) { err(tp.id, i, e.message); return null; }
    });
    shapes.forEach((s, i) => {
      if (!s) return;
      const inside = s.P.every((p) => inPoly(p, outline)) && !crosses(s.P, outline);
      if (!inside) return err(tp.id, i, 'goes past the edge of the piece');
      const edge = gapBetween(s.P, outline);
      if (edge < minWeb) err(tp.id, i, `only ${edge.toFixed(2)} mm from the edge of the piece (at least ${minWeb} mm needed)`);
      fixed.forEach((H) => {
        const hb = bounds(H);
        if (apart(s.b, hb, minWeb)) return;
        const g = gapBetween(s.P, H), into = s.P.some((p) => inPoly(p, H)) || H.some((p) => inPoly(p, s.P));
        if (g === 0 || into) err(tp.id, i, 'cuts into a screw hole');
        else if (g < minWeb) err(tp.id, i, `only ${g.toFixed(2)} mm from a screw hole (at least ${minWeb} mm needed)`);
      });
      for (let j = i + 1; j < shapes.length; j++) {
        const t = shapes[j];
        if (!t || apart(s.b, t.b, minWeb)) continue;
        const g = gapBetween(s.P, t.P), into = s.P.some((p) => inPoly(p, t.P)) || t.P.some((p) => inPoly(p, s.P));
        if (g === 0 || into) warn(tp.id, i, `overlaps hole ${j + 1}: they cut as one hole`);
        else if (g < minWeb) err(tp.id, i, `only ${g.toFixed(2)} mm from hole ${j + 1} (at least ${minWeb} mm needed)`);
      }
    });
    // scores: lines marked on the piece, so they must lie on it, at least minWeb from every edge
    const cutLoops = [...fixed, ...shapes.filter(Boolean).map((s) => s.P)];
    (own.scores || []).forEach((f, i) => {
      const what = `score ${i + 1}`;
      if (!FEATURE_FIELDS[f.type]) return err(tp.id, null, `${what}: unknown type "${f.type}"`);
      let P;
      try { P = toPolygon(featureShape(f, ctx), 0.02); } catch (e) { return err(tp.id, null, `${what}: ${e.message}`); }
      if (!(P.every((p) => inPoly(p, outline)) && !crosses(P, outline))) return err(tp.id, null, `${what} goes past the edge of the piece`);
      const g = Math.min(gapBetween(P, outline), ...cutLoops.map((H) => (P.some((p) => inPoly(p, H)) && H.some((p) => !inPoly(p, P)) ? 0 : gapBetween(P, H))));
      if (g < minWeb) err(tp.id, null, `${what} is only ${g.toFixed(2)} mm from a cut edge (at least ${minWeb} mm needed)`);
    });
  }
  (mod.extraPieces || []).forEach((x, i) => { if (x.stand != null ? !Number.isFinite(x.stand) : !Number.isFinite(x.stack)) err('extraPieces', null, `extra piece ${i + 1}: needs a stack (how many sheets it is from the inside) or, upright, a stand (mm)`); });
  if (mod.mechanism) {
    const m = mod.mechanism, bad = (text) => err('mechanism', null, `mechanism: ${text}`);
    if (m.kind !== 'press') bad('the only kind is "press"');
    if (!(Array.isArray(m.pivot) && m.pivot.length === 2 && m.pivot.every(Number.isFinite))) bad('pivot must be [x, z] in mm');
    if (!(m.angle > 0 && m.angle < 90)) bad('angle must be in degrees, above 0');
    if (m.beam && !(Array.isArray(m.beam.at) && m.beam.at.length === 2 && [...m.beam.at, m.beam.from, m.beam.to, m.beam.lever, m.beam.blockedAt].every(Number.isFinite))) bad('beam must be { at: [x, z], from, to, lever, blockedAt }');
    if (![...(mod.extraPieces || []), ...(mod.components || [])].some((x) => x?.moves)) bad('no piece or component has "moves": true');
  }
  (Array.isArray(mod.components) ? mod.components : mod.components == null ? [] : [null]).forEach((c, i) => {
    const bad = (text) => err('components', null, `component ${i + 1}: ${text}`);
    if (!c || typeof c !== 'object') return bad('a component is { name, model, z, at?, angle? }');
    if (!(c.name || '').trim()) bad('a component needs a name');
    if (!/\.glb$/i.test(c.model || '')) bad('model must be a .glb file, from docs/');
    if (!Number.isFinite(c.z)) bad('z must be a distance in mm from the face disc’s inner side');
    if (c.at != null && !(Array.isArray(c.at) && c.at.length === 2 && c.at.every(Number.isFinite))) bad('at must be [x, y] in mm');
    if (c.angle != null && !Number.isFinite(c.angle)) bad('angle must be in degrees');
    if (c.leds != null && !(Number.isInteger(c.leds.count) && c.leds.count > 0 && c.leds.radius > 0 && (c.leds.color === undefined || LIGHT_COLOR.test(c.leds.color)))) bad('leds must be { count, radius, color? } (a ring of LEDs, radius in mm, color "#rrggbb")');
  });
  return out;
}

// The part of a module that moves, if it has one ("mechanism" in the module file), at the sheet's
// scale: { kind: 'press', pivot: [x, z], angle, beam }. The pieces and components with "moves": true
// turn about an axis along the module's y through pivot, up to angle degrees, their box side going
// down (x). beam: the IR beam a press blocks: it runs along y from `from` to `to` at `at` [x, z],
// is half blocked at blockedAt degrees, and then ends at the lever's side, `lever` mm from the middle.
export const moduleMechanism = (mod, ctx) => scaleModule(mod, ctx?.scale ?? 1).mechanism;

// What a module holds besides its acrylic: circuit boards, a speaker… ("components" in the
// module file), each a 3D model placed in the module's frame: its y axis along the module's axis,
// out of the box, at z mm from the face disc's inner side; its x along the module's x, turned by
// angle (degrees, anticlockwise seen from outside); its origin at at [x, y]. Components are bought,
// not cut, so they keep their size ("solid": true if every body in the model is closed, so that a
// section can fill its cut): on a sheet that scales the module (the mouse box) they would
// not fit, and are left out.
export function moduleComponents(mod, ctx) {
  if ((ctx?.scale ?? 1) !== 1) return [];
  return (mod.components || []).map((c) => ({ ...c, at: c.at || [0, 0], angle: c.angle || 0 }));
}
