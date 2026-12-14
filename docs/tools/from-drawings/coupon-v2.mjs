// One-slot test coupon for the v2 wall and spring twist-lock, as laser-ready PDFs.
//
//   cd docs/tools/from-drawings && node coupon-v2.mjs
//
// Reads the v2 drawings and writes v2/test-coupon/: one PDF per material plus a preview.
// Geometry is exact: the drawings' own segments, chained into closed outlines.
//
// Laser conventions (from the lab):
// - cut lines are hairline strokes (0.001 mm), raster areas are filled shapes;
// - no kerf compensation;
// - sheets are cut matte side up, and the matte side faces the inside of the box.
//   So a cut sheet seen from above is the wall seen from inside. The sheets are mirrored
//   if needed so that, seen from outside, a module locks by turning clockwise.
//
// The coupon: a 100 mm square of each wall layer around one slot, with M3 holes to clamp
// the layers together, and one blank module cut in place in it:
// - inner (white): Ø50 hole; the face disc is cut in place and shares the hole's line (the
//   first coupon also cut an as-drawn Ø50.2 disc to compare: in place fitted better);
// - middle (black): cavity, and the spring plate in place at the angle with most clearance;
// - outer (clear): twisted opening, the outer plate in place, an engraved area over the
//   middle-layer cavity outside the opening, and peek holes over the spring arm tips (from
//   docs/data/v2/template.json) to see whether the module is locked;
// - back plates (any material).
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './vector.mjs';

const require = createRequire(import.meta.url);
const PDF = require('./pdf.cjs');
const R = require('./raster.cjs');

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const OUT = process.argv[3] || resolve(REPO, 'v2/test-coupon');
const WALL_PDF = `${REPO}/v2/Updated_walls_full_set-Lid_Wall_Test_V1_Drawing.pdf`;
const MODULE_PDF = `${REPO}/v2/Module_scale_test_V3_SPRING_MECH_FA_Complete_Set.pdf`;
const MODULE_COLUMN = 1;            // blank module: second column of the module sheet
const PITCH = 75;
const SLOT = [-2, -2];              // which wall slot to copy (bottom-left corner of the frame)
const COUPON = 100;                 // coupon side (mm)
const BOLT = { r: 1.6, at: 42 };    // M3 clearance holes at the corners
const MARGIN = 5;                   // page margin and spacing between pieces (mm)
const DEG = Math.PI / 180;
const log = (...a) => console.log(...a);

/* ---------------------------------------------------------------- read */

const wallPages = PDF.loadPages(WALL_PDF);
const HOLE = { inner: 50, middle: 68, outer: 64 };
const wall = {};
for (const [i, L] of ['inner', 'middle', 'outer'].entries()) {
  const { loops, open } = V.chainLoops(wallPages[i].subs);
  if (open.length) throw new Error(`${L}: ${open.length} outlines don't close`);
  const frame = loops.reduce((a, b) => (Math.abs(V.area(b)) > Math.abs(V.area(a)) ? b : a));
  const fb = V.bbox(frame);
  const slots = loops.filter((l) => { const [w, h] = V.size(l); const [x, y] = V.centre(l); return Math.abs(w - HOLE[L]) < 1 && Math.abs(h - HOLE[L]) < 1 && x > fb[0] && x < fb[2] && y > fb[1] && y < fb[3]; });
  const c = slots.reduce((a, l) => [a[0] + V.centre(l)[0] / slots.length, a[1] + V.centre(l)[1] / slots.length], [0, 0]);
  const at = [c[0] + SLOT[0] * PITCH, c[1] + SLOT[1] * PITCH];
  const near = loops.filter((l) => l !== frame && Math.hypot(V.centre(l)[0] - at[0], V.centre(l)[1] - at[1]) < 2 && V.size(l)[0] < PITCH);
  if (near.length !== 1) throw new Error(`${L}: expected one opening at the slot, found ${near.length}`);
  wall[L] = V.move(near[0], -at[0], -at[1]);
  log(`wall ${L}: opening ${V.size(wall[L]).map((v) => v.toFixed(2)).join(' × ')} mm`);
}

const modPage = PDF.loadPages(MODULE_PDF)[0];
const { loops: mloops, open: mopen } = V.chainLoops(modPage.subs);
if (mopen.length) throw new Error(`module sheet: ${mopen.length} outlines don't close`);
const all = V.pieces(mloops).filter((p) => Math.min(...V.size(p.outline)) > 40);
const cluster = (vals) => { const s = vals.slice().sort((a, b) => a - b); const cs = []; for (const v of s) { if (!cs.length || v - cs.at(-1).at(-1) > 25) cs.push([v]); else cs.at(-1).push(v); } return cs.map((q) => q.reduce((a, b) => a + b) / q.length); };
const colX = cluster(all.map((p) => V.centre(p.outline)[0]));
const nearest = (v, arr) => arr.reduce((bi, a, i) => (Math.abs(a - v) < Math.abs(arr[bi] - v) ? i : bi), 0);
// A piece's centre: the centre of its largest round hole if it has one, else of its outline.
const pieceCentre = (p) => {
  const rounds = p.holes.map((h) => V.asCircle(h)).filter((c) => c && c.r > 10).sort((a, b) => b.r - a.r);
  return rounds[0] ? rounds[0].c : (V.asCircle(p.outline)?.c || V.centre(p.outline));
};
const stack = all.filter((p) => nearest(V.centre(p.outline)[0], colX) === MODULE_COLUMN)
  .sort((a, b) => V.centre(b.outline)[1] - V.centre(a.outline)[1])
  .map((p) => { const c = pieceCentre(p); return { outline: V.move(p.outline, -c[0], -c[1]), holes: p.holes.map((h) => V.move(h, -c[0], -c[1])) }; });
const [face, spring, outerPlate, ...backs] = stack;
log(`module: ${stack.map((p) => V.size(p.outline)[0].toFixed(2)).join(', ')} mm (face, spring plate, outer plate, back plates)`);

/* ------------------------------------------------------------ fit + lock */

const coarse = (l) => R.simplify(l, 0.005);
const springC = coarse(spring.outline), cavityC = coarse(wall.middle), openingC = coarse(wall.outer);
const fitsIn = (piece, hole) => piece.every((p) => V.inside(p, hole)) && !hole.some((p) => V.inside(p, piece));
const window = (hole) => { const ok = []; for (let d = -60; d <= 60; d += 0.5) if (fitsIn(V.turn(springC, d * DEG), hole)) ok.push(d); return ok; };
const turnRange = window(cavityC);            // where the spring plate turns freely in its cavity
const passRange = window(openingC);           // where it passes the outer opening
const insert = passRange.filter((d) => turnRange.includes(d));
if (!insert.length) throw new Error('spring plate: no angle passes the outer opening and turns freely in the cavity');
const insertDeg = insert.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
const run = (set, from) => { let lo = from, hi = from; while (set.includes(lo - 0.5)) lo -= 0.5; while (set.includes(hi + 0.5)) hi += 0.5; return [lo, hi]; };
const [turnLo, turnHi] = run(turnRange, insertDeg);
// The drawings show the module locked (0°). Between the free range and 0° the spring arms
// press on the cavity wall and flex: measure how far a rigid plate would cut into the wall.
const lockDeg = 0;
const flex = (d) => { // deepest overlap between a rigid plate and the cavity wall, either way round
  const pl = V.turn(springC, d * DEG);
  const out = pl.filter((q) => !V.inside(q, cavityC)), into = cavityC.filter((q) => V.inside(q, pl));
  return Math.max(...out.map((q) => V.gap([q], cavityC)), ...into.map((q) => V.gap([q], pl)), 0);
};
const flexAtLock = flex(lockDeg);
const flexMax = (() => { let m = { d: lockDeg, v: 0 }; for (let d = Math.min(lockDeg, turnLo); d <= Math.max(lockDeg, turnLo); d += 0.5) { const v = flex(d); if (v > m.v) m = { d, v }; } return m; })();
// Turning from insertDeg to lockDeg: decreasing angle = clockwise as drawn (y up).
const cwOnSheet = lockDeg < insertDeg;
const MIRROR = cwOnSheet; // clockwise on the cut sheet = counterclockwise seen from outside
log(`spring plate: passes the outer opening at ${insertDeg}°, turns freely ${turnLo}°…${turnHi}°, then its arms flex (most ${flexMax.v.toFixed(2)} mm at ${flexMax.d}°, ${flexAtLock.toFixed(2)} mm when locked at ${lockDeg}°)`);
log(`as drawn, locking turns ${cwOnSheet ? 'clockwise' : 'counterclockwise'} on the sheet → ${MIRROR ? 'mirroring' : 'not mirroring'} the sheets, so it locks clockwise seen from outside`);

// Cut angle of the spring plate in its cavity: the one with most clearance.
let best = { d: 0, gap: -1 };
for (let d = turnLo; d <= turnHi; d += 0.5) { const g = V.gap(V.turn(springC, d * DEG), cavityC); if (g > best.gap) best = { d, gap: g }; }
for (let d = best.d - 0.5; d <= best.d + 0.5; d += 0.1) { const g = V.gap(V.turn(spring.outline, d * DEG), wall.middle); if (g > best.gap) best = { d, gap: g }; }
best.gap = V.gap(V.turn(spring.outline, best.d * DEG), wall.middle);
log(`spring plate cut at ${best.d.toFixed(1)}°: smallest gap to the cavity ${best.gap.toFixed(2)} mm`);
const outerGap = V.gap(outerPlate.outline, wall.outer);
log(`outer plate: smallest gap to the opening ${outerGap.toFixed(2)} mm`);
const faceCircle = V.asCircle(face.outline), holeCircle = V.asCircle(wall.inner);
log(`face disc (drawn Ø${(2 * faceCircle.r).toFixed(2)}): cut in place on the Ø${(2 * holeCircle.r).toFixed(2)} hole's line`);

/* ------------------------------------------------------------- engraving */

// Where the outer layer covers the middle-layer cavity: the cavity minus the outer opening.
// The spring plate sweeps most of this between insertion and lock; the rest (the slot between
// each spring arm and the plate body never passes over it) is engraved too, so the engraving
// is one closed shape per corner. Rasterised at 0.05 mm and traced back into outlines.
function engraving() {
  const res = 0.05, half = COUPON / 2, W = Math.ceil(COUPON / res), H = W, ox = -half, oy = -half;
  const mask = new Uint8Array(W * H);
  const fill = (loop, v) => {
    const ys = loop.map((p) => p[1]);
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - oy) / res)), j1 = Math.min(H - 1, Math.ceil((Math.max(...ys) - oy) / res));
    for (let j = j0; j <= j1; j++) {
      const y = oy + (j + 0.5) * res, xs = [];
      for (let i = 0, k = loop.length - 1; i < loop.length; k = i++) {
        const [xa, ya] = loop[k], [xb, yb] = loop[i];
        if ((ya > y) !== (yb > y)) xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
      }
      xs.sort((a, b) => a - b);
      for (let n = 0; n + 1 < xs.length; n += 2) {
        const i0 = Math.max(0, Math.ceil((xs[n] - ox) / res - 0.5)), i1 = Math.min(W - 1, Math.floor((xs[n + 1] - ox) / res - 0.5));
        for (let i = i0; i <= i1; i++) mask[j * W + i] = v;
      }
    }
  };
  // for the log: how much of it the plate actually sweeps
  const [a, b] = [Math.min(insertDeg, lockDeg), Math.max(insertDeg, lockDeg)];
  for (let d = a; d <= b + 1e-9; d += 0.1) fill(V.turn(springC, d * DEG), 1);
  const sweep = mask.slice();
  mask.fill(0);
  fill(wall.middle, 1);
  fill(wall.outer, 0);
  let all = 0, swept = 0;
  for (let i = 0; i < mask.length; i++) { all += mask[i]; swept += mask[i] & sweep[i]; }
  log(`engraving: cavity outside the opening ${(all * res * res).toFixed(0)} mm², of which the plate sweeps ${(swept * res * res).toFixed(0)} mm²`);
  const lab = Int32Array.from(mask);
  const loops = R.trace({ W, H, lab, ox, oy, res, faces: { 1: { bb: [0, 0, W - 1, H - 1] } } }, 1)
    .map((l) => R.simplify(l, 0.02)).filter((l) => Math.abs(V.area(l)) > 1); // drop specks where the cavity and the opening almost touch
  log(`engraving: ${loops.length} outline(s), ${loops.reduce((s, l) => s + V.area(l), 0).toFixed(0)} mm²: ${loops.map((l) => `${V.area(l).toFixed(1)} @ ${V.centre(l).map((v) => v.toFixed(1))}`).join(", ")}`);
  return loops;
}
const engrave = engraving();

/* ------------------------------------------------------------ peek holes */

// Cut through the outer layer over each spring arm's tip when locked; positions and size from
// the template, so the coupon has the same holes as the walls.
const PEEK = JSON.parse(readFileSync(resolve(REPO, 'docs/data/v2/template.json'), 'utf8')).wall.peek;
const peekHoles = PEEK.at.map((c) => ({ c, r: PEEK.diameter / 2 }));
{
  const spare = Math.min(...PEEK.at.map((c) => (V.inside(c, spring.outline) ? V.gap([c], spring.outline) : -Infinity))) - PEEK.diameter / 2;
  const inCavity = PEEK.at.every((c) => V.inside(c, wall.middle) && !V.inside(c, wall.outer) && V.gap([c], wall.middle) > PEEK.diameter / 2 && V.gap([c], wall.outer) > PEEK.diameter / 2);
  if (!(spare > 0) || !inCavity) throw new Error('peek holes: not over the locked spring arms in this drawing');
  log(`peek holes: Ø${PEEK.diameter} over the arm tips; with this spring plate ${spare.toFixed(2)} mm of arm beyond the hole at the narrowest`);
}

/* ---------------------------------------------------------------- sheets */

const square = (s) => [[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]];
const bolts = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => ({ c: [sx * BOLT.at, sy * BOLT.at], r: BOLT.r }));
const shape = (l) => V.asCircle(l) || l;                        // circles become true curves
const placed = (p, d, dx = 0) => ({ outline: V.move(V.turn(p.outline, d * DEG), dx, 0), holes: p.holes.map((h) => V.move(V.turn(h, d * DEG), dx, 0)) });
// Inside-out cut order: module holes, module outline, wall opening, bolt holes, coupon edge.
const couponCuts = (opening, piece) => [...(piece ? [...piece.holes, piece.outline] : []), opening].map(shape).concat(bolts, [square(COUPON)]);

const backRow = (() => { let x = 0; return backs.map((p) => { const w = V.size(p.outline)[0]; const q = placed(p, 0, x + w / 2); x += w + MARGIN; return q; }); })();
const SHEETS = [
  { file: 'coupon-1-inner-white.pdf', title: 'Test coupon, inner layer (white acrylic, matte side up)',
    items: [{ cut: [...face.holes.map(shape), ...couponCuts(wall.inner, null)] }] }, // the hole's line is the disc's too
  { file: 'coupon-2-middle-black.pdf', title: 'Test coupon, middle layer (black acrylic, matte side up)',
    items: [{ cut: couponCuts(wall.middle, placed(spring, best.d)) }] },
  { file: 'coupon-3-outer-clear.pdf', title: 'Test coupon, outer layer (clear acrylic, matte side up; engraved side faces the middle layer)',
    items: [{ fill: engrave }, { cut: [...peekHoles, ...couponCuts(wall.outer, placed(outerPlate, 0))] }] },
  { file: 'coupon-4-back-plates.pdf', title: 'Test coupon, module back plates (any 5 mm acrylic)',
    items: [{ cut: backRow.flatMap((p) => [...p.holes, p.outline].map(shape)) }] },
];

const flip = (g) => (g.r ? { c: [-g.c[0], g.c[1]], r: g.r } : V.mirrorX(g));
const pts = (g) => (g.r ? [[g.c[0] - g.r, g.c[1] - g.r], [g.c[0] + g.r, g.c[1] + g.r]] : g);
mkdirSync(OUT, { recursive: true });
let svg = '', sx = 0;
for (const s of SHEETS) {
  let items = s.items.map((it) => Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, MIRROR ? gs.map(flip) : gs])));
  const b = V.bbox(items.flatMap((it) => Object.values(it).flat().flatMap(pts)));
  const dx = MARGIN - b[0], dy = MARGIN - b[1];
  const mv = (g) => (g.r ? { c: [g.c[0] + dx, g.c[1] + dy], r: g.r } : V.move(g, dx, dy));
  items = items.map((it) => Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, gs.map(mv)])));
  const w = b[2] - b[0] + 2 * MARGIN, h = b[3] - b[1] + 2 * MARGIN;
  V.writeCutPdf(`${OUT}/${s.file}`, w, h, items, { title: s.title });
  log(`wrote ${s.file}: ${w.toFixed(1)} × ${h.toFixed(1)} mm`);
  // preview: cut lines red, engraving grey, page outline dashed
  const d = (g) => (g.r ? `M${g.c[0] + g.r} ${-g.c[1]}a${g.r} ${g.r} 0 1 0 ${-2 * g.r} 0a${g.r} ${g.r} 0 1 0 ${2 * g.r} 0z` : 'M' + g.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L') + 'Z');
  svg += `<g transform="translate(${sx} 0)"><rect x="0" y="${-h}" width="${w}" height="${h}" fill="#fff" stroke="#999" stroke-width="0.3" stroke-dasharray="2 2"/>`;
  for (const it of items) {
    if (it.fill) svg += `<path d="${it.fill.map(d).join('')}" fill="#888" fill-rule="evenodd"/>`;
    if (it.cut) svg += it.cut.map((g) => `<path d="${d(g)}" fill="none" stroke="#d22" stroke-width="0.2"/>`).join('');
  }
  svg += `<text x="0" y="${-h - 3}" font-size="4" font-family="sans-serif">${s.file}</text></g>`;
  sx += w + 10;
}
writeFileSync(`${OUT}/preview.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -130 ${sx + 5} 140" width="${Math.round((sx + 10) * 4)}" style="background:#f4f4f4">${svg}</svg>\n`);
log(`wrote preview.svg`);
