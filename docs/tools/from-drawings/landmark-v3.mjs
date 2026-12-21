// Generates the landmark's shape (docs/data/v3/modules/core/landmark.json): the bar the animal
// sees, cut from the spring plate with the hex key socket kept in it.
//
//   node landmark-v3.mjs
//
// The v1 landmark is a 10 × 37.5 mm slot with round ends. Here the slot is two lobes, one each
// side of the hex key socket, each joined to the socket through its point: the socket's two
// points along the bar open into the lobes, and its four slanted faces stay, so the hex key
// still turns the module by the spring plate as well as by the clear cross. Each lobe's inner
// round end (radius half the slot's width) passes through the socket's corners at the ends of
// its flats, so the lobe takes the flat away and no more. Every corner is rounded to
// edges.minRadius, drawn here, not left to the cutting: the shape is cut from the spring plate
// in place, and its slug, turned a quarter turn, fills the same shape in the face disc, so a
// corner of the hole is a corner of the slug, and the socket's two waist corners are corners
// of the slug. Rounded 1 mm, a waist corner moves 0.16 mm in from the hexagon's, about what a
// hex key's corner is short of a sharp one plus the cut's width: the key still seats.
//
// Writes the shape as a polygon (drawn for the 5 mm sheet, upright) into the spring plate's
// features, the face disc's features (turned a quarter turn) and the slug's outline.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(HERE, '../../data/v3');
const FILE = `${DATA}/modules/core/landmark.json`;
const template = JSON.parse(readFileSync(`${DATA}/template.json`, 'utf8'));
const fasteners = JSON.parse(readFileSync(`${DATA}/fasteners.json`, 'utf8'));

const LENGTH = 37.5, WIDTH = 10; // the v1 landmark's slot
const AF = fasteners.sheets['5'].key.hex; // the hex key, across flats, on the 5 mm sheet the shape is drawn for
const FILLET = template.edges.minRadius;

const r = WIDTH / 2, R = AF / Math.sqrt(3); // lobe radius; the socket's corner radius
const outer = LENGTH / 2 - r; // the lobes' outer round ends' centres
const inner = AF / 2 + Math.sqrt(r * r - (R / 2) ** 2); // inner round ends' centres: through (±R/2, ±AF/2)
if (inner >= outer) throw new Error('the slot is too short for its lobes');
const arc = (c, a0, a1, rr, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [c[0] + rr * Math.cos(a), c[1] + rr * Math.sin(a)]; });
const deg = Math.PI / 180, ang = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
// One quarter, from the waist corner (R, 0) up to the top of the upper lobe; the rest by symmetry.
// The waist corner, rounded to FILLET: its centre FILLET / sin 60° in from the corner.
const cw = [R - FILLET / Math.sin(60 * deg), 0];
// The join of the socket's upper right face (from J = (R/2, AF/2) toward the waist) and the lobe's
// inner end (centre O): rounded to RADIUS, a circle on the acrylic's side, tangent to the face
// and touching the lobe's circle from outside.
const RADIUS = template.edges.minRadius, O = [0, inner], J = [R / 2, AF / 2];
const d = [0.5, -Math.sqrt(3) / 2], n = [Math.sqrt(3) / 2, 0.5]; // along the face toward the waist; its normal, out of the socket
const centre = (s) => [J[0] + s * d[0] + RADIUS * n[0], J[1] + s * d[1] + RADIUS * n[1]];
let lo = 0, hi = R; // the distance along the face where the circle touches the lobe's
for (let k = 0; k < 60; k++) { const s = (lo + hi) / 2, c = centre(s); if (Math.hypot(c[0] - O[0], c[1] - O[1]) < r + RADIUS) lo = s; else hi = s; }
const C = centre(lo), T1 = [J[0] + lo * d[0], J[1] + lo * d[1]], T2 = [O[0] + ((C[0] - O[0]) * r) / (r + RADIUS), O[1] + ((C[1] - O[1]) * r) / (r + RADIUS)];
if (Math.hypot(T1[0] - J[0], T1[1] - J[1]) > R - FILLET) throw new Error('the rounding takes the whole face: no flat left for the key');
const quarter = [
  ...arc(cw, 0, 30 * deg, FILLET, 3), // the waist corner's upper half
  ...arc(C, ang(C, T1), ang(C, T2) - (ang(C, T2) > ang(C, T1) ? 2 * Math.PI : 0), RADIUS, 8), // the join, against the turn
  ...arc(O, ang(O, T2), 0, r, 14), // the lobe's inner end, to its side
  ...arc([0, outer], 0, Math.PI / 2, r, 16), // the outer end, to the top
];
const mx = (P) => P.map(([x, y]) => [-x, y]), my = (P) => P.map(([x, y]) => [x, -y]);
const half = [...quarter, ...mx(quarter).reverse()]; // waist (R, 0), over the top, to the waist (-R, 0)
const pts = [...half, ...my(half).reverse()];
const face = Math.hypot(T1[0] - cw[0] - FILLET * Math.cos(30 * deg), T1[1] - FILLET * Math.sin(30 * deg));
// drop repeated points (the arcs share their ends with the straight sides)
const clean = pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; }).map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]);

const shape = (angle) => ({ type: 'polygon', points: clean, at: [0, 0], angle });
const mod = JSON.parse(readFileSync(FILE, 'utf8'));
mod.pieces.face.features = [shape(90)];
mod.pieces.spring.features = [shape(0), ...mod.pieces.spring.features.filter((f) => f.type === 'circle')];
mod.extraPieces[0].outline = shape(90);
let out = JSON.stringify(mod, null, 2);
out = out.replace(/\{\n\s+"type": [^{}]*?\n\s+\}/g, (m) => m.replace(/\n\s+/g, ' ')).replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2]').replace(/\[ (-?[\d.]+), (-?[\d.]+) \]/g, '[$1, $2]');
writeFileSync(FILE, out + '\n');
console.log(`landmark: ${clean.length} points; lobes r ${r}, inner ends at ±${inner.toFixed(2)}, outer at ±${outer}; socket ${AF} mm across flats, waist corners r ${FILLET}, joins r ${RADIUS}: ${face.toFixed(2)} mm of each slanted face left for the key (of ${R.toFixed(2)})`);
