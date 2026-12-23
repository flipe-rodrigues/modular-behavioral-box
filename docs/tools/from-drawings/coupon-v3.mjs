// The v3 test coupon, as laser-ready PDFs, for any sheet thickness that fasteners.json lists: one
// coupon that tests the twist-lock, the built-in vents and the wall joints at once, six of which
// close into a box with one module per wall (docs/data/v3/boxes/coupon.json shows it in 3D).
//
//   cd docs/tools/from-drawings && SHEET=3 node coupon-v3.mjs     (default 5)
//   MODULES=blank node coupon-v3.mjs ../../.. <folder>            (other modules, into another folder)
//
// One coupon per module to test, side by side on each sheet: the lever and the landmark on 5 mm, the
// cover on 3 mm (the lever is for 5 mm only so far: the poke's boards don't fit the 3 mm module).
//
// Generated from the box data (docs/data/v3: template, the modules, fasteners) and
// written to v3/test-coupon/<thickness>mm/: one PDF per material plus a preview. For 5 mm
// sheet the data matches the drawings to 0.08 mm (see extract-v2-data.mjs).
//
// Laser conventions (from the lab):
// - cut lines are hairline strokes (0.001 mm), raster areas are filled shapes;
// - no kerf compensation;
// - sheets are cut matte side up, and the matte side faces the inside of the box.
//   So a cut sheet seen from above is the wall seen from inside. The sheets are mirrored
//   if needed so that, seen from outside, a module locks by turning clockwise.
//
// The coupon is a wall one slot wide and one slot tall, made by the same code as the box's walls
// (G.wallLayers): its edges stepped as theirs but with one tooth each instead
// of two (joint.perEdgeCoupon), with the joint slots, nut slits and screw holes,
// and with no lid. It also has the ceiling's vents (four, at the corners) and four pin holes
// through every layer, to hold the layers in line while they are glued or to clamp them with
// the sheet's screws without glue. All six walls of a cube are the same wall, so six coupons close
// into a box. The module is cut in place in the slot:
// - inner (white): slot hole; the face disc is its slug (cut in place, as the first coupon
//   showed fits best);
// - middle (black): cavity, and the spring plate in place at the angle with most clearance;
// - outer (clear): twisted opening, the outer plate in place, an engraved area over the
//   middle-layer cavity outside the opening, and peek holes over the spring arm tips to see
//   whether the module is locked;
// - back plates (any material), and the pieces that lie elsewhere in the module, such as the lever
//   itself, beside the walls on the sheet of their colour.
// It also writes the module alone (module-*.pdf): the same pieces on the same lines, without the
// wall around them, to cut a module for a coupon that is already cut.
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './vector.mjs';
import * as G from '../../lib/geometry.js';

const require = createRequire(import.meta.url);
const R = require('./raster.cjs');

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const THICKNESS = Number(process.env.SHEET || 5);
const OUT = process.argv[3] || resolve(REPO, `v3/test-coupon/${THICKNESS}mm`);
const DATA = resolve(REPO, 'docs/data/v3');
const RASTER = 100;                 // side of the square the engraving is worked out in (mm, 5 mm sheet; scaled)
const MARGIN = 5;                   // page margin and spacing between pieces (mm)
const DEG = Math.PI / 180;
const log = (...a) => console.log(...a);

/* ---------------------------------------------------------------- read */

const json = (p) => JSON.parse(readFileSync(resolve(DATA, p), 'utf8'));
const ctx = G.sheetContext({ thickness: THICKNESS }, json('fasteners.json'));
// the template at this sheet's scale: drawn for 5 mm (rat), × 3/5 on 3 mm (mouse); screw holes keep their size
const template = G.sizedTemplate(json('template.json'), ctx);
const MODULES = (process.env.MODULES || (THICKNESS === 5 ? 'lever,landmark' : 'blank')).split(',');
const SIDE = +(RASTER * ctx.scale).toFixed(2);
// the coupon: a 1 × 1 wall without a lid, with vents and pin holes (the template unsized: wallLayers sizes it)
const drawn = G.couponTemplate(json('template.json'));
const coupon = G.wallLayers(drawn, ctx, 1, 1, new Set(), { lid: false, vents: true, pins: true });
const joint = G.jointHardware(drawn, ctx, 1, 1);
log(`${THICKNESS} mm sheet (${ctx.animal ?? 'no animal set'}): ${ctx.screw.size} screws, everything else at scale ${ctx.scale}; coupon ${G.LAYERS.map((L) => V.size(G.toPolygon(coupon.layers[L].frame.outline, 0.01))[0].toFixed(0)).join(' / ')} mm across (inner / middle / outer)`);
log(`coupon: ${coupon.vents.length} vents, pin holes at ${coupon.pins.map((p) => `(${p.join(', ')})`).join(' ')}, joints ${ctx.screw.size} × ${joint.length} with nylon hex nuts`);
// Shapes as fine polygons: circles come back as true circles when written (V.asCircle).
const loop = (s) => G.toPolygon(s, 0.002);
const ccw = (l) => (V.area(l) < 0 ? l.slice().reverse() : l);
// openings rounded as in the box (G.soften: no corner sharper than template.edges)
const wall = Object.fromEntries(G.LAYERS.map((L) => [L, ccw(G.soften(template.wall.slotHoles[L], true, G.cornerRadius(template)))]));
for (const L of G.LAYERS) log(`wall ${L}: opening ${V.size(wall[L]).map((v) => v.toFixed(2)).join(' × ')} mm`);
const modules = MODULES.map((id) => {
  const mod = json(`modules/core/${id}.json`), slugs = new Set((mod.extraPieces || []).filter((x) => x.slug).map((x) => x.id));
  // slugs (the landmark's) are what the other pieces' holes leave, so they need no line of their own
  const parts = G.moduleParts(template, mod, ctx).filter((p) => !slugs.has(p.id)).map((p) => ({ id: p.id, name: p.name, layer: p.layer, material: p.material, outline: ccw(loop(p.outline)), holes: p.holes.map(loop) }));
  const [face, spring, outerPlate] = G.REQUIRED_PIECES.map((k) => parts.find((p) => p.id === k)), rest = parts.filter((p) => !G.REQUIRED_PIECES.includes(p.id));
  const m = { id, name: mod.name, parts, face, spring, outerPlate, backs: rest.filter((p) => p.layer === 'back'), extras: rest.filter((p) => p.layer !== 'back') };
  const odd = m.extras.filter((p) => p.material !== 'black'); if (odd.length) throw new Error(`${id}: no sheet for ${odd.map((p) => p.name).join(', ')}`);
  log(`${m.name}: ${parts.map((p) => `${p.name} ${V.size(p.outline).map((v) => v.toFixed(1)).join(' × ')}`).join(', ')} mm`);
  return m;
});
const backs = modules.flatMap((m) => m.backs), extras = modules.flatMap((m) => m.extras);

/* ------------------------------------------------------------ fit + lock */

const coarse = (l) => R.simplify(l, 0.005);
const cavityC = coarse(wall.middle), openingC = coarse(wall.outer);
const fitsIn = (piece, hole) => piece.every((p) => V.inside(p, hole)) && !hole.some((p) => V.inside(p, piece));
const lockDeg = 0; // the drawings show the module locked
const fitOf = ({ name, spring, outerPlate }) => {
const springC = coarse(spring.outline);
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
const flex = (d) => { // deepest overlap between a rigid plate and the cavity wall, either way round
  const pl = V.turn(springC, d * DEG);
  const out = pl.filter((q) => !V.inside(q, cavityC)), into = cavityC.filter((q) => V.inside(q, pl));
  return Math.max(...out.map((q) => V.gap([q], cavityC)), ...into.map((q) => V.gap([q], pl)), 0);
};
const flexAtLock = flex(lockDeg);
const flexMax = (() => { let m = { d: lockDeg, v: 0 }; for (let d = Math.min(lockDeg, turnLo); d <= Math.max(lockDeg, turnLo); d += 0.5) { const v = flex(d); if (v > m.v) m = { d, v }; } return m; })();
log(`${name}, spring plate: passes the outer opening at ${insertDeg}°, turns freely ${turnLo}°…${turnHi}°, then its arms flex (most ${flexMax.v.toFixed(2)} mm at ${flexMax.d}°, ${flexAtLock.toFixed(2)} mm when locked at ${lockDeg}°)`);

// Cut angle of the spring plate in its cavity: the one with most clearance.
let best = { d: 0, gap: -1 };
for (let d = turnLo; d <= turnHi; d += 0.5) { const g = V.gap(V.turn(springC, d * DEG), cavityC); if (g > best.gap) best = { d, gap: g }; }
for (let d = best.d - 0.5; d <= best.d + 0.5; d += 0.1) { const g = V.gap(V.turn(spring.outline, d * DEG), wall.middle); if (g > best.gap) best = { d, gap: g }; }
best.gap = V.gap(V.turn(spring.outline, best.d * DEG), wall.middle);
log(`${name}, spring plate cut at ${best.d.toFixed(1)}°: smallest gap to the cavity ${best.gap.toFixed(2)} mm`);
const outerGap = V.gap(outerPlate.outline, wall.outer);
log(`${name}, outer plate: smallest gap to the opening ${outerGap.toFixed(2)} mm`);
// A cover's outer plate is a cross whose tips reach past the face disc into the ears of the outer
// opening: it must stay in the opening through the whole turn, and its tips stop it just past
// the lock and just past the insertion angle.
{
  const fits = (d) => fitsIn(V.turn(outerPlate.outline, d * DEG), wall.outer);
  for (let d = 0; d <= insertDeg; d += 0.5) if (!fits(d)) throw new Error(`outer plate: leaves the opening at ${d}° of the turn`);
  let lo = 0, hi = insertDeg; while (lo > -10 && fits(lo - 0.05)) lo -= 0.05; while (hi < insertDeg + 10 && fits(hi + 0.05)) hi += 0.05;
  log(`${name}, outer plate: stays in the opening from locked to ${insertDeg}°, and ${lo > -9.9 ? `stops at ${lo.toFixed(2)}° and ${hi.toFixed(2)}°` : 'does not stop the turn past the lock'}`);
}
return { springC, insertDeg, best };
};
for (const m of modules) Object.assign(m, fitOf(m));
const { springC, insertDeg } = modules[0]; // for the mirroring and the engraving
// Turning from insertDeg to lockDeg: decreasing angle = clockwise as drawn (y up).
const cwOnSheet = lockDeg < insertDeg;
const MIRROR = cwOnSheet; // clockwise on the cut sheet = counterclockwise seen from outside
log(`as drawn, locking turns ${cwOnSheet ? 'clockwise' : 'counterclockwise'} on the sheet → ${MIRROR ? 'mirroring' : 'not mirroring'} the sheets, so it locks clockwise seen from outside`);
const holeCircle = V.asCircle(wall.inner);
log(`face disc: cut in place as the slug of the ${holeCircle ? `Ø${(2 * holeCircle.r).toFixed(2)} ` : ""}inner hole`);

/* ------------------------------------------------------------- engraving */

// Where the outer layer covers the middle-layer cavity: the cavity minus the outer opening.
// The spring plate sweeps most of this between insertion and lock; the rest (the slot between
// each spring arm and the plate body never passes over it) is engraved too, so the engraving
// is one closed shape per corner. Rasterised at 0.05 mm and traced back into outlines.
function engraving() {
  const res = 0.05, half = SIDE / 2, W = Math.ceil(SIDE / res), H = W, ox = -half, oy = -half;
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
const PEEK = { ...template.wall.peek, diameter: G.peekDiameter(template, ctx) };
for (const { name, spring } of modules) {
  const spare = Math.min(...PEEK.at.map((c) => (V.inside(c, spring.outline) ? V.gap([c], spring.outline) : -Infinity))) - PEEK.diameter / 2;
  const inCavity = PEEK.at.every((c) => V.inside(c, wall.middle) && !V.inside(c, wall.outer) && V.gap([c], wall.middle) > PEEK.diameter / 2 && V.gap([c], wall.outer) > PEEK.diameter / 2);
  if (!(spare > 0) || !inCavity) throw new Error('peek holes: not over the locked spring arms in this drawing');
  log(`${name}, peek holes: Ø${PEEK.diameter} over the arm tips; with this spring plate ${spare.toFixed(2)} mm of arm beyond the hole at the narrowest`);
}

/* ---------------------------------------------------------------- sheets */

const shape = (l) => V.asCircle(l) || l;                        // circles become true curves
const placed = (p, d, dx = 0) => ({ outline: V.move(V.turn(p.outline, d * DEG), dx, 0), holes: p.holes.map((h) => V.move(V.turn(h, d * DEG), dx, 0)) });
// each layer of the coupon wall: its edge, and its holes (slot opening, peek holes, vents, joint
// slits and screw holes, pin holes) as true circles where they are circles
const layer = Object.fromEntries(G.LAYERS.map((L) => {
  const { outline, holes } = coupon.layers[L].frame;
  return [L, { outline: ccw(loop(outline)), holes: holes.map((h) => (h.kind === 'circle' ? { c: h.c, r: h.r } : loop(h))) }];
}));
// The vents' plugs come out of the middle layer with their slots: cut the slots first.
const plugSlots = coupon.vents.flatMap((v) => v.slots.map((s) => ccw(s)));
// Inside-out cut order: module holes, module outline, the vents' plug slots, the wall's holes, the wall's edge.
const couponCuts = (L, piece) => [...(piece ? [...piece.holes, piece.outline] : []).map(shape), ...(L === 'middle' ? plugSlots.map(shape) : []), ...layer[L].holes.map((h) => (h.r ? h : shape(h))), layer[L].outline];

// The acrylic left between holes, and between a hole and the edge, in each layer of the coupon wall.
{
  const asLoop = (h) => (h.r ? Array.from({ length: 72 }, (_, i) => [h.c[0] + h.r * Math.cos((i * Math.PI) / 36), h.c[1] + h.r * Math.sin((i * Math.PI) / 36)]) : h);
  for (const L of G.LAYERS) {
    const hs = layer[L].holes.map(asLoop), where = (h) => V.centre(h).map((v) => v.toFixed(1)).join(', ');
    let min = { v: Infinity };
    hs.forEach((a, i) => {
      const e = V.gap(a, layer[L].outline); if (e < min.v) min = { v: e, what: `the hole at (${where(a)}) and the edge` };
      for (let k = i + 1; k < hs.length; k++) { const g = V.gap(a, hs[k]); if (g < min.v) min = { v: g, what: `the holes at (${where(a)}) and (${where(hs[k])})` }; }
    });
    log(`${L} layer: ${hs.length} holes; the narrowest web is ${min.v.toFixed(2)} mm, between ${min.what}${min.v < G.MIN_WEB ? ` (under ${G.MIN_WEB} mm)` : ''}`);
  }
}

// nothing sharp enough to cut a finger: wall openings, module pieces and the coupon's edges and holes
{
  const sharp = [...G.LAYERS.flatMap((L) => [[`${L} edge`, layer[L].outline, false], ...layer[L].holes.filter((h) => !h.r).map((h) => [`${L} hole`, h, true])]), ...modules.flatMap((m) => m.parts.flatMap((p) => [[`${m.name}, ${p.name}`, p.outline, false], ...p.holes.map((h) => [`${m.name}, ${p.name} hole`, h, true])]))]
    .flatMap(([what, l, isHole]) => G.sharpCorners(l, isHole).map((c) => `${what} at ${c.at.map((v) => v.toFixed(2))} (${c.gap.toFixed(2)} mm short)`));
  if (sharp.length) throw new Error(`sharp corners, out of reach of a Ø${2 * G.SAFE_RADIUS} mm disc:\n  ${sharp.join('\n  ')}`);
  log(`edges: a Ø${2 * G.SAFE_RADIUS} mm disc reaches every corner (none sharp)`);
}
// Pieces side by side in a row, from (x, y) at its top left, MARGIN apart: their cuts, each piece's holes first.
const bounds = (g) => (g.r ? [[g.c[0] - g.r, g.c[1] - g.r], [g.c[0] + g.r, g.c[1] + g.r]] : g);
const shift = (g, dx, dy) => (g.r ? { c: [g.c[0] + dx, g.c[1] + dy], r: g.r } : V.move(g, dx, dy));
const inRow = (cells, x = 0, y = null) => cells.flatMap((items, i) => {
  const b = V.bbox(items.flatMap((it) => Object.values(it).flat().flatMap(bounds)));
  const dx = i || y != null ? x - b[0] : 0, dy = y != null ? y - b[3] : 0;
  x = b[2] + dx + MARGIN;
  return items.map((it) => Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, gs.map((g) => shift(g, dx, dy))])));
});
const cuts = (p) => [{ cut: [...p.holes, p.outline].map(shape) }];
// a sheet of one coupon per module, with a row of the modules' other pieces of its colour below
const withRow = (cells, below = []) => {
  const top = inRow(cells); if (!below.length) return top;
  const b = V.bbox(top.flatMap((it) => Object.values(it).flat().flatMap(bounds)));
  return [...inRow(below.map(cuts), b[0], b[1] - MARGIN), ...top];
};
const one = modules.length === 1, names = modules.map((m) => m.name.toLowerCase()).join(' and '), withNames = one ? '' : `, with the ${names}`;
const alone = one ? `${modules[0].name} module only` : `${names[0].toUpperCase()}${names.slice(1)} modules only`, each = one ? '' : 's';
const SHEETS = [
  { file: 'coupon-1-inner-white.pdf', title: `Test coupon${each}${withNames}, ${THICKNESS} mm sheet, inner layer${each} (white acrylic, matte side up)`,
    items: withRow(modules.map((m) => [{ cut: [...m.face.holes.map(shape), ...couponCuts('inner', null)] }])) }, // the slot hole's line is the disc's too
  { file: 'coupon-2-middle-black.pdf', title: `Test coupon${each}${withNames}, ${THICKNESS} mm sheet, middle layer${each}${extras.length ? ' and other black pieces' : ''} (black acrylic, matte side up)`,
    items: withRow(modules.map((m) => [{ cut: couponCuts('middle', placed(m.spring, m.best.d)) }]), extras) },
  { file: 'coupon-3-outer-clear.pdf', title: `Test coupon${each}${withNames}, ${THICKNESS} mm sheet, outer layer${each} (clear acrylic, matte side up; engraved side faces the middle layer)`,
    items: withRow(modules.map((m) => [{ fill: engrave }, { cut: couponCuts('outer', placed(m.outerPlate, 0)) }])) }, // the peek holes are the wall's
  ...(backs.length ? [{ file: 'coupon-4-back-plates.pdf', title: `Test coupon${each}${withNames}, module back plates (any ${THICKNESS} mm acrylic)`,
    items: withRow(backs.map(cuts)) }] : []),
];

// The module alone, for cutting a module for a coupon already cut: the same pieces, cut on the
// same lines (the face disc on the slot hole's line, as in place), without the wall around them.
const MODULE_SHEETS = [
  { file: 'module-1-face-white.pdf', title: `${alone}, ${THICKNESS} mm sheet: face disc${each} (white acrylic, matte side up)`,
    items: withRow(modules.map((m) => cuts({ holes: m.face.holes, outline: wall.inner }))) },
  { file: 'module-2-spring-black.pdf', title: `${alone}, ${THICKNESS} mm sheet: spring plate${each}${extras.length ? ' and other black pieces' : ''} (black acrylic, matte side up)`,
    items: withRow(modules.map((m) => cuts(m.spring)), extras) },
  { file: 'module-3-outer-clear.pdf', title: `${alone}, ${THICKNESS} mm sheet: outer plate${one ? ', the X' : 's'} (clear acrylic, matte side up)`,
    items: withRow(modules.map((m) => cuts(m.outerPlate))) },
  ...(backs.length ? [{ file: 'module-4-back-plates.pdf', title: `${alone}, back plates (any ${THICKNESS} mm acrylic)`, items: withRow(backs.map(cuts)) }] : []),
];

const flip = (g) => (g.r ? { c: [-g.c[0], g.c[1]], r: g.r } : V.mirrorX(g));
mkdirSync(OUT, { recursive: true });
let svg = '', sx = 0;
const laid = []; // each sheet as written, for the one-piece coupon below
for (const s of [...SHEETS, ...MODULE_SHEETS]) {
  let items = s.items.map((it) => Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, MIRROR ? gs.map(flip) : gs])));
  const b = V.bbox(items.flatMap((it) => Object.values(it).flat().flatMap(bounds)));
  const dx = MARGIN - b[0], dy = MARGIN - b[1];
  const mv = (g) => shift(g, dx, dy);
  items = items.map((it) => Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, gs.map(mv)])));
  const w = b[2] - b[0] + 2 * MARGIN, h = b[3] - b[1] + 2 * MARGIN;
  V.writeCutPdf(`${OUT}/${s.file}`, w, h, items, { title: s.title });
  laid.push({ file: s.file, items, w, h });
  log(`wrote ${s.file}: ${w.toFixed(1)} × ${h.toFixed(1)} mm`);
  // preview: cut lines red, engraving grey, page outline dashed
  const d = (g) => (g.r ? `M${g.c[0] + g.r} ${-g.c[1]}a${g.r} ${g.r} 0 1 0 ${-2 * g.r} 0a${g.r} ${g.r} 0 1 0 ${2 * g.r} 0z` : 'M' + g.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L') + 'Z');
  svg += `<g transform="translate(${sx} 0)"><rect x="0" y="${-h}" width="${w}" height="${h}" fill="#fff" stroke="#999" stroke-width="0.3" stroke-dasharray="2 2"/>`;
  for (const it of items) {
    if (it.fill) svg += `<path d="${it.fill.map(d).join('')}" fill="#000" fill-opacity="0.5" fill-rule="evenodd"/>`;
    if (it.cut) svg += it.cut.map((g) => `<path d="${d(g)}" fill="none" stroke="#d22" stroke-width="0.2"/>`).join('');
  }
  svg += `<text x="0" y="${-h - 3}" font-size="4" font-family="sans-serif">${s.file}</text></g>`;
  sx += w + 10;
}
// Every layer on one piece, for testing on scraps of any one acrylic: the sheets above as they are
// (each with its own margin, cut order and engraving) side by side, in file order. The PDF page is the piece's size.
// Once for the coupon with its wall, once for the module alone.
for (const [file, cells, what] of [
  ['coupon-all-layers-one-piece.pdf', laid.filter((x) => x.file.startsWith('coupon-')), backs.length ? 'every layer and back plate' : 'every layer'],
  ['module-all-pieces-one-piece.pdf', laid.filter((x) => x.file.startsWith('module-')), one ? `the ${names} module alone, every piece` : `the ${names} modules alone, every piece`],
]) {
  const cols = one ? cells.length : 2, rows = Math.ceil(cells.length / cols); // one row, layer after layer; two coupons in two rows, to fit a 600 × 450 mm sheet
  const colW = Array.from({ length: cols }, (_, c) => Math.max(0, ...cells.filter((_, i) => i % cols === c).map((x) => x.w)));
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(...cells.filter((_, i) => Math.floor(i / cols) === r).map((x) => x.h)));
  const W = colW.reduce((a, b) => a + b, 0), H = rowH.reduce((a, b) => a + b, 0);
  const items = cells.flatMap((x, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const dx = colW.slice(0, c).reduce((a, b) => a + b, 0), dy = H - rowH.slice(0, r + 1).reduce((a, b) => a + b, 0) + (rowH[r] - x.h); // top-aligned in its row
    const mv = (g) => shift(g, dx, dy);
    return x.items.map((it) => Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, gs.map(mv)])));
  });
  V.writeCutPdf(`${OUT}/${file}`, W, H, items, { title: `Test coupon${each}, ${THICKNESS} mm sheet, ${what} on one piece (scraps, any acrylic, matte side up): ${cells.map((x) => x.file.replace('.pdf', '')).join(', ')}` });
  log(`wrote ${file}: ${W.toFixed(1)} × ${H.toFixed(1)} mm (${cells.map((x) => x.file.replace('.pdf', '')).join(', ')})`);
}
const top = Math.max(...laid.map((x) => x.h)) + 10;
writeFileSync(`${OUT}/preview.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 ${-top} ${sx + 5} ${top + 10}" width="${Math.round((sx + 10) * 4)}" style="background:#f4f4f4">${svg}</svg>\n`);
log(`wrote preview.svg`);
