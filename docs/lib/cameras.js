// The camera planner: where to put N Blackfly S cameras on a v3 box, with which lens and how
// tilted, for markerless 3D pose estimation of one animal on the floor; and the printed
// cradle that holds each one. Shared by the box editor (its Cameras panel) and the build
// (lib/assembly.js draws the cameras a box file places). No dependencies. Units are mm.
//
// The model, kept simple on purpose:
// - Each camera is a pinhole at its lens's entrance pupil, taken PUPIL mm behind the lens's
//   front (the makers don't give it). Distortion is ignored.
// - It sees a point if the point projects onto the sensor and inside the lens's image circle,
//   and if the ray passes through the camera module's opening (a cylinder through the wall, so a
//   tilted camera sees less).
// - Its lens is focused once, no nearer than its minimum object distance, and closed to MAX_F at
//   most. A point out of focus is still seen, but blurred: half its blur circle adds to the pixel
//   (in quadrature), so it is placed less well; past MAX_BLUR pixels it doesn't count. This is
//   what limits a ceiling camera on a rearing animal, close under it. Diffraction is ignored.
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
export const MAX_F = 8;                         // the smallest aperture used (light, and diffraction)
export const MAX_BLUR = 10;                     // a blur circle wider than this many pixels isn't seen
export const NEAREST = 30;                      // nor a point nearer the lens front than this, mm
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
  // each plate's inscribed radius about its centre: face, spring, outer (where a bore may go)
  const segD = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(q[0] - a[0] - u * dx, q[1] - a[1] - u * dy); };
  const plates = G.moduleParts(template, modules[CAMERA], ctx).slice(0, 3).map((p) => { const o = G.toPolygon(p.outline, 0.05); let m = Infinity; for (let i = 0; i < o.length; i++) m = Math.min(m, segD([0, 0], o[i], o[(i + 1) % o.length])); return m; });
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
  // (kept under the ceiling of a low box)
  const pts = [], n = 7, m = animal.inset;
  const heights = animal.heights.map((y) => Math.min(y, 2 * half[1] - m));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) heights.forEach((y, hi) => {
    const x = -half[0] + m + ((2 * (half[0] - m)) * i) / (n - 1), z = -half[2] + m + ((2 * (half[2] - m)) * j) / (n - 1);
    pts.push({ p: [x, -half[1] + y, z], w: animal.weights[hi], level: hi });
  });
  return { ctx, T, P, k, size, half, animal, hole, disc, plates, slots, pts, heights, cap: CAP * (animal === ANIMALS.mouse ? 0.5 : 1) };
}

// Where a camera is and where it looks, from its slot, lens and aim point (box frame):
// { F (lens front centre), C (pupil), v (looking), xc, yc (image right and down = the camera's
// bottom), tilt (deg), s (how far the lens front stands out from the inner face, along the axis;
// negative: in the box), N, S0 (the slot's centre on the inner face), A0 (where the axis crosses
// the inner face), mode, rb } in the box frame, or null if the camera can't sit there.
// Two ways to hold it (mode):
// - 'bore': the printed module's opening is a bore along the camera's axis, as wide as the lens
//   and 0.8 mm more (rb), crossing the module's mid-plane at its centre, wherever that fits in
//   the face, spring and outer plates (each keeping BORE_WEB). Out of reach, the lens reaches into
//   the box until its pupil is at the inner face, so the opening crops nothing.
// - 'hole': else, a straight opening (the module file's, Ø44 on the rat box), with the lens
//   outside it, or as far into it as it goes at that tilt; the opening crops the view.
const sCache = new Map();
const BORE_WEB = 1.2;
export function cameraPose(pb, slot, cam, lens, aim) {
  const f = FACES.find((g) => g.name === slot.wall), N = f.N, T = pb.T, depth = 3 * T;
  const frameOf = (from) => {
    const v = norm(add(aim, from, -1)), cosT = -dot(v, N);
    if (cosT < Math.cos(MAX_TILT * D2R) - 1e-9) return null;
    const tilt = Math.acos(Math.min(1, cosT)) / D2R, sn = Math.sin(tilt * D2R), cs = Math.cos(tilt * D2R);
    // the camera's bottom: across the axis, away from the wall (toward where it looks)
    let up = add(v, N, cosT); // the in-plane part of v: the tilt direction t (times sin θ)
    if (Math.hypot(...up) < 1e-6) up = toBox(f, [1, 0, 0]);
    const t = norm(up), b = add(scl(N, sn), t, cs), yc = norm(add(b, v, -dot(b, v)));
    return { v, tilt, t, yc, xc: cross(yc, v), sn, cs };
  };
  const half = 14.5, L = lens.length, rb = lens.diameter / 2 + 0.8;
  const bodyOut = (F, fr) => { // the camera's body clear of the module's outer face
    let zmin = Infinity;
    for (const a of [L + cam.barrel, L + cam.barrel + cam.length]) for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) zmin = Math.min(zmin, dot(add(add(add(F, fr.v, -a), fr.xc, u * half), fr.yc, w * half), N) - dot(slot.at, N));
    return zmin - (depth + 0.5);
  };
  // the bore, if it fits: its section in each plate stays inside that plate's outline
  const mid = add(slot.at, N, depth / 2), fb = frameOf(mid);
  if (fb) {
    const tn = Math.tan(fb.tilt * D2R), ext = (z) => Math.abs(depth / 2 - z) * tn + rb / fb.cs;
    const fitsBore = pb.plates.every((r, i) => Math.max(ext(i * T), ext((i + 1) * T)) <= r - BORE_WEB);
    if (fitsBore) {
      const A0 = add(mid, fb.v, depth / 2 / fb.cs); // where the axis meets the inner face
      let F = add(A0, fb.v, PUPIL), s = -PUPIL;
      const short = bodyOut(F, fb);
      if (short < 0) { F = add(F, fb.v, short / fb.cs); s -= short / fb.cs; }
      return { F, C: add(F, fb.v, -PUPIL), v: fb.v, xc: fb.xc, yc: fb.yc, tilt: fb.tilt, s, N, S0: slot.at, A0, mode: 'bore', rb, t: fb.t };
    }
  }
  const fr = frameOf(slot.at);
  if (!fr) return null;
  // the straight opening: how far the lens front must stand out so the lens stays in it (bisection, cached by tilt)
  const ck = `${lens.id}|${cam.id}|${pb.T}|${pb.hole}|${Math.round(fr.tilt * 4)}`;
  let s = sCache.get(ck);
  if (s === undefined) {
    const th = (Math.round(fr.tilt * 4) / 4) * D2R;
    // in the wall's frame with the opening's centre at the origin: v = (sin, 0, -cos), x' = (0,1,0), y' = (cos, 0, sin)
    const vv = [Math.sin(th), 0, -Math.cos(th)], ax = [0, 1, 0], ay = [Math.cos(th), 0, Math.sin(th)];
    const ring = (s0, a, r, n = 24) => Array.from({ length: n }, (_, i) => { const q = (i / n) * 2 * Math.PI; return add(add(scl(vv, -(s0 + a)), ax, r * Math.cos(q)), ay, r * Math.sin(q)); });
    const fits = (s0) => {
      const round = [];
      for (let a = 0; a <= L; a += Math.min(3, L)) round.push(...ring(s0, a, lens.diameter / 2));
      for (let a = L; a <= L + cam.barrel; a += 2) round.push(...ring(s0, a, Math.min(half - 1.5, 13)));
      for (const p of round) if (p[2] > -0.5 && p[2] < depth + 0.5 && Math.hypot(p[0], p[1]) > pb.hole - 0.8) return false; // into the module
      for (const a of [L + cam.barrel, L + cam.barrel + cam.length]) for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        if (add(add(scl(vv, -(s0 + a)), ax, u * half), ay, w * half)[2] < depth + 0.5) return false; // the body clear of the module
      }
      return true;
    };
    if (fits(-PUPIL)) s = -PUPIL;
    else if (!fits(160)) s = null;
    else { let lo = -PUPIL, hi = 160; for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; } s = hi; }
    sCache.set(ck, s);
  }
  if (s == null) return null;
  const F = add(slot.at, fr.v, -s);
  return { F, C: add(F, fr.v, -PUPIL), v: fr.v, xc: fr.xc, yc: fr.yc, tilt: fr.tilt, s, N, S0: slot.at, A0: slot.at, mode: 'hole', rb: pb.hole, t: fr.t };
}

// A camera's bore, as each plate's hole: the hull of the bore's sections at the plate's two
// faces, in the slot's frame (x along the wall's U, y along W, from the slot's centre), turned
// back by the module's quarter turns. null for a straight opening.
export function boreHoles(pb, placed, turns = 0) {
  const { pose, slot } = placed;
  if (pose.mode !== 'bore') return null;
  const f = FACES.find((g) => g.name === slot.wall), T = pb.T, depth = 3 * T;
  const tw = toWall(f, pose.t), t2 = norm([tw[0], tw[1], 0]), n2 = [-t2[1], t2[0], 0];
  const tn = Math.tan(pose.tilt * D2R), cs = Math.cos(pose.tilt * D2R);
  const q = ((turns % 4) + 4) % 4, rot = ([x, y]) => { for (let i = 0; i < q; i++) [x, y] = [y, -x]; return [x, y]; };
  const section = (z) => Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI, off = (depth / 2 - z) * tn; // the axis moves toward t going into the box
    return rot([t2[0] * (off + (pose.rb / cs) * Math.cos(a)) + n2[0] * pose.rb * Math.sin(a), t2[1] * (off + (pose.rb / cs) * Math.cos(a)) + n2[1] * pose.rb * Math.sin(a)]);
  });
  return [0, 1, 2].map((i) => hull2([...section(i * T), ...section((i + 1) * T)]).map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]));
}

// The module file for one camera's mount: the Camera module with its opening replaced by the
// camera's bore (in the module's frame; already at the box's scale), or as it is.
export function mountModule(pb, modules, placed, turns = 0) {
  const mod = modules[CAMERA], holes = boreHoles(pb, placed, turns);
  if (!holes) return mod;
  const pieces = {};
  ['face', 'spring', 'outer'].forEach((id, i) => { pieces[id] = { ...mod.pieces[id], features: [{ type: 'polygon', points: holes[i], scale: false }] }; });
  return { ...mod, pieces };
}

// What one camera adds at each point: the 6 numbers of JᵀJ (pixels²/mm²), or null where it doesn't see.
// focus: the camera's own (view.focus), to look at other points with it; else it is chosen for
// these points, and returned as the array's `focus`.
export function viewInfo(pb, pose, cam, lens, focus = null) {
  const S = sensorOf(cam), rc = lens.imageCircle / 2, n = pb.pts.length;
  const pe = Math.max(cam.pixel, lens.minPixel ?? 0) / 1000; // the finer of pixel and lens, mm
  const out = new Array(n).fill(null);
  const { C, v, xc, yc, N, A0 } = pose, d0 = 3 * pb.T, a = pb.hole, bore = pose.mode === 'bore';
  const cz = dot(add(C, A0, -1), N); // pupil's height over the inner face (> 0: outside)
  const seen = []; // [point, distance from the lens front along the axis, xu, yu]
  for (let i = 0; i < n; i++) {
    const X = pb.pts[i].p, d = add(X, C, -1), z = dot(d, v);
    if (z - PUPIL < NEAREST) continue;
    const xu = dot(d, xc) / z, yu = dot(d, yc) / z, u = lens.f * xu, w = lens.f * yu;
    if (Math.abs(u) > S.w / 2 || Math.abs(w) > S.h / 2 || Math.hypot(u, w) > rc) continue;
    // through the opening: at the outer face (height d0) and the inner face (0)
    const dz = dot(d, N); // < 0: toward the box
    let blocked = false;
    if (bore) { // within the bore where the ray leaves it, at the inner face
      if (cz > 1e-6) { const tt = -cz / dz, q = add(add(C, d, tt), C, -1); if (Math.hypot(...add(q, v, -dot(q, v))) > pose.rb) blocked = true; }
    } else for (const hz of [d0, 0]) {
      if (cz <= hz) continue; // the pupil is already below this plane (lens inside the module)
      const tt = (hz - cz) / dz, q = add(add(C, d, tt), A0, -1), rr = add(q, N, -dot(q, N));
      if (Math.hypot(...rr) > a) { blocked = true; break; }
    }
    if (!blocked) seen.push([i, z - PUPIL, xu, yu]);
  }
  out.focus = focus ?? (seen.length ? focusFor(cam, lens, seen.map(([i, q]) => [q, pb.pts[i].w])) : null);
  for (const [i, q, xu, yu] of seen) {
    const blur = blurAt(lens, out.focus, q);
    if (blur > (MAX_BLUR * cam.pixel) / 1000) continue;
    const kk = lens.f / (Math.hypot(pe, blur / 2) * (q + PUPIL));
    const ja = scl(add(xc, v, -xu), kk), jb = scl(add(yc, v, -yu), kk);
    out[i] = [ja[0] * ja[0] + jb[0] * jb[0], ja[0] * ja[1] + jb[0] * jb[1], ja[0] * ja[2] + jb[0] * jb[2], ja[1] * ja[1] + jb[1] * jb[1], ja[1] * ja[2] + jb[1] * jb[2], ja[2] * ja[2] + jb[2] * jb[2]];
  }
  return out;
}

// A point's blur circle on the sensor, mm: at distance q from the lens front, focused at focus.at.
const blurAt = (lens, focus, q) => ((lens.f * lens.f) / (focus.fNumber * focus.at)) * (Math.abs(q - focus.at) / q);

// Where to focus a lens, and how far to close it, for points at [distance, weight]: the distance
// (of a few between the nearest and the farthest, no nearer than the lens focuses) at which they
// lose the least to blur, at MAX_F; then the widest aperture that keeps them all within two
// pixels of blur, or MAX_F. { at, fNumber, near, far (sharp from, to), lo, hi (seen from, to) }.
function focusFor(cam, lens, ds) {
  let lo = Infinity, hi = 0;
  for (const [q] of ds) { if (q < lo) lo = q; if (q > hi) hi = q; }
  const f2 = lens.f * lens.f, p = cam.pixel / 1000, coc = 2 * p;
  let at = null, bl = Infinity;
  for (let k = 0; k <= 6; k++) {
    const s = Math.max(lens.mod, 1 / (1 / hi + (k / 6) * (1 / lo - 1 / hi)));
    if (s === at) continue;
    let l = 0;
    for (const [q, w] of ds) { const b = ((f2 / (MAX_F * s)) * Math.abs(q - s)) / q / 2 / p; l += w * Math.sqrt(1 + b * b); }
    if (l < bl) { bl = l; at = s; }
  }
  const need = Math.max(...[lo, hi].map((q) => (f2 * Math.abs(q - at)) / (at * q * coc)));
  const fNumber = Math.max(lens.fNumber, Math.min(MAX_F, need)), H = f2 / (fNumber * coc);
  return { at, fNumber, near: (H * at) / (H + at), far: H > at ? (H * at) / (H - at) : Infinity, lo, hi };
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
  // the same by height over the floor
  const levels = (pb.heights ?? []).map((height, l) => {
    const q = per.filter((_, i) => pb.pts[i].level === l), two = q.filter((x) => x.views >= 2), ok = two.filter((x) => x.all < cap);
    return { height, seen2: two.length / q.length, seen3: q.filter((x) => x.views >= 3).length / q.length, mean: ok.length ? ok.reduce((t, x) => t + x.all, 0) / ok.length : null };
  });
  return { score, per, levels, seen2: seen2 / wAll, seen3: seen3 / wAll, mean, p95: errs.length ? errs[Math.min(errs.length - 1, Math.floor(0.95 * errs.length))] : null };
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
export function planSlots(pb, catalogue, cam, slots, { seed = 1, iterations = 300, restarts = 2, symmetric = true } = {}) {
  const lenses = lensesFor(catalogue, cam);
  if (!lenses.length || !slots.length) return null;
  const rand = rng(seed), aims = aimGrid(pb, 4), span = Math.max(pb.half[0], pb.half[2]);
  const clashes = (cs) => { const out = []; cs.forEach((a, i) => cs.forEach((b, j) => { if (j > i && clash(a, b)) out.push([i, j]); })); return out; };
  const scoreOf = (cs) => scoreViews(pb, cs.map((c) => c.view)) + pb.cap * clashes(cs).length;
  // Cameras the box's symmetries map onto each other are one group, mounted the same way: one
  // lens, one tilt, aims mapped by the symmetry. The group's first camera stands for it.
  const groups = symmetric ? slotGroups(pb, slots) : slots.map((_, i) => ({ rep: i, members: [{ i, g: ID }], stab: [ID] }));
  const repAim = (gr, a) => { const m = gr.stab.map((h) => h(a)); return clampAim(pb, [0, 1, 2].map((k) => m.reduce((t, q) => t + q[k], 0) / m.length)); };
  // a group's cameras from its lens and aim, or null if any doesn't fit
  const expand = (gr, lens, aim) => {
    const a = repAim(gr, aim), out = [];
    for (const { i, g } of gr.members) { const c = place(pb, catalogue, cam, slots[i], lens, g(a)); if (!c) return null; out.push([i, c]); }
    return out;
  };
  const straight = (slot) => add(slot.at, FACES.find((f) => f.name === slot.wall).N, -Math.min(...pb.half));
  // a camera that fits nowhere else looks straight out of its wall
  const fallback = (gr) => { for (const lens of lenses) { const e = expand(gr, lens, straight(slots[gr.rep])); if (e) return { lens, aim: straight(slots[gr.rep]), e }; } return null; };
  const camsOf = (st) => { const cs = []; st.forEach((x) => x && x.e.forEach(([i, c]) => { cs[i] = c; })); return cs; };
  const scoreSt = (st) => scoreOf(camsOf(st).filter(Boolean));
  const best = (st, gi) => {
    let b = null, bs = Infinity;
    for (const lens of lenses) for (const aim of aims) {
      const e = expand(groups[gi], lens, aim);
      if (!e) continue;
      const next = st.slice(); next[gi] = { lens, aim, e };
      const sc = scoreSt(next);
      if (sc < bs) { bs = sc; b = next[gi]; }
    }
    return b ?? fallback(groups[gi]);
  };
  const local = (st) => {
    let cur = scoreSt(st);
    for (let it = 0; it < iterations; it++) {
      const gi = Math.floor(rand() * st.length), x = st[gi], r = rand();
      let lens = x.lens, aim = x.aim;
      if (r < 0.6) { const j = 0.35 * span * (1 - it / iterations) + 5; aim = clampAim(pb, [aim[0] + (rand() * 2 - 1) * j, aim[1] + (rand() * 2 - 1) * j * 0.5, aim[2] + (rand() * 2 - 1) * j]); }
      else if (r < 0.8) lens = lenses[Math.floor(rand() * lenses.length)];
      else aim = aims[Math.floor(rand() * aims.length)];
      const e = expand(groups[gi], lens, aim);
      if (!e) continue;
      const next = st.slice(); next[gi] = { lens, aim, e };
      const sc = scoreSt(next);
      if (sc < cur) { st = next; cur = sc; }
    }
    return st;
  };
  let top = null, ts = Infinity;
  for (let r = 0; r <= restarts; r++) {
    let st = [];
    if (r === 0) groups.forEach((_, gi) => { st[gi] = best(st, gi); });
    else st = groups.map((gr) => { const lens = lenses[Math.floor(rand() * lenses.length)], aim = aims[Math.floor(rand() * aims.length)], e = expand(gr, lens, aim); return e ? { lens, aim, e } : fallback(gr); });
    if (st.some((x) => !x)) continue;
    st = local(st);
    const sc = scoreSt(st);
    if (sc < ts) { ts = sc; top = st; }
  }
  if (!top) return null;
  const cams = camsOf(top);
  return { camera: cam, cams, groups: groups.map((gr) => gr.members.map((m) => m.i)), clashes: clashes(cams), ...scoreViews(pb, cams.map((c) => c.view), true) };
}

// The box's symmetries (mirrors across its middle, and turns and diagonal mirrors when it is
// square) that map the given camera slots onto themselves, and the groups of slots they map
// onto each other: [{ rep, members: [{ i, g }] (g takes rep's frame to i's), stab (those that
// keep rep where it is) }]. Points are in the box frame, y up.
const ID = (p) => p;
// The same, as lists of indexes into slots.
export const symmetryGroups = (pb, slots) => slotGroups(pb, slots).map((g) => g.members.map((m) => m.i));
function slotGroups(pb, slots) {
  const sq = Math.abs(pb.half[0] - pb.half[2]) < 0.5;
  const maps = [[1, 0, 0, 1], [-1, 0, 0, 1], [1, 0, 0, -1], [-1, 0, 0, -1]];
  if (sq) maps.push([0, 1, 1, 0], [0, -1, 1, 0], [0, 1, -1, 0], [0, -1, -1, 0]);
  const fn = ([a, b, c, d]) => (p) => [a * p[0] + b * p[2], p[1], c * p[0] + d * p[2]];
  const find = (q) => slots.findIndex((s) => Math.hypot(s.at[0] - q[0], s.at[1] - q[1], s.at[2] - q[2]) < 1);
  // those that keep the set of camera slots
  const syms = maps.map((m) => { const g = fn(m), perm = slots.map((s) => find(g(s.at))); return { g, perm }; }).filter((x) => x.perm.every((j) => j >= 0));
  const seen = new Set(), groups = [];
  slots.forEach((_, i) => {
    if (seen.has(i)) return;
    const members = [], stab = [];
    for (const { g, perm } of syms) {
      const j = perm[i];
      if (j === i) stab.push(g);
      if (!members.some((m) => m.i === j)) members.push({ i: j, g });
      seen.add(j);
    }
    members.sort((a, b) => (a.i === i ? -1 : b.i === i ? 1 : a.i - b.i));
    groups.push({ rep: i, members, stab });
  });
  return groups;
}

// Every camera model's best (fastest to slowest model), and the best of them.
export function plan(pb, catalogue, n, opts = {}) {
  const results = [];
  for (const cam of catalogue.cameras) if (cam.fps >= (catalogue.minFps ?? 0)) { const r = planModel(pb, catalogue, cam, n, opts); if (r) results.push(r); }
  results.sort((a, b) => a.score - b.score);
  return { best: results[0] ?? null, results };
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
  const { F, v, yc, N } = pose, A0 = pose.S0;
  const half = catalogue.case.width / 2, aCF = lens.length + cam.barrel, aCB = aCF + cam.length;
  // the web keeps 1 mm off the lens; under a lens wider than the camera the plate is thicker, to meet it
  const o0 = half + CRADLE.stand, oi = Math.max(o0, lens.diameter / 2 + 1), o1 = Math.max(o0 + CRADLE.plate, oi + 2), depth = 3 * pb.T;
  const t = norm(add(yc, N, -dot(yc, N)));
  // past the opening on that side, at the outer face: the bore's far edge there, or the hole's
  const ww = Math.min(CRADLE.web, 0.6 * pb.disc), rMax = Math.sqrt(pb.disc ** 2 - (ww / 2) ** 2) - 0.3;
  const rMin = (pose.mode === 'bore' ? pose.rb / Math.cos(pose.tilt * D2R) - (depth / 2) * Math.tan(pose.tilt * D2R) : pb.hole) + 0.5;
  // the foot sinks 2.5 mm into the module it is printed with (thick enough to round, untilted)
  const land = [rMin, rMax].flatMap((r) => [depth - 2.5, depth].map((hz) => { const d = add(add(add(A0, N, hz), t, r), F, -1); return [-dot(d, v), dot(d, yc)]; }));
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
  const solids = G.moduleParts(template, mountModule(pb, modules, placed, k), pb.ctx).map((p) => ({ name: p.name, loops: [G.toPolygon(p.outline, 0.02), ...p.holes.map((h) => G.toPolygon(h, 0.02))], depth: pb.T, translation: [0, 0, p.z], rotation: [0, 0, 0, 1] }));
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
