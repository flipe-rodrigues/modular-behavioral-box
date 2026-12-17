// One-off cut files: v3 blank covers for a box built from the v2 drawings (December 2026).
// Nothing in the data or the tools changes; this reads the v3 blank as it is.
//
//   node v3/v2-box-blank/make-v2-box-blank.mjs        (from the repo root)
//
// A hybrid of the two versions, for walls already cut from the v2 drawings:
// - it locks counterclockwise seen from outside, like the v2 box (v3 locks clockwise);
// - the v2 walls have no engraving in their outer layer, so the spring plate (the module's middle
//   layer) is engraved instead: on its outer face, wherever the wall's outer layer covers it at
//   some point of the turn from insertion to lock;
// - the outer layer is the v3 X, the face disc and spring plate are the v3 blank's (hex key
//   socket, glue holes); no back plates.
// One row of 5 pieces per material. The face discs and X's are drawn as for the v2 box seen from
// inside (matte faces in); the spring plates as seen from outside, because the engraving goes on
// the face that is up.
//
// The spring plates and X's are cut from the slugs of the wall openings they were cut in place
// in (the offcuts of the v2 walls): each sits in its opening's shape as in the wall. Each comes as
// two files with the same page and positions: -a-jig cuts the openings' shapes in any scrap sheet;
// leave it on the bed, drop a slug into each pocket (the shapes are chiral, so a slug only drops in
// the right face up: clear matte side up, black matte side down), then run -b-pieces. The face
// disc is the inner hole's slug itself (the same Ø50 line), so those need no cutting.
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../..');
const TOOLS = resolve(REPO, 'docs/tools/from-drawings');
const V = await import(pathToFileURL(resolve(TOOLS, 'vector.mjs')));
const G = await import(pathToFileURL(resolve(REPO, 'docs/lib/geometry.js')));
const R = createRequire(resolve(TOOLS, 'x.cjs'))('./raster.cjs');

const THICKNESS = 5, COUNT = 5, GAP = 5, MARGIN = 5, DEG = Math.PI / 180;
const log = (...a) => console.log(...a);
const json = (p) => JSON.parse(readFileSync(resolve(REPO, 'docs/data/v3', p), 'utf8'));
const ctx = G.sheetContext({ thickness: THICKNESS }, json('fasteners.json'));
const template = G.sizedTemplate(json('template.json'), ctx);
const loop = (s) => G.toPolygon(s, 0.002);
const ccw = (l) => (V.area(l) < 0 ? l.slice().reverse() : l);
const [face, spring, outer, ...backs] = G.moduleParts(template, json('modules/core/blank.json'), ctx)
  .map((p) => ({ outline: ccw(loop(p.outline)), holes: p.holes.map(loop) }));
if (backs.length) throw new Error('the blank has back plates now: check this script');
const opening = ccw(G.soften(template.wall.slotHoles.outer, true, G.cornerRadius(template)));
const insertDeg = template.lock.insertAngle, lockDeg = template.lock.lockedAngle;
log(`${THICKNESS} mm sheet, scale ${ctx.scale}; the spring plate goes in at ${insertDeg}° and locks at ${lockDeg}° (data: clockwise seen from outside)`);

/* --------------------------------------------- the spring plate's engraving */

// In the plate's own frame the wall's outer opening turns the other way. What the opening always
// leaves uncovered through the turn is the part that never slides under the outer layer: keep it,
// engrave the rest of the plate (and 0.3 mm past its edge, so the raster runs out cleanly).
const res = 0.05, half = 40, N = Math.ceil((2 * half) / res);
const raster = () => new Uint8Array(N * N);
const fill = (mask, l, v) => {
  const ys = l.map((p) => p[1]);
  const j0 = Math.max(0, Math.floor((Math.min(...ys) + half) / res)), j1 = Math.min(N - 1, Math.ceil((Math.max(...ys) + half) / res));
  for (let j = j0; j <= j1; j++) {
    const y = -half + (j + 0.5) * res, xs = [];
    for (let i = 0, k = l.length - 1; i < l.length; k = i++) {
      const [xa, ya] = l[k], [xb, yb] = l[i];
      if ((ya > y) !== (yb > y)) xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
    }
    xs.sort((a, b) => a - b);
    for (let n = 0; n + 1 < xs.length; n += 2) {
      const i0 = Math.max(0, Math.ceil((xs[n] + half) / res - 0.5)), i1 = Math.min(N - 1, Math.floor((xs[n + 1] + half) / res - 0.5));
      for (let i = i0; i <= i1; i++) mask[j * N + i] = v;
    }
  }
};
const always = raster().fill(1), tmp = raster();
for (let d = lockDeg; d <= insertDeg + 1e-9; d += 0.1) {
  tmp.fill(0);
  fill(tmp, V.turn(opening, -d * DEG), 1);
  for (let i = 0; i < tmp.length; i++) always[i] &= tmp[i];
}
const plate = raster();
fill(plate, spring.outline, 1);
const grow = (m, cells) => { // square dilation, cells × res mm
  let a = m;
  for (let k = 0; k < cells; k++) {
    const b = a.slice();
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) if (!a[j * N + i] && (a[j * N + i - 1] || a[j * N + i + 1] || a[(j - 1) * N + i] || a[(j + 1) * N + i])) b[j * N + i] = 1;
    a = b;
  }
  return a;
};
const plateWide = grow(plate, Math.round(0.3 / res));
const engr = raster();
let onPlate = 0;
for (let i = 0; i < engr.length; i++) { engr[i] = plateWide[i] && !always[i] ? 1 : 0; if (engr[i] && plate[i]) onPlate++; }
// it must stay clear of the X glued on top and of the glue holes
const xMask = raster(); fill(xMask, outer.outline, 1);
const holesMask = raster(); for (const h of spring.holes) fill(holesMask, h, 1);
let underX = 0, inHoles = 0;
for (let i = 0; i < engr.length; i++) { if (engr[i] && xMask[i]) underX++; if (engr[i] && holesMask[i]) inHoles++; }
if (underX || inHoles) throw new Error(`engraving reaches under the X (${(underX * res * res).toFixed(1)} mm²) or into a hole (${(inHoles * res * res).toFixed(1)} mm²)`);
const engrave = R.trace({ W: N, H: N, lab: Int32Array.from(engr), ox: -half, oy: -half, res, faces: { 1: { bb: [0, 0, N - 1, N - 1] } } }, 1)
  .map((l) => R.simplify(l, 0.02)).filter((l) => Math.abs(V.area(l)) > 1);
log(`spring plate engraving: ${(onPlate * res * res).toFixed(0)} mm² of the plate, in ${engrave.length} areas (${engrave.map((l) => Math.abs(V.area(l)).toFixed(0)).join(', ')} mm² with the run-out); clear of the X and the holes`);

/* --------------------------------------------------------------- checks */

{
  const fitsIn = (piece, hole) => piece.every((p) => V.inside(p, hole)) && !hole.some((p) => V.inside(p, piece));
  for (let d = lockDeg; d <= insertDeg; d += 0.5) if (!fitsIn(V.turn(outer.outline, d * DEG), opening)) throw new Error(`the X leaves the opening at ${d}°`);
  const sharp = [face, spring, outer].flatMap((p, k) => [...G.sharpCorners(p.outline, false), ...p.holes.flatMap((h) => G.sharpCorners(h, true))].map((c) => `piece ${k} at ${c.at}`));
  if (sharp.length) throw new Error(`sharp corners: ${sharp.join(', ')}`);
  log(`checks: the X stays in the opening through the turn; no sharp corners`);
}

/* ---------------------------------------------------------------- sheets */

// Each piece sits where it was cut in place in its wall, so it fits inside the slug (the offcut)
// of that wall opening: the spring plate in the middle layer's cavity at the angle with most
// clearance, the X in the outer opening as locked.
const cavity = ccw(G.soften(template.wall.slotHoles.middle, true, G.cornerRadius(template)));
let springDeg = 0, springGap = -Infinity;
for (let d = 0; d <= insertDeg; d += 0.1) {
  const pl = V.turn(spring.outline, d * DEG);
  const g = pl.every((p) => V.inside(p, cavity)) && !cavity.some((p) => V.inside(p, pl)) ? V.gap(pl, cavity) : -1;
  if (g > springGap) { springDeg = d; springGap = g; }
}
if (!(springGap > 0)) throw new Error('the spring plate does not fit in the cavity at any angle');
const xGap = V.gap(outer.outline, opening);
log(`in their openings: spring plate at ${springDeg.toFixed(1)}°, ${springGap.toFixed(2)} mm from the cavity's line at the closest; the X ${xGap.toFixed(2)} mm from the outer opening's line`);
const at = (l, d) => V.turn(l, d * DEG);

const shape = (l) => V.asCircle(l) || l;
const flip = (g) => (g.r ? { c: [-g.c[0], g.c[1]], r: g.r } : V.mirrorX(g));
const mv = (g, dx, dy) => (g.r ? { c: [g.c[0] + dx, g.c[1] + dy], r: g.r } : V.move(g, dx, dy));
const pts = (g) => (g.r ? [[g.c[0] - g.r, g.c[1] - g.r], [g.c[0] + g.r, g.c[1] + g.r]] : g);
// mirror: whether the sheet is drawn mirrored from the data (seen from outside, v3 = clockwise).
// slug: the wall opening the pieces are cut from; it is written as a jig file of its own, with the
// same page and positions as the pieces file.
const SHEETS = [
  { file: 'v2-box-blank-1-face-white.pdf', mirror: false, what: 'face discs (white acrylic, matte side up)',
    one: { cut: [...face.holes, face.outline] } },
  { file: 'v2-box-blank-2-spring-black.pdf', mirror: true, what: 'spring plates (black acrylic; the engraved face is the outside of the plate, toward the clear layer)',
    slug: cavity, slugWhat: 'middle-layer cavity slugs (black), flipped: matte side down',
    one: { fill: engrave.map((l) => at(l, springDeg)), cut: [...spring.holes, spring.outline].map((l) => at(l, springDeg)) } },
  { file: 'v2-box-blank-3-x-clear.pdf', mirror: false, what: 'outer plates, the X (clear acrylic, matte side up)',
    slug: opening, slugWhat: 'outer-layer opening slugs (clear), matte side up',
    one: { cut: [...outer.holes, outer.outline] } },
];
const OUT = HERE;
mkdirSync(OUT, { recursive: true });
let svg = '', sy = 0;
const laid = []; // the rows cut from slugs, for the combined file below
const d =(g) => (g.r ? `M${g.c[0] + g.r} ${-g.c[1]}a${g.r} ${g.r} 0 1 0 ${-2 * g.r} 0a${g.r} ${g.r} 0 1 0 ${2 * g.r} 0z` : 'M' + g.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L') + 'Z');
for (const s of SHEETS) {
  const own = (gs) => gs.map(shape).map((g) => (s.mirror ? flip(g) : g));
  const one = Object.fromEntries(Object.entries(s.one).map(([k, gs]) => [k, own(gs)]));
  const slug = s.slug ? own([s.slug]) : [];
  const b = V.bbox([...one.cut, ...slug].flatMap(pts));
  const w = b[2] - b[0], h = b[3] - b[1];
  const items = [], jig = [];
  for (let n = 0; n < COUNT; n++) {
    const dx = MARGIN - b[0] + n * (w + GAP), dy = MARGIN - b[1];
    if (one.fill) items.push({ fill: one.fill.map((g) => mv(g, dx, dy)) });
    items.push({ cut: one.cut.map((g) => mv(g, dx, dy)) });
    jig.push(...slug.map((g) => mv(g, dx, dy)));
  }
  const W = COUNT * w + (COUNT - 1) * GAP + 2 * MARGIN, H = h + 2 * MARGIN;
  const title = `v3 blank for the v2 box (locks counterclockwise), ${THICKNESS} mm sheet, ${COUNT} ${s.what}`;
  const files = s.slug ? [[s.file.replace('.pdf', '-a-jig.pdf'), [{ cut: jig }], `Jig for ${COUNT} ${s.slugWhat}: cut in any scrap sheet, leave it on the bed, drop the slugs in, then cut ${s.file.replace('.pdf', '-b-pieces.pdf')} without moving anything`],
    [s.file.replace('.pdf', '-b-pieces.pdf'), items, `${title}, cut from ${s.slugWhat} in the jig`]] : [[s.file, items, title]];
  for (const [file, its, t] of files) {
    V.writeCutPdf(`${OUT}/${file}`, W, H, its, { title: t });
    log(`wrote ${file}: ${W.toFixed(1)} × ${H.toFixed(1)} mm${s.mirror ? ' (mirrored)' : ''}`);
  }
  // preview: the slug outlines (jig) in blue, cut lines red, engraving grey
  svg += `<g transform="translate(0 ${sy + H})"><rect x="0" y="${-H}" width="${W}" height="${H}" fill="#fff" stroke="#999" stroke-width="0.3" stroke-dasharray="2 2"/>`;
  svg += jig.map((g) => `<path d="${d(g)}" fill="none" stroke="#27c" stroke-width="0.25"/>`).join('');
  for (const it of items) {
    if (it.fill) svg += `<path d="${it.fill.map(d).join('')}" fill="#000" fill-opacity="0.5" fill-rule="evenodd"/>`;
    if (it.cut) svg += it.cut.map((g) => `<path d="${d(g)}" fill="none" stroke="#d22" stroke-width="0.25"/>`).join('');
  }
  svg += `<text x="0" y="${-H - 2}" font-size="4" font-family="sans-serif">${files.map((f) => f[0]).join(' + ')}</text></g>`;
  sy += H + 12;
  if (s.slug) laid.push({ jig, items, W, H, what: s.slugWhat });
}

/* ------------------------------------- middle and outer layers, one file */

// Both rows above in one file, jig and pieces together: the jig's lines are blue, the pieces' black
// (engraving black at 50%), so the laser software can run them as two passes on one board: blue,
// drop the slugs in, then black. Same positions as the separate files, middle layer on top.
// The shared PDF writer draws every cut black, so this one-off writer takes a colour per item.
function writeColouredPdf(file, widthMM, heightMM, items, title) {
  const f = (v) => (Math.round(v * 1000) / 1000).toString();
  const pathOf = (g) => {
    if (g.r) { const k = 0.5522847498 * g.r, [x, y] = g.c, r = g.r;
      return `${f(x + r)} ${f(y)} m ${f(x + r)} ${f(y + k)} ${f(x + k)} ${f(y + r)} ${f(x)} ${f(y + r)} c ${f(x - k)} ${f(y + r)} ${f(x - r)} ${f(y + k)} ${f(x - r)} ${f(y)} c ` +
        `${f(x - r)} ${f(y - k)} ${f(x - k)} ${f(y - r)} ${f(x)} ${f(y - r)} c ${f(x + k)} ${f(y - r)} ${f(x + r)} ${f(y - k)} ${f(x + r)} ${f(y)} c h`; }
    return g.map(([x, y], i) => `${f(x)} ${f(y)} ${i ? 'l' : 'm'}`).join(' ') + ' h';
  };
  const ops = ['q', '2.8346457 0 0 2.8346457 0 0 cm', '1 j 1 J'];
  for (const it of items) {
    if (it.fill) ops.push('q /Fill gs 0 0 0 rg', ...it.fill.map(pathOf), 'f* Q');
    if (it.cut) ops.push(`${(it.rgb || [0, 0, 0]).join(' ')} RG`, '0.001 w', ...it.cut.map((g) => `${pathOf(g)} S`));
  }
  ops.push('Q');
  const content = ops.join('\n'), W = (widthMM * 72) / 25.4, H = (heightMM * 72) / 25.4;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Contents 4 0 R /Resources << /ExtGState << /Fill << /Type /ExtGState /ca 0.5 >> >> >> >>`,
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    `<< /Title (${title.replace(/[()\\]/g, '')}) /Producer (modular-behavioral-box cut export) >>`];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(file, Buffer.from(out, 'latin1'));
}
{
  const W = Math.max(...laid.map((x) => x.W)), H = laid.reduce((s, x) => s + x.H, 0);
  const jigs = [], pieces = [];
  let top = H;
  for (const x of laid) {
    const dy = top - x.H; // rows from the top down
    const up = (g) => mv(g, 0, dy);
    jigs.push(...x.jig.map(up));
    for (const it of x.items) pieces.push(Object.fromEntries(Object.entries(it).map(([k, gs]) => [k, gs.map(up)])));
    top -= x.H;
  }
  const file = 'v2-box-blank-4-middle-and-outer-jig-and-pieces.pdf';
  writeColouredPdf(`${OUT}/${file}`, W, H, [{ cut: jigs, rgb: [0, 0, 1] }, ...pieces],
    `v3 blank for the v2 box (locks counterclockwise), ${THICKNESS} mm: jig (blue) and pieces (black, engraving 50% black) for ${laid.map((x) => `${COUNT} ${x.what}`).join(' and ')}`);
  log(`wrote ${file}: ${W.toFixed(1)} × ${H.toFixed(1)} mm (jig blue, ${jigs.length} pockets; pieces black)`);
}
writeFileSync(`${OUT}/preview.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -10 400 ${sy + 10}" width="1600" style="background:#f4f4f4">${svg}</svg>\n`);
log('wrote preview.svg');
