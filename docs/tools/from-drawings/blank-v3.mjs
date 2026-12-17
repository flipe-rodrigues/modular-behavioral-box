// Generates the blank cover's outer plate (docs/data/v3/modules/core/blank.json, pieces.outer.outline).
//
//   node blank-v3.mjs
//
// The plate is a cross whose arms lie on the diagonals when the module is locked (an X), with finger
// notches between them down to a hub that holds the hex key socket. The arm tips reach past the Ø55.8
// disc into the ears of the wall's outer opening, as far as they can while staying inside it through
// the whole turn, from locked (0°) to the angle where the spring plate passes the opening. So the tips
// are stops at both ends: turned clockwise (seen from outside) the cross rests on the opening at the
// lock, and counterclockwise at the insertion angle. That also sets the cross's angle when it is glued
// on: with the face disc and the locked spring plate in the wall, lay the cross on and turn it
// clockwise until it stops.
//
// Drawn on the 5 mm (rat) template; the 3 mm box scales it with everything else.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './vector.mjs';
import * as G from '../../lib/geometry.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(HERE, '../../data/v3');
const json = (f) => JSON.parse(readFileSync(resolve(DATA, f), 'utf8'));
const DEG = Math.PI / 180;

const ARM_HALF = 5;   // arm half-width
const HUB = 16;       // hub radius, the bottom of the finger notches
const NOTCH_R = 3;    // fillet where an arm meets the hub (concave)
const TIP_R = 2;      // rounding of the arm tips (convex)
const GAP = 0.15;     // to the opening at every angle of the turn (cut in place, no kerf compensation)
const STEP = 0.05;    // degrees between the outline's radial samples

const ctx = G.sheetContext({ thickness: 5 }, json('fasteners.json'));
const template = G.sizedTemplate(json('template.json'), ctx);
const opening = G.soften(template.wall.slotHoles.outer, true, G.cornerRadius(template));
const spring = G.toPolygon(G.moduleParts(template, json('modules/core/blank.json'), ctx).find((p) => p.id === 'spring').outline, 0.01);

// The turn: from locked (0°) to where the spring plate passes the outer opening with most room.
let pass = { d: null, gap: 0 };
for (let d = 0; d <= 60; d += 0.05) {
  const pl = V.turn(spring, d * DEG);
  if (!pl.every((q) => V.inside(q, opening))) continue;
  const g = V.gap(pl, opening);
  if (g > pass.gap) pass = { d: +d.toFixed(2), gap: g };
}
if (pass.d === null) throw new Error('the spring plate passes the outer opening at no angle');
const TURN = pass.d;

// How far out a point can sit in each direction, GAP inside the opening (the opening is star-shaped
// round the slot's centre), and so how far out it can sit at every angle of the turn.
const room = (psi) => {
  const ok = (r) => { const p = [r * Math.cos(psi), r * Math.sin(psi)]; return V.inside(p, opening) && V.gap([p], opening) >= GAP; };
  let lo = 0, hi = 80; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; } return lo;
};
const N = Math.round(360 / STEP), W = Math.round(TURN / STEP);
const rho = Array.from({ length: N }, (_, i) => room(i * STEP * DEG));
const window = (l, from, to, f) => l.map((_, i) => f(Array.from({ length: to - from + 1 }, (_, k) => l[(i + from + k + N) % N])));
const least = (v) => Math.min(...v), mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
// The opening is a polygon, so the room ripples by a few hundredths with its facets. Smooth it
// without ever moving out: the least over ±SMOOTH, then the mean over ±SMOOTH (never more than the
// room itself, since every least it averages includes this direction).
const SMOOTH = Math.round(0.2 / STEP);
const reach = window(window(window(rho, 0, W, least), -SMOOTH, SMOOTH, least), -SMOOTH, SMOOTH, mean);

// The cross without its tips, as a distance from the centre in each direction: the hub, the arms
// (straight sides) and the concave fillet where they meet.
const s = Math.sqrt((HUB + NOTCH_R) ** 2 - (ARM_HALF + NOTCH_R) ** 2); // fillet centre, along the arm
const crossR = (phi) => {
  let d = ((phi - 45 * DEG) % (90 * DEG) + 90 * DEG) % (90 * DEG); if (d > 45 * DEG) d -= 90 * DEG; // from the nearest arm
  const a = Math.abs(d), c = [s, ARM_HALF + NOTCH_R];
  if (a < Math.atan2(ARM_HALF, s)) return ARM_HALF / Math.sin(a || 1e-9);                     // arm side
  const floor = [c[0] * HUB / Math.hypot(...c), c[1] * HUB / Math.hypot(...c)];
  if (a > Math.atan2(floor[1], floor[0])) return HUB;                                         // hub
  const u = [Math.cos(a), Math.sin(a)], b = u[0] * c[0] + u[1] * c[1], q = b * b - (c[0] ** 2 + c[1] ** 2 - NOTCH_R ** 2);
  return q >= 0 ? b - Math.sqrt(q) : HUB;                                                    // fillet: nearer crossing
};

let pts = rho.map((_, i) => { const phi = i * STEP * DEG, r = Math.min(crossR(phi), reach[i]); return [r * Math.cos(phi), r * Math.sin(phi)]; });
pts = G.soften(pts, false, TIP_R);
// thin the samples to what a cut needs (Douglas-Peucker, 0.005 mm), 0.01 mm grid as in the data
const thin = (l, tol) => {
  const keep = new Uint8Array(l.length); keep[0] = keep[l.length - 1] = 1;
  const st = [[0, l.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(); const [ax, ay] = l[i], [bx, by] = l[j], L = Math.hypot(bx - ax, by - ay) || 1;
    let k = -1, dm = tol; for (let m = i + 1; m < j; m++) { const d = Math.abs((bx - ax) * (ay - l[m][1]) - (ax - l[m][0]) * (by - ay)) / L; if (d > dm) { dm = d; k = m; } }
    if (k > 0) { keep[k] = 1; st.push([i, k], [k, j]); }
  }
  return l.filter((_, i) => keep[i]);
};
const outline = thin(pts, 0.005).map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]).filter((p, i, l) => i === 0 || p[0] !== l[i - 1][0] || p[1] !== l[i - 1][1]);

// Checks: inside the opening through the turn, the stops just beyond both ends, no sharp corners.
const fits = (d) => { const l = V.turn(outline, d * DEG); return l.every((q) => V.inside(q, opening)) && !opening.some((q) => V.inside(q, l)); };
let closest = Infinity;
for (let d = 0; d <= TURN + 1e-9; d += 0.1) { if (!fits(d)) throw new Error(`the cross leaves the opening at ${d.toFixed(1)}°`); closest = Math.min(closest, V.gap(V.turn(outline, d * DEG), opening)); }
let lo = 0; while (fits(lo - 0.05)) lo -= 0.05;
let hi = TURN; while (fits(hi + 0.05)) hi += 0.05;
const sharp = G.sharpCorners(outline, false);
if (sharp.length) throw new Error(`${sharp.length} sharp corner(s) at ${sharp.map((c) => c.at.join(', ')).join('; ')}`);
const tip = Math.max(...outline.map((p) => Math.hypot(...p)));

// Write it into blank.json and perforated.json, in the data files' style.
const pair = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number');
const scalar = (v) => v === null || typeof v !== 'object';
const inline = (v) => (scalar(v) ? JSON.stringify(v) : pair(v) ? `[${v[0]}, ${v[1]}]` : null);
const flat = (o) => o && !Array.isArray(o) && typeof o === 'object' && Object.keys(o).length && Object.values(o).every((v) => scalar(v) || pair(v));
const fmt = (v, ind = '', inArray = false) => {
  const i2 = ind + '  ';
  if (inline(v) !== null) return inline(v);
  if (inArray && flat(v)) return `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }`;
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => i2 + fmt(x, i2, true)).join(',\n')}\n${ind}]` : '[]';
  const e = Object.entries(v); return e.length ? `{\n${e.map(([k, x]) => `${i2}${JSON.stringify(k)}: ${fmt(x, i2)}`).join(',\n')}\n${ind}}` : '{}';
};
// The perforated cover has the same X.
for (const id of ['blank', 'perforated']) {
  const file = resolve(DATA, `modules/core/${id}.json`);
  const raw = readFileSync(file, 'utf8'), nl = raw.includes('\r\n') ? '\r\n' : '\n';
  const blank = JSON.parse(raw);
  blank.pieces.outer.outline = { type: 'polygon', points: outline };
  blank.pieces.outer.note = `generated by docs/tools/from-drawings/blank-v3.mjs: a cross with ${2 * ARM_HALF} mm arms on the diagonals when locked (an X), finger notches down to a Ø${2 * HUB} hub, and arm tips that reach ${tip.toFixed(1)} mm from the centre, into the ears of the outer opening, inside it through the whole turn (0° to ${TURN}°, ${closest.toFixed(2)} mm at the closest): they stop the cross about ${(-lo).toFixed(1)}° past the lock and ${(hi - TURN).toFixed(1)}° past the insertion angle`;
  writeFileSync(file, (fmt(blank) + '\n').replace(/\n/g, nl));
  console.log(`wrote ${file}`);
}

console.log(`turn: 0° (locked) to ${TURN}° (the spring plate passes the outer opening, ${pass.gap.toFixed(2)} mm at the closest point)`);
console.log(`cross: ${outline.length} points, ${Math.abs(V.area(outline)).toFixed(0)} mm², tips ${tip.toFixed(2)} mm from the centre (the face disc: 27.9)`);
console.log(`in the opening at every angle from 0° to ${TURN}°, ${closest.toFixed(2)} mm at the closest; it stops at ${lo.toFixed(2)}° and ${hi.toFixed(2)}°; no sharp corners`);
