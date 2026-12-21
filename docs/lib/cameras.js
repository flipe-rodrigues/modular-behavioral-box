// The camera planner: where to put N Blackfly S cameras on a v3 box, with which lens and how
// tilted, for markerless 3D pose estimation of one animal on the floor; and the printed
// cradle that holds each one. Shared by the box editor (its Cameras panel) and the build
// (lib/assembly.js draws the cameras a box file places). No dependencies. Units are mm.
//
// The model, kept simple on purpose:
// - Each camera is a pinhole at its lens's entrance pupil, taken PUPIL mm behind the lens's
//   front (the makers don't give it). Distortion is ignored.
// - It sees a point if the point projects onto the sensor and inside the lens's image circle,
//   if the ray passes through the camera module's opening (a cylinder through the wall, so a
//   tilted camera sees less), and if the point is no nearer than the lens's minimum object
//   distance.
// - A camera's view of a point gives its 3D position to within J⁻¹ of a keypoint error of one
//   pixel, where J is the projection's Jacobian in pixels per mm (a pixel no finer than the lens
//   is made for: lens.minPixel). Views add as Σ JᵀJ; the error at a point is √trace((Σ JᵀJ)⁻¹),
//   in mm per pixel of keypoint error. That counts the pixel size, the focal length, the
//   distance and the angles between the views; fewer than two views cost CAP.
// - The animal's space is the floor, inset by a margin, up to its reach (ANIMALS). With 3 or
//   more cameras, a point also counts as seen by all but its worst camera (the animal's own
//   body hides it from one); the score is the mean of the two errors, weighted to the low
//   heights where most keypoints are.
// - Slots: free ones (the fill, or covers) on the ceiling, and on the side walls those whose
//   centre is at least the animal's reach above the floor (out of reach). One camera model for
//   all; a lens per camera; aimed at a point in the animal's space. The camera sits on its
//   bottom face (the only one with M3 holes) on the side away from the wall, so the sensor's
//   long side lies across the tilt.
import * as G from './geometry.js';
import { FACES } from './assembly.js';

export const CAMERA = 'camera';                // the module id of a camera's mount
export const PUPIL = 5;                         // entrance pupil behind the lens front, mm (assumed)
export const MAX_TILT = 60;                     // degrees from the wall's normal
export const CAP = 5;                           // error charged where fewer than two cameras see, mm/px (rat; halved for a mouse)
export const ANIMALS = {
  rat: { reach: 250, inset: 15, heights: [10, 40, 80, 150, 250], weights: [1, 1, 1, 0.6, 0.4] },
  mouse: { reach: 110, inset: 8, heights: [5, 18, 35, 70, 110], weights: [1, 1, 1, 0.6, 0.4] },
};
const SIDE_WALLS = ['front', 'back', 'left', 'right'];
const CLEAR = 36;                               // least distance between two cameras' axes, mm
const CRADLE = { plate: 4, web: 16, stand: 2 }; // printed cradle: plate thickness, web width, standoff
const PRINT_RADIUS = 1;                         // the cradle's corners, rounded (no sharp corners)
const D2R = Math.PI / 180;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a); return l ? scl(a, 1 / l) : a; };
const toBox = (f, [x, y, z]) => [0, 1, 2].map((k) => f.U[k] * x + f.W[k] * y + f.N[k] * z);
const toWall = (f, p) => [dot(f.U, p), dot(f.W, p), dot(f.N, p)];

export function rng(seed = 1) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// The sensor in mm and its diagonal.
export const sensorOf = (cam) => { const w = (cam.pixels[0] * cam.pixel) / 1000, h = (cam.pixels[1] * cam.pixel) / 1000; return { w, h, diag: Math.hypot(w, h) }; };
// The lenses that cover a camera's sensor.
export const lensesFor = (catalogue, cam) => catalogue.lenses.filter((l) => l.imageCircle >= sensorOf(cam).diag - 1e-6);

// The box as the planner sees it: its inside, the camera module's opening, the animal's space and
// the slots a camera may take. modules: { id: module json } (needs "camera").
export function plannerBox({ template, fasteners, modules, box }) {
  const ctx = G.sheetContext(box.sheet, fasteners), T = ctx.thickness, k = ctx.scale ?? 1;
  const tpl = G.sizedTemplate(template, ctx), P = tpl.slot.pitch;
  const size = G.boxSize(box);
  const inside = (n) => (n * P) / 2 + tpl.wall.edge.margin * T;
  const half = [inside(size.wide), inside(size.tall), inside(size.deep)];
  const animal = ANIMALS[ctx.animal] ?? ANIMALS.rat;
  const hole = (modules[CAMERA].pieces.face.features[0].d * k) / 2;
  const disc = (tpl.pieces.find((p) => p.id === 'outer').outline.d) / 2; // the outer plate's disc (sized)
  const fill = box.fill ?? 'blank';
  const typeAt = (wall, key) => box.walls?.[wall]?.[key] ?? fill;
  const slots = [];
  for (const f of FACES) {
    if (f.name !== 'top' && !SIDE_WALLS.includes(f.name)) continue;
    const h = f.N.reduce((s, n, i) => s + Math.abs(n) * half[i], 0);
    const { cols, rows } = G.wallGrid(f.name, size);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const key = `${r},${c}`, x = (c - (cols - 1) / 2) * P, y = ((rows - 1) / 2 - r) * P;
      const at = toBox(f, [x, y, h]);
      const height = at[1] + half[1];
      const type = typeAt(f.name, key);
      const free = type === 'blank' || type === CAMERA;
      const reachable = f.name !== 'top' && height < animal.reach * 1;
      slots.push({ wall: f.name, key, x, y, h, at, height, type, reachable, ok: free && !reachable, why: !free ? `holds a ${type}` : reachable ? 'within reach' : '' });
    }
  }
  // the animal's space: a grid over the floor, inset, at the animal's heights
  const pts = [], n = 7, m = animal.inset;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) animal.heights.forEach((y, hi) => {
    const x = -half[0] + m + ((2 * (half[0] - m)) * i) / (n - 1), z = -half[2] + m + ((2 * (half[2] - m)) * j) / (n - 1);
    pts.push({ p: [x, -half[1] + y, z], w: animal.weights[hi], level: hi });
  });
  return { ctx, T, P, k, size, half, animal, hole, disc, slots, pts, cap: CAP * (animal === ANIMALS.mouse ? 0.5 : 1) };
}

// Where a camera is and where it looks, from its slot, lens and aim point (box frame):
// { F (lens front centre), C (pupil), v (looking), xc, yc (image right and down = the camera's
// bottom), tilt (deg), s (how far the lens front stands out from the inner face, along the axis) }
// in the box frame, or null if the lens can't sit in the opening at that tilt.
const sCache = new Map();
export function cameraPose(pb, slot, cam, lens, aim) {
  const f = FACES.find((g) => g.name === slot.wall);
  const A0 = slot.at; // the opening's centre on the inner face
  let v = norm(add(aim, A0, -1));
  const N = f.N, cosT = -dot(v, N);
  if (cosT < Math.cos(MAX_TILT * D2R) - 1e-9) return null;
  const tilt = Math.acos(Math.min(1, cosT)) / D2R;
  // the camera's bottom: across the axis, away from the wall (toward where it looks)
  let up = add(v, N, cosT); // the in-plane part of v: the tilt direction t (times sin θ)
  if (Math.hypot(...up) < 1e-6) up = toBox(f, [1, 0, 0]);
  // b = N sinθ + t cosθ (the side away from the wall), made exactly ⟂ v
  const t = norm(up), yc = norm(add(add(scl(N, Math.sin(tilt * D2R)), t, Math.cos(tilt * D2R)), v, -dot(add(scl(N, Math.sin(tilt * D2R)), t, Math.cos(tilt * D2R)), v)));
  const xc = cross(yc, v);
  // how far out the lens front must stand so the lens stays in the opening (bisection, cached by tilt)
  const ck = `${lens.id}|${pb.T}|${pb.hole}|${Math.round(tilt * 4)}`;
  let s = sCache.get(ck);
  if (s === undefined) {
    const r = lens.diameter / 2, depth = 3 * pb.T, th = (Math.round(tilt * 4) / 4) * D2R;
    // in the wall's frame with the opening's centre at the origin: v = (sin, 0, -cos), x' = (0,1,0), y' = (cos, 0, sin)
    const vv = [Math.sin(th), 0, -Math.cos(th)], ax = [0, 1, 0], ay = [Math.cos(th), 0, Math.sin(th)];
    const fits = (s0) => {
      for (let a = 0; a <= lens.length; a += Math.min(3, lens.length)) for (let i = 0; i < 24; i++) {
        const q = (i / 24) * 2 * Math.PI, p = add(add(scl(vv, -(s0 + a)), ax, r * Math.cos(q)), ay, r * Math.sin(q));
        if (p[2] < 1) return false;                                                   // into the box
        if (p[2] < depth + 0.5 && Math.hypot(p[0], p[1]) > pb.hole - 0.8) return false; // into the module
      }
      return true;
    };
    let lo = 0, hi = 120;
    if (!fits(hi)) s = null;
    else { for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; } s = hi; }
    sCache.set(ck, s);
  }
  if (s == null) return null;
  const F = add(A0, v, -s), C = add(F, v, -PUPIL);
  return { F, C, v, xc, yc, tilt, s, N, A0 };
}

// What one camera adds at each point: the 6 numbers of JᵀJ (pixels²/mm²), or null where it doesn't see.
export function viewInfo(pb, pose, cam, lens) {
  const S = sensorOf(cam), rc = lens.imageCircle / 2;
  const pe = Math.max(cam.pixel, lens.minPixel ?? 0) / 1000; // the finer of pixel and lens, mm
  const out = new Array(pb.pts.length);
  const { C, v, xc, yc, N, A0 } = pose, d0 = 3 * pb.T, a = pb.hole;
  const cz = dot(add(C, A0, -1), N); // pupil's height over the inner face (> 0: outside)
  for (let i = 0; i < pb.pts.length; i++) {
    const X = pb.pts[i].p, d = add(X, C, -1), z = dot(d, v);
    out[i] = null;
    if (z - PUPIL < lens.mod) continue;
    const xu = dot(d, xc) / z, yu = dot(d, yc) / z, u = lens.f * xu, w = lens.f * yu;
    if (Math.abs(u) > S.w / 2 || Math.abs(w) > S.h / 2 || Math.hypot(u, w) > rc) continue;
    // through the opening: at the outer face (height d0) and the inner face (0)
    const dz = dot(d, N); // < 0: toward the box
    let blocked = false;
    for (const hz of [d0, 0]) {
      if (cz <= hz) continue; // the pupil is already below this plane (lens inside the module)
      const tt = (hz - cz) / dz, q = add(add(C, d, tt), A0, -1), rr = add(q, N, -dot(q, N));
      if (Math.hypot(...rr) > a) { blocked = true; break; }
    }
    if (blocked) continue;
    const kk = lens.f / (pe * z);
    const ja = scl(add(xc, v, -xu), kk), jb = scl(add(yc, v, -yu), kk);
    out[i] = [ja[0] * ja[0] + jb[0] * jb[0], ja[0] * ja[1] + jb[0] * jb[1], ja[0] * ja[2] + jb[0] * jb[2], ja[1] * ja[1] + jb[1] * jb[1], ja[1] * ja[2] + jb[1] * jb[2], ja[2] * ja[2] + jb[2] * jb[2]];
  }
  return out;
}

// √trace(M⁻¹) for a symmetric 3 × 3 given as [a, b, c, d, e, f] (rows a b c / b d e / c e f).
export function errorOf(M, cap) {
  if (!M) return cap;
  const [a, b, c, d, e, f] = M;
  const A = d * f - e * e, B = a * f - c * c, Cc = a * d - b * b;
  const det = a * A - b * (b * f - c * e) + c * (b * e - c * d);
  const scale = (a + d + f) ** 3;
  if (!(det > 1e-9 * scale) || !(scale > 0)) return cap;
  return Math.min(cap, Math.sqrt((A + B + Cc) / det));
}
const sum6 = (s, m, k = 1) => { if (!m) return s; if (!s) return k === 1 ? m.slice() : m.map((x) => x * k); for (let i = 0; i < 6; i++) s[i] += k * m[i]; return s; };

// The score of a set of views (lower is better) and its statistics.
export function scoreViews(pb, views, detail = false) {
  const n = views.length, cap = pb.cap;
  let tw = 0, ts = 0;
  const per = detail ? [] : null;
  let seen2 = 0, seen3 = 0, wAll = 0;
  for (let i = 0; i < pb.pts.length; i++) {
    let tot = null, cnt = 0;
    for (const V of views) if (V[i]) { tot = sum6(tot, V[i]); cnt++; }
    const all = cnt >= 2 ? errorOf(tot, cap) : cap;
    let worst = all;
    if (n >= 3) {
      worst = 0;
      for (const V of views) {
        if (!V[i]) { worst = Math.max(worst, all); continue; }
        worst = Math.max(worst, cnt - 1 >= 2 ? errorOf(sum6(tot.slice(), V[i], -1), cap) : cap);
      }
    }
    const e = n >= 3 ? (all + worst) / 2 : all, w = pb.pts[i].w;
    ts += w * e; tw += w;
    if (cnt >= 2) seen2 += w;
    if (cnt >= 3) seen3 += w;
    wAll += w;
    if (detail) per.push({ all, worst, views: cnt });
  }
  const score = ts / tw;
  if (!detail) return score;
  const errs = per.map((p) => p.all).filter((e) => e < cap).sort((x, y) => x - y);
  const mean = errs.length ? errs.reduce((s, x) => s + x, 0) / errs.length : null;
  return { score, per, seen2: seen2 / wAll, seen3: seen3 / wAll, mean, p95: errs.length ? errs[Math.min(errs.length - 1, Math.floor(0.95 * errs.length))] : null };
}

// The camera's body as segments for the clash checks: the lens front to the camera's back.
const bodyAxis = (pose, cam, lens) => [pose.F, add(pose.F, pose.v, -(lens.length + cam.barrel + cam.length))];
function segDist(p1, q1, p2, q2) {
  const d1 = add(q1, p1, -1), d2 = add(q2, p2, -1), r = add(p1, p2, -1);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b;
  let s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
  let t = (b * s + f) / e;
  if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
  return Math.hypot(...add(add(p1, d1, s), add(p2, d2, t), -1));
}
const clash = (A, B) => segDist(...A.body, ...B.body) < CLEAR;

// One camera, placed: { slot, lens, aim, pose, view, body } or null if it can't be.
function place(pb, cat, cam, slot, lens, aim) {
  const pose = cameraPose(pb, slot, cam, lens, aim);
  if (!pose) return null;
  return { slot, cam, lens, aim, pose, view: viewInfo(pb, pose, cam, lens), body: bodyAxis(pose, cam, lens) };
}

// Aim points: a grid over the floor at a quarter of the reach.
function aimGrid(pb, n = 3) {
  const out = [], y = -pb.half[1] + pb.animal.reach / 4, m = pb.animal.inset * 3;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push([-pb.half[0] + m + ((2 * (pb.half[0] - m)) * i) / (n - 1), y, -pb.half[2] + m + ((2 * (pb.half[2] - m)) * j) / (n - 1)]);
  return out;
}
const clampAim = (pb, a) => [Math.max(-pb.half[0], Math.min(pb.half[0], a[0])), Math.max(-pb.half[1], Math.min(-pb.half[1] + pb.animal.reach, a[1])), Math.max(-pb.half[2], Math.min(pb.half[2], a[2]))];

// The best placement of n cameras of one model: greedy, then local search, with restarts.
// Returns { camera, cams: [placed], ...scoreViews detail } or null.
export function planModel(pb, catalogue, cam, n, { seed = 1, iterations = 400, restarts = 2, onStep } = {}) {
  const lenses = lensesFor(catalogue, cam);
  const slots = pb.slots.filter((s) => s.ok);
  if (!lenses.length || slots.length < n) return null;
  const rand = rng(seed);
  const aims = aimGrid(pb);
  const scoreOf = (cs) => (cs.some((a, i) => cs.some((b, j) => j > i && (a.slot === b.slot || clash(a, b)))) ? Infinity : scoreViews(pb, cs.map((c) => c.view)));
  const greedy = (first) => {
    const cs = [];
    for (let k = 0; k < n; k++) {
      let best = null, bs = Infinity;
      for (const slot of slots) {
        if (cs.some((c) => c.slot === slot)) continue;
        for (const lens of lenses) for (const aim of aims) {
          if (k === 0 && first && (slot !== first.slot)) continue;
          const c = place(pb, catalogue, cam, slot, lens, aim);
          if (!c) continue;
          const sc = scoreOf([...cs, c]);
          if (sc < bs) { bs = sc; best = c; }
        }
      }
      if (!best) return null;
      cs.push(best);
    }
    return cs;
  };
  const local = (cs) => {
    let cur = scoreOf(cs);
    const span = Math.max(pb.half[0], pb.half[2]);
    for (let it = 0; it < iterations; it++) {
      const i = Math.floor(rand() * cs.length), c = cs[i], r = rand();
      let slot = c.slot, lens = c.lens, aim = c.aim;
      if (r < 0.55) { const j = 0.35 * span * (1 - it / iterations) + 5; aim = clampAim(pb, [aim[0] + (rand() * 2 - 1) * j, aim[1] + (rand() * 2 - 1) * j * 0.5, aim[2] + (rand() * 2 - 1) * j]); }
      else if (r < 0.75) lens = lenses[Math.floor(rand() * lenses.length)];
      else slot = slots[Math.floor(rand() * slots.length)];
      if (slot !== c.slot && cs.some((d) => d.slot === slot)) continue;
      const d = place(pb, catalogue, cam, slot, lens, aim);
      if (!d) continue;
      const next = cs.slice(); next[i] = d;
      const sc = scoreOf(next);
      if (sc < cur) { cs = next; cur = sc; }
    }
    return cs;
  };
  let best = null, bs = Infinity;
  for (let r = 0; r <= restarts; r++) {
    let cs = r === 0 ? greedy() : greedy(slots[Math.floor(rand() * slots.length)]);
    if (!cs) continue;
    cs = local(cs);
    const sc = scoreOf(cs);
    if (sc < bs) { bs = sc; best = cs; }
    onStep?.(r + 1, restarts + 1);
  }
  if (!best || !isFinite(bs)) return null;
  return { camera: cam, cams: best, ...scoreViews(pb, best.map((c) => c.view), true) };
}

// The slots that hold the Camera module, in the walls cameras can look from (the ceiling and
// the side walls; one on the floor can't see the floor, see floorCameras).
export const cameraSlots = (pb) => pb.slots.filter((s) => s.type === CAMERA);
export const floorCameras = (box) => Object.entries(box.walls?.bottom || {}).filter(([, id]) => id === CAMERA).map(([k]) => k).concat((box.fill ?? 'blank') === CAMERA ? ['(the fill)'] : []);

// The best lens and aim for a camera in each of the given slots, for one camera model: each
// camera in turn (greedy), then small changes, from three starts. Two cameras closer than CLEAR
// cost CAP each (reported in clashes) rather than ruling the layout out, since the slots are
// yours. Returns { camera, cams, clashes: [[i, j]], ...scoreViews detail } or null.
export function planSlots(pb, catalogue, cam, slots, { seed = 1, iterations = 300, restarts = 2 } = {}) {
  const lenses = lensesFor(catalogue, cam);
  if (!lenses.length || !slots.length) return null;
  const rand = rng(seed), aims = aimGrid(pb, 4), span = Math.max(pb.half[0], pb.half[2]);
  const clashes = (cs) => { const out = []; cs.forEach((a, i) => cs.forEach((b, j) => { if (j > i && clash(a, b)) out.push([i, j]); })); return out; };
  const scoreOf = (cs) => scoreViews(pb, cs.map((c) => c.view)) + pb.cap * clashes(cs).length;
  // a camera that fits nowhere else looks straight out of its wall
  const straight = (slot) => add(slot.at, FACES.find((f) => f.name === slot.wall).N, -Math.min(...pb.half));
  const firstFit = (slot, lens) => place(pb, catalogue, cam, slot, lens, straight(slot));
  const best = (cs, slot, i) => {
    let b = null, bs = Infinity;
    for (const lens of lenses) for (const aim of aims) {
      const c = place(pb, catalogue, cam, slot, lens, aim);
      if (!c) continue;
      const next = cs.slice(); next[i] = c;
      const sc = scoreOf(next.filter(Boolean));
      if (sc < bs) { bs = sc; b = c; }
    }
    return b ?? firstFit(slot, lenses[0]);
  };
  const local = (cs) => {
    let cur = scoreOf(cs);
    for (let it = 0; it < iterations; it++) {
      const i = Math.floor(rand() * cs.length), c = cs[i], r = rand();
      let lens = c.lens, aim = c.aim;
      if (r < 0.6) { const j = 0.35 * span * (1 - it / iterations) + 5; aim = clampAim(pb, [aim[0] + (rand() * 2 - 1) * j, aim[1] + (rand() * 2 - 1) * j * 0.5, aim[2] + (rand() * 2 - 1) * j]); }
      else if (r < 0.8) lens = lenses[Math.floor(rand() * lenses.length)];
      else aim = aims[Math.floor(rand() * aims.length)];
      const d = place(pb, catalogue, cam, c.slot, lens, aim);
      if (!d) continue;
      const next = cs.slice(); next[i] = d;
      const sc = scoreOf(next);
      if (sc < cur) { cs = next; cur = sc; }
    }
    return cs;
  };
  let top = null, ts = Infinity;
  for (let r = 0; r <= restarts; r++) {
    let cs = [];
    if (r === 0) slots.forEach((slot, i) => { cs[i] = best(cs, slot, i); });
    else cs = slots.map((slot) => place(pb, catalogue, cam, slot, lenses[Math.floor(rand() * lenses.length)], aims[Math.floor(rand() * aims.length)]) ?? firstFit(slot, lenses[0]));
    if (cs.some((c) => !c)) continue;
    cs = local(cs);
    const sc = scoreOf(cs);
    if (sc < ts) { ts = sc; top = cs; }
  }
  if (!top) return null;
  return { camera: cam, cams: top, clashes: clashes(top), ...scoreViews(pb, top.map((c) => c.view), true) };
}

// Every camera model's best (fastest to slowest model), and the best of them.
export function plan(pb, catalogue, n, opts = {}) {
  const results = [];
  for (const cam of catalogue.cameras) if (cam.fps >= (catalogue.minFps ?? 0)) { const r = planModel(pb, catalogue, cam, n, opts); if (r) results.push(r); }
  results.sort((a, b) => a.score - b.score);
  return { best: results[0] ?? null, results };
}

// Focus distance and the f-number for depth of field over what a camera sees (a circle of
// confusion of two pixels), from the lens front.
export function focusOf(pb, c, cam) {
  const ds = [];
  c.view.forEach((m, i) => { if (m) ds.push(dot(add(pb.pts[i].p, c.pose.F, -1), c.pose.v)); });
  if (!ds.length) return null;
  const near = Math.min(...ds), far = Math.max(...ds), coc = (2 * cam.pixel) / 1000, f = c.lens.f;
  const H = 2 / (1 / near - 1 / far); // hyperfocal-like distance needed
  return { near, far, focus: 2 / (1 / near + 1 / far), fNumber: Math.max(c.lens.fNumber, (f * f) / (H * coc)) };
}

// A box file's cameras entry, from a plan: { model, mounts: [{ wall, slot, lens, aim }] }.
export const cameraEntry = (r) => ({ model: r.camera.id, mounts: r.cams.map((c) => ({ wall: c.slot.wall, slot: c.slot.key, lens: c.lens.id, aim: c.aim.map((x) => +x.toFixed(1)) })) });

// The cameras a box file places, posed: [{ mount, slot, cam, lens, pose, placed }] (skipping any
// that don't fit, with the reason in problems).
export function placedCameras(pb, catalogue, entry) {
  const out = [], problems = [];
  if (!entry) return { out, problems };
  const cam = catalogue.cameras.find((c) => c.id === entry.model);
  if (!cam) { problems.push(`no camera ${entry.model} in cameras.json`); return { out, problems }; }
  for (const m of entry.mounts || []) {
    const slot = pb.slots.find((s) => s.wall === m.wall && s.key === m.slot), lens = catalogue.lenses.find((l) => l.id === m.lens);
    if (!slot || !lens) { problems.push(`camera on ${m.wall} ${m.slot}: ${!slot ? 'no such slot' : `no lens ${m.lens}`}`); continue; }
    const c = place(pb, catalogue, cam, slot, lens, m.aim);
    if (!c) { problems.push(`camera on ${m.wall} ${m.slot}: too tilted (more than ${MAX_TILT}°)`); continue; }
    out.push({ mount: m, ...c });
  }
  return { out, problems };
}

/* ------------------------------------------------------------------ the printed cradle */

// The cradle in the section through the camera's axis and its bottom, in 2D: a out along the
// axis from the lens front, o from the axis toward the camera's bottom; the plate (a rectangle,
// as wide as the camera) and the web (a convex polygon, ww wide), both centred across.
// The plate lies under the camera's bottom face, screwed through its three M3 holes (2 mm
// standoffs clear the lens, which is wider than the camera); the web runs from the plate down to
// the module's outer plate, landing on its disc beyond the opening on the bottom's side (the
// side away from the wall, so the camera never leans over it).
function cradleSection(pb, catalogue, placed) {
  const { pose, cam, lens } = placed;
  const { F, v, yc, N, A0 } = pose;
  const half = catalogue.case.width / 2, aCF = lens.length + cam.barrel, aCB = aCF + cam.length;
  // the web keeps 1 mm off the lens; under a lens wider than the camera the plate is thicker, to meet it
  const o0 = half + CRADLE.stand, oi = Math.max(o0, lens.diameter / 2 + 1), o1 = Math.max(o0 + CRADLE.plate, oi + 2), depth = 3 * pb.T;
  const t = norm(add(yc, N, -dot(yc, N)));
  const ww = Math.min(CRADLE.web, 0.6 * pb.disc), rMax = Math.sqrt(pb.disc ** 2 - (ww / 2) ** 2) - 0.3, rMin = pb.hole + 0.5;
  const land = [rMin, rMax].flatMap((r) => [depth - 1, depth].map((hz) => { const d = add(add(add(A0, N, hz), t, r), F, -1); return [-dot(d, v), dot(d, yc)]; }));
  const plate = [[aCF, o0], [aCB, o0], [aCB, o1], [aCF, o1]];
  // a foot on the disc, up to the lens's radius (on 3 mm sheet the disc is narrower than the
  // lens), and an arm from it to the plate, clear of the lens
  const aFoot = Math.max(...land.map((q) => q[0]));
  const foot = hull2([...land, [aFoot, oi], [aFoot, oi + 3]]);
  const web = hull2([[aFoot, oi], [aFoot, oi + 3], [aCF, oi], [aCB, oi], [aCB, o1], [aCF, o1]]);
  return { half, aCF, aCB, plate, web, foot, ww };
}

// The pieces that hold one camera, and the camera and lens themselves, as extrusions in the
// module's frame (the slot's centre on the wall's axis, z along the wall's normal from the box's
// centre, turned back by the module's quarter turns): [{ name, material, loops, depth,
// translation, rotation }]. They are children of the module, so they turn with it as it locks.
export function cradleParts(pb, catalogue, placed, turns = 0) {
  const { pose, cam, lens, slot } = placed;
  const f = FACES.find((g) => g.name === slot.wall);
  const q = ((turns % 4) + 4) % 4, rot = ([x, y, z]) => { for (let i = 0; i < q; i++) [x, y] = [y, -x]; return [x, y, z]; };
  const M = (p) => rot(toWall(f, p)), Pt = (p) => { const w = toWall(f, p); return rot([w[0] - slot.x, w[1] - slot.y, w[2]]); };
  const { F, v, xc, yc } = pose;
  const sec = cradleSection(pb, catalogue, placed);
  const frame = (origin, X, Y, Z) => ({ translation: Pt(origin), rotation: quat(M(X), M(Y), M(Z)) });
  const circle = (r, n = 48) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
  const out = scl(v, -1), yy = cross(out, xc); // the lens and camera: X = xc, Y = (-v) × xc, Z = -v
  const half = sec.half;
  return [
    { name: `lens ${lens.name}`, material: 'middle', loops: [circle(lens.diameter / 2)], depth: lens.length, ...frame(F, xc, yy, out) },
    { name: 'lens holder', material: 'metal', loops: [circle(Math.min(half - 1.5, 13))], depth: cam.barrel, ...frame(add(F, v, -lens.length), xc, yy, out) },
    { name: `camera ${cam.name}`, material: 'metal', loops: [[[-half, -half], [half, -half], [half, half], [-half, half]]], depth: cam.length, ...frame(add(F, v, -sec.aCF), xc, yy, out) },
    // the cradle, extruded across: X = -v (a), Y = yc (o), Z = xc
    { name: 'camera cradle plate', material: 'printed', loops: [G.soften(sec.plate, false, PRINT_RADIUS)], depth: 2 * half, ...frame(add(F, xc, -half), out, yc, xc), printed: true },
    { name: 'camera cradle arm', material: 'printed', loops: [G.soften(sec.web, false, PRINT_RADIUS)], depth: sec.ww, ...frame(add(F, xc, -sec.ww / 2), out, yc, xc), printed: true },
    { name: 'camera cradle foot', material: 'printed', loops: [G.soften(sec.foot, false, PRINT_RADIUS)], depth: sec.ww, ...frame(add(F, xc, -sec.ww / 2), out, yc, xc), printed: true },
  ];
}

const inPoly = (poly, [x, y]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };

// The cradle's checks: the share of the camera's views its web or plate would block (each ray
// sampled from the pupil to the inner face), and whether either cuts into the lens.
export function cradleCheck(pb, catalogue, placed) {
  const { pose, lens } = placed, { F, v, xc, yc, A0, N, C } = pose;
  const sec = cradleSection(pb, catalogue, placed);
  const inside = (p) => {
    const d = add(p, F, -1), a = -dot(d, v), o = dot(d, yc), x = Math.abs(dot(d, xc));
    return (x < sec.ww / 2 && (inPoly(sec.web, [a, o]) || inPoly(sec.foot, [a, o]))) || (x < sec.half && inPoly(sec.plate, [a, o]));
  };
  let n = 0, hit = 0;
  placed.view.forEach((m, i) => {
    if (!m) return;
    n++;
    const d = add(pb.pts[i].p, C, -1), cz = dot(add(C, A0, -1), N), dz = dot(d, N), end = dz < 0 ? Math.min(1, -cz / dz) : 1;
    for (let k = 1; k <= 40; k++) if (inside(add(C, d, (end * k) / 40))) { hit++; break; }
  });
  let lensHit = false;
  for (let a = 0; a <= lens.length && !lensHit; a += 2) for (let i = 0; i < 24; i++) {
    const q = (i / 24) * 2 * Math.PI, p = add(add(add(F, v, -a), xc, (lens.diameter / 2 - 0.2) * Math.cos(q)), yc, (lens.diameter / 2 - 0.2) * Math.sin(q));
    if (inside(p)) { lensHit = true; break; }
  }
  return { blocked: n ? hit / n : 0, lensHit };
}

// The convex hull of 2D points, counter-clockwise.
function hull2(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// The quaternion [x, y, z, w] of the rotation whose columns are X, Y, Z.
function quat(X, Y, Z) {
  const [a, b, c] = [X[0], Y[0], Z[0]], [d, e, f] = [X[1], Y[1], Z[1]], [g, h, i] = [X[2], Y[2], Z[2]];
  const tr = a + e + i;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); return [(h - f) * s, (c - g) * s, (d - b) * s, 0.25 / s]; }
  if (a > e && a > i) { const s = 2 * Math.sqrt(1 + a - e - i); return [0.25 * s, (b + d) / s, (c + g) / s, (h - f) / s]; }
  if (e > i) { const s = 2 * Math.sqrt(1 + e - a - i); return [(b + d) / s, 0.25 * s, (f + h) / s, (c - g) / s]; }
  const s = 2 * Math.sqrt(1 + i - a - e); return [(c + g) / s, (f + h) / s, 0.25 * s, (d - b) / s];
}

/* ------------------------------------------------------------------ the part to print */

// One camera's printed part, in its module's frame with the inner face at z = 0 (print it face
// down): the module's face, spring and outer plates (one piece, as if glued) and its cradle.
// Solids overlap where they join; slicers merge them. Returns { solids, placed } or null.
export function mountSolids({ template, fasteners, modules, box, catalogue }, wall, key) {
  const pb = plannerBox({ template, fasteners, modules, box });
  const placed = placedCameras(pb, catalogue, box.cameras).out.find((c) => c.slot.wall === wall && c.slot.key === key);
  if (!placed) return null;
  const mod = modules[CAMERA], s = placed.slot;
  const k = (G.moduleTurn(mod, wall, s.x, s.y) + G.slotTurnOf(box, wall, key) / 90) % 4;
  const solids = G.moduleParts(template, mod, pb.ctx).map((p) => ({ name: p.name, loops: [G.toPolygon(p.outline, 0.02), ...p.holes.map((h) => G.toPolygon(h, 0.02))], depth: pb.T, translation: [0, 0, p.z], rotation: [0, 0, 0, 1] }));
  for (const p of cradleParts(pb, catalogue, placed, k).filter((q) => q.printed)) solids.push({ ...p, translation: [p.translation[0], p.translation[1], p.translation[2] - s.h] });
  return { solids, placed };
}

const qrot = ([x, y, z, w], [px, py, pz]) => { // rotate a point by a unit quaternion
  const tx = 2 * (y * pz - z * py), ty = 2 * (z * px - x * pz), tz = 2 * (x * py - y * px);
  return [px + w * tx + (y * tz - z * ty), py + w * ty + (z * tx - x * tz), pz + w * tz + (x * ty - y * tx)];
};
// Solids as a binary STL (an ArrayBuffer), in mm. triangulate: as lib/extrude.js takes it.
export function stlOf(solids, triangulate, extrudeArrays) {
  const tris = [];
  for (const s of solids) {
    const { position, index } = extrudeArrays(s.loops, s.depth, triangulate);
    const at = (i) => add(qrot(s.rotation, [position[3 * i], position[3 * i + 1], position[3 * i + 2]]), s.translation);
    for (let i = 0; i < index.length; i += 3) tris.push([at(index[i]), at(index[i + 1]), at(index[i + 2])]);
  }
  const buf = new ArrayBuffer(84 + 50 * tris.length), dv = new DataView(buf);
  const head = 'mbb camera mount, mm';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, tris.length, true);
  tris.forEach(([a, b, c], i) => {
    const o = 84 + 50 * i, n = norm(cross(add(b, a, -1), add(c, a, -1)));
    [n, a, b, c].forEach((v, j) => v.forEach((x, k) => dv.setFloat32(o + 12 * j + 4 * k, x, true)));
  });
  return buf;
}
