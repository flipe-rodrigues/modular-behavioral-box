// Test coupons for the v3 wall's built-in vent and its edge joint, as laser-ready PDFs, for any
// sheet thickness that fasteners.json lists.
//
//   cd docs/tools/from-drawings && SHEET=3 node joint-vent-coupon-v3.mjs     (default 5)
//
// Written to v3/test-coupon/<thickness>mm/ next to the twist-lock coupon (coupon-v3.mjs), with the
// same conventions: hairline cuts, no kerf compensation, matte side up, nothing sharp.
//
// Vent coupon (vent-*.pdf): a square of each wall layer with one vent in the middle, as the ceiling
// has them (template wall.vents): the inner layer's holes, the middle layer's pocket over them and
// the outer layer's holes off the inner ones; clamp holes at the corners.
//
// Joint coupon (joint-*.pdf): the corner where two walls meet, a strip of each wall's three layers
// with their edges stepped as in the box (wallLayers' pinwheel):
// - wall A, the edge's half that reaches out: its layers reach 1, 2 and 3 thicknesses past the
//   line of the box's inside; the middle layer has the cross slot for the screw and the square nut
//   (as the walls have it) and the outer layer the slit over the nut's pocket, to drop the nut in;
// - wall B, the half that stays back: its layers reach 0, 1 and 2 thicknesses past that line;
//   its outer layer has the joint screw's hole.
// Stand B on A, its stepped edge in A's, drop the nut in through A's slit, screw through B into it.
// Each wall's three layers have two clamp holes, to hold them together without glue.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './vector.mjs';
import * as G from '../../lib/geometry.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = process.argv[2] || resolve(HERE, '../../..');
const THICKNESS = Number(process.env.SHEET || 5);
const OUT = process.argv[3] || resolve(REPO, `v3/test-coupon/${THICKNESS}mm`);
const DATA = resolve(REPO, 'docs/data/v3');
const MARGIN = 5;                   // page margin and spacing between pieces (mm)
const log = (...a) => console.log(...a);

const json = (p) => JSON.parse(readFileSync(resolve(DATA, p), 'utf8'));
const ctx = G.sheetContext({ thickness: THICKNESS }, json('fasteners.json'));
const template = G.sizedTemplate(json('template.json'), ctx);
const s = ctx.scale, T = THICKNESS, S = ctx.screw, js = S.jointSlot, R = G.cornerRadius(template);
const VENT = template.wall.vents, J = template.wall.joint;
log(`${T} mm sheet (${ctx.animal}): ${S.size} screws, scale ${s}`);

// shapes: polygons (outlines and holes, rounded as in the box) or circles { c, r }
const circle = (c, d) => ({ c, r: d / 2 });
const rounded = (w, h, r, [cx, cy] = [0, 0]) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sy], k) =>
  Array.from({ length: 13 }, (_, i) => { const a = (k + i / 12) * Math.PI / 2; return [cx + sx * (w / 2 - r) + r * Math.cos(a), cy + sy * (h / 2 - r) + r * Math.sin(a)]; }));
const soft = (pts, isHole) => G.soften(pts, isHole, R);
const bolt = (c) => circle(c, S.holes.lid);

/* ------------------------------------------------------------------ vent */

const VSIDE = +(40 * s).toFixed(2), VB = VSIDE / 2 - 5 * s, edgeR = template.wall.edge.cornerRadius;
const ventBolts = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => bolt([x * VB, y * VB]));
const ventEdge = rounded(VSIDE, VSIDE, edgeR);
const ventSheets = [
  ['vent-1-inner-white.pdf', 'inner layer (white acrylic, matte side up)', VENT.inner.map((c) => circle(c, VENT.hole))],
  ['vent-2-middle-black.pdf', 'middle layer (black acrylic, matte side up)', [circle([0, 0], VENT.pocket)]],
  ['vent-3-outer-clear.pdf', 'outer layer (clear acrylic, matte side up)', VENT.outer.map((c) => circle(c, VENT.hole))],
].map(([file, what, holes]) => ({ file, title: `Vent test coupon, ${T} mm sheet, ${what}`, pieces: [[...holes, ...ventBolts, ventEdge]] }));
{
  const gapToBolt = Math.hypot(VB, VB) - VENT.pocket / 2 - S.holes.lid / 2;
  if (gapToBolt < 2 * s) throw new Error(`vent coupon: clamp holes ${gapToBolt.toFixed(2)} mm from the pocket`);
  log(`vent: ${VSIDE} mm square; inner ${VENT.inner.length} × Ø${+VENT.hole.toFixed(2)}, middle pocket Ø${+VENT.pocket.toFixed(2)}, outer ${VENT.outer.length} × Ø${+VENT.hole.toFixed(2)}; clamp holes ${gapToBolt.toFixed(1)} mm from the pocket`);
}

/* ----------------------------------------------------------------- joint */

// x along the edge, y toward it; y = 0 is the line of the box's inside (the inside face of the
// wall alongside). A strip W wide and reaching D behind that line.
const W = +(40 * s).toFixed(2), D = +(30 * s).toFixed(2);
const jointBolts = [-1, 1].map((sx) => bolt([sx * (W / 2 - 5 * s), -D + 5 * s]));
// A layer's outline: a rectangle reaching E past the line, with a cross slot in that edge (as
// pinwheel cuts it: the nut bears on its face e1 from the edge, whose two inner corners keep a
// smaller radius) or not.
const strip = (E, slot) => {
  const pts = [[-W / 2, -D], [W / 2, -D], [W / 2, E]];
  if (slot) {
    const w = js.width / 2, nw = js.nutWidth / 2, e1 = js.nutFromEdge, e2 = e1 + js.nutThickness, d = J.depth * T, rb = template.edges?.nutBearingRadius ?? 0;
    pts.push([w, E], [w, E - e1, rb], [nw, E - e1], [nw, E - e2], [w, E - e2], [w, E - d], [-w, E - d], [-w, E - e2], [-nw, E - e2], [-nw, E - e1], [-w, E - e1, rb], [-w, E]);
  }
  pts.push([-W / 2, E]);
  return soft(pts, false);
};
const e1 = js.nutFromEdge, e2 = e1 + js.nutThickness, nw = js.nutWidth / 2;
const slit = soft([[-nw, 2 * T - e2], [nw, 2 * T - e2], [nw, 2 * T - e1], [-nw, 2 * T - e1]], true);
const headHole = circle([0, J.headOffset * T], S.holes.joint);
const A = [strip(T, false), strip(2 * T, true), strip(3 * T, false)];
const B = [strip(0, false), strip(T, false), strip(2 * T, false)];
const jointSheets = [
  ['joint-1-inner-white.pdf', 'inner layers (white acrylic, matte side up)', [[...jointBolts, A[0]], [...jointBolts, B[0]]]],
  ['joint-2-middle-black.pdf', 'middle layers (black acrylic, matte side up): A with the cross slot', [[...jointBolts, A[1]], [...jointBolts, B[1]]]],
  ['joint-3-outer-clear.pdf', 'outer layers (clear acrylic, matte side up): A with the nut slit, B with the screw hole', [[slit, ...jointBolts, A[2]], [headHole, ...jointBolts, B[2]]]],
].map(([file, what, pieces]) => ({ file, title: `Joint test coupon, ${T} mm sheet, ${what}; wall A left, wall B right`, pieces }));
{
  const nut = S.nutSize, room = T; // the nut stands between B's middle layer and A's outer layer
  const length = G.jointHardware(json('template.json'), ctx, 5, 5).length;
  log(`joint: ${W} × ${D} mm strips; A's layers reach ${T}, ${2 * T}, ${3 * T} mm past the line, B's 0, ${T}, ${2 * T}; cross slot ${js.width} wide, ${J.depth * T} deep, nut pocket ${js.nutWidth} × ${js.nutThickness} at ${e1} mm from A's middle edge; slit the same in A's outer layer; Ø${S.holes.joint} screw hole in B's outer layer ${J.headOffset * T} mm past the line`);
  log(`joint: ${S.size} × ${length} screw; the ${nut.side} mm nut stands ${(nut.side - room).toFixed(1)} mm out of the ${room} mm middle layer, into the slit`);
}

/* --------------------------------------------------------------- checks */

const loopsOf = (g) => (g.r ? [] : [g]);
for (const sh of [...ventSheets, ...jointSheets]) for (const piece of sh.pieces) {
  const [outline, ...holes] = [piece[piece.length - 1], ...piece.slice(0, -1)];
  const sharp = [...G.sharpCorners(outline, false), ...holes.flatMap(loopsOf).flatMap((h) => G.sharpCorners(h, true))];
  if (sharp.length) throw new Error(`${sh.file}: sharp corner at ${sharp[0].at.map((v) => v.toFixed(2))}`);
}
log(`edges: a Ø${2 * G.SAFE_RADIUS} mm disc reaches every corner (none sharp)`);

/* --------------------------------------------------------------- write */

const shape = (g) => (g.r ? g : V.asCircle(g) || g);
const mv = (g, dx, dy) => (g.r ? { c: [g.c[0] + dx, g.c[1] + dy], r: g.r } : V.move(g, dx, dy));
const pts = (g) => (g.r ? [[g.c[0] - g.r, g.c[1] - g.r], [g.c[0] + g.r, g.c[1] + g.r]] : g);
mkdirSync(OUT, { recursive: true });
// each sheet: its pieces in a row, inside-out cut order within a piece (holes, then the outline)
const lay = (sh) => {
  let x = MARGIN; const cuts = []; let H = 0;
  for (const piece of sh.pieces) {
    const b = V.bbox(piece.flatMap(pts));
    const dx = x - b[0], dy = MARGIN - b[1];
    cuts.push(...piece.map((g) => mv(shape(g), dx, dy)));
    x += b[2] - b[0] + MARGIN; H = Math.max(H, b[3] - b[1] + 2 * MARGIN);
  }
  return { ...sh, cuts, w: x, h: H };
};
const laid = [...ventSheets, ...jointSheets].map(lay);
let svg = '', sx = 0;
for (const l of laid) {
  V.writeCutPdf(`${OUT}/${l.file}`, l.w, l.h, [{ cut: l.cuts }], { title: l.title });
  log(`wrote ${l.file}: ${l.w.toFixed(1)} × ${l.h.toFixed(1)} mm`);
  const d = (g) => (g.r ? `M${g.c[0] + g.r} ${-g.c[1]}a${g.r} ${g.r} 0 1 0 ${-2 * g.r} 0a${g.r} ${g.r} 0 1 0 ${2 * g.r} 0z` : 'M' + g.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L') + 'Z');
  svg += `<g transform="translate(${sx} 0)"><rect x="0" y="${-l.h}" width="${l.w}" height="${l.h}" fill="#fff" stroke="#999" stroke-width="0.3" stroke-dasharray="2 2"/>`
    + l.cuts.map((g) => `<path d="${d(g)}" fill="none" stroke="#d22" stroke-width="0.2"/>`).join('')
    + `<text x="0" y="${-l.h - 3}" font-size="4" font-family="sans-serif">${l.file}</text></g>`;
  sx += l.w + 10;
}
// every sheet on one piece, for scraps of any one acrylic: the sheets above side by side in one row
{
  const W1 = laid.reduce((a, l) => a + l.w, 0), H1 = Math.max(...laid.map((l) => l.h));
  let x = 0; const cuts = [];
  for (const l of laid) { cuts.push(...l.cuts.map((g) => mv(g, x, H1 - l.h))); x += l.w; }
  V.writeCutPdf(`${OUT}/vent-and-joint-one-piece.pdf`, W1, H1, [{ cut: cuts }], { title: `Vent and joint test coupons, ${T} mm sheet, every layer on one piece (scraps, any acrylic, matte side up): ${laid.map((l) => l.file.replace('.pdf', '')).join(', ')}` });
  log(`wrote vent-and-joint-one-piece.pdf: ${W1.toFixed(1)} × ${H1.toFixed(1)} mm`);
}
const top = Math.max(...laid.map((l) => l.h)) + 10;
writeFileSync(`${OUT}/vent-and-joint-preview.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 ${-top} ${sx + 5} ${top + 10}" width="${Math.round((sx + 10) * 4)}" style="background:#f4f4f4">${svg}</svg>\n`);
log('wrote vent-and-joint-preview.svg');
