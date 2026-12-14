// One-time import of the v2 module drawings into data: the rat template and the five core
// modules (docs/data/v2/rat/). After this, the data files are the source of truth.
//
//   cd docs/tools/from-drawings && node extract-v2-data.mjs          # check only
//   cd docs/tools/from-drawings && node extract-v2-data.mjs --write  # write (refuses to overwrite)
//   cd docs/tools/from-drawings && node extract-v2-data.mjs --write --force
//
// Every piece is matched against the drawing: the module rebuilt from its data must land
// within TOL of the drawn outline and holes, or the import fails.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as V from './vector.mjs';

const require = createRequire(import.meta.url);
const PDF = require('./pdf.cjs');
const R = require('./raster.cjs');
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const G = await import(pathToFileURL(resolve(REPO, 'docs/lib/geometry.js')));
const OUT = resolve(REPO, 'docs/data/v2/rat');
const WRITE = process.argv.includes('--write'), FORCE = process.argv.includes('--force');
const MODULE_PDF = 'v2/Module_scale_test_V3_SPRING_MECH_FA_Complete_Set.pdf';
const WALL_PDF = 'v2/Updated_walls_full_set-Lid_Wall_Test_V1_Drawing.pdf';
const TOL = 0.08;          // mm: rebuilt vs drawn, worst point (the drawings themselves are rounded to 0.035 mm)
const FIT = 0.05;          // mm: how closely a hole must match a circle / rectangle / slot to be called one
const log = (...a) => console.log(...a);
const r2 = (v) => Math.round(v * 100) / 100;
const snap = (v) => (Math.abs(v) < 0.03 ? 0 : r2(v)); // drawing noise around the axes
const pt = ([x, y]) => [snap(x), snap(y)];

/* ------------------------------------------------------------- read sheet */

const page = PDF.loadPages(`${REPO}/${MODULE_PDF}`)[0];
const { loops, open } = V.chainLoops(page.subs);
if (open.length) throw new Error(`${open.length} outlines in the module drawing don't close`);
const found = V.pieces(loops).filter((p) => Math.min(...V.size(p.outline)) > 25);
const cluster = (vals) => { const s = vals.slice().sort((a, b) => a - b); const cs = []; for (const v of s) { if (!cs.length || v - cs.at(-1).at(-1) > 25) cs.push([v]); else cs.at(-1).push(v); } return cs.map((q) => q.reduce((a, b) => a + b) / q.length); };
const colX = cluster(found.map((p) => V.centre(p.outline)[0]));
const rowY = cluster(found.map((p) => V.centre(p.outline)[1])).reverse();
const nearest = (v, arr) => arr.reduce((bi, a, i) => (Math.abs(a - v) < Math.abs(arr[bi] - v) ? i : bi), 0);
// Module axis of a piece: centre of its largest round hole, else of its round outline, else its box.
const axis = (p) => {
  const rounds = p.holes.map((h) => V.asCircle(h, FIT)).filter((c) => c && c.r > 10).sort((a, b) => b.r - a.r);
  return rounds[0] ? rounds[0].c : (V.asCircle(p.outline, FIT)?.c || V.centre(p.outline));
};
const sheet = {};
for (const p of found) {
  const c = axis(p);
  sheet[`${nearest(V.centre(p.outline)[0], colX)},${nearest(V.centre(p.outline)[1], rowY)}`] = { outline: V.move(p.outline, -c[0], -c[1]), holes: p.holes.map((h) => V.move(h, -c[0], -c[1])) };
}

/* ------------------------------------------------------------ fit shapes */

const hausdorff = (A, B) => Math.max(...A.map((p) => V.gap([p], B)), ...B.map((p) => V.gap([p], A)));
const close = (f, loop, tol = FIT) => hausdorff(G.toPolygon(G.featureShape(f), 0.005), loop) <= tol;

// Describe one drawn loop as the simplest feature that matches it.
function describe(loop) {
  const c = V.asCircle(loop, FIT);
  if (c) return { type: 'circle', d: r2(2 * c.r), at: pt(c.c) };
  const [w, h] = V.size(loop), cen = pt(V.centre(loop));
  const tries = [
    { type: 'rect', w: r2(w), h: r2(h), at: cen },
    { type: 'slot', length: r2(Math.max(w, h)), width: r2(Math.min(w, h)), at: cen, ...(h > w ? { angle: 90 } : {}) },
  ];
  for (const f of tries) if (close(f, loop)) return f;
  return { type: 'polygon', points: R.simplify(loop, 0.01).map(pt) };
}

/* -------------------------------------------------------------- template */

const NAMES = ['poke', 'blank', 'light', 'perforated', 'speaker'];
const LABELS = { poke: 'Nose poke', blank: 'Blank', light: 'Light', perforated: 'Perforated', speaker: 'Speaker' };
const PIECES = [ // sheet rows, in stacking order from the inside of the box
  { id: 'face', name: 'face disc', layer: 'inner', material: 'white' },
  { id: 'spring', name: 'spring plate', layer: 'middle', material: 'black' },
  { id: 'outer', name: 'outer plate', layer: 'outer', material: 'clear' },
  { id: 'back1', name: 'back plate 1', layer: 'back', material: 'any' },
  { id: 'back2', name: 'back plate 2', layer: 'back', material: 'any' },
];
const SCREW_AT = 17.82; // the four module screws sit on a 35.64 mm square

// Template piece: the outline most modules share, and the holes every module has.
const template = { pieces: [] };
const exceptions = {};
PIECES.forEach((meta, row) => {
  const have = NAMES.map((n, col) => [n, sheet[`${col},${row}`]]).filter(([, p]) => p);
  // group outlines that match each other; the biggest group is the template's
  const groups = [];
  for (const [n, p] of have) {
    const g = groups.find((q) => hausdorff(q.loop, p.outline) <= TOL);
    if (g) g.names.push(n); else groups.push({ loop: p.outline, names: [n] });
  }
  groups.sort((a, b) => b.names.length - a.names.length);
  const outline = describe(groups[0].loop);
  for (const g of groups.slice(1)) for (const n of g.names) (exceptions[n] ||= {})[meta.id] = { outline: describe(g.loop), note: `differs from the template's ${meta.name} by up to ${hausdorff(g.loop, groups[0].loop).toFixed(2)} mm in the drawing` };
  // shared holes: the screw holes, present in every module at the screw positions
  const screws = have[0][1].holes.map(describe).filter((f) => f.type === 'circle' && Math.abs(Math.abs(f.at[0]) - SCREW_AT) < 0.1 && Math.abs(Math.abs(f.at[1]) - SCREW_AT) < 0.1);
  const d = r2(screws.reduce((s, f) => s + f.d, 0) / (screws.length || 1));
  const holes = screws.length === 4 ? [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => ({ type: 'circle', d, at: [sx * SCREW_AT, sy * SCREW_AT] })) : [];
  template.pieces.push({ ...meta, outline, holes, usedBy: have.map(([n]) => n) });
  log(`template ${meta.name}: ${outline.type}${outline.d ? ' Ø' + outline.d : ''}, ${holes.length ? `4 screw holes Ø${d}` : 'no shared holes'}; ${groups.length > 1 ? `exceptions: ${groups.slice(1).map((g) => g.names.join('/')).join(', ')}` : 'all modules match'}`);
});

/* --------------------------------------------------------------- modules */

const isTemplateHole = (f, tp) => tp.holes.some((h) => f.type === 'circle' && Math.abs(f.d - h.d) < 0.1 && Math.hypot(f.at[0] - h.at[0], f.at[1] - h.at[1]) < 0.1);
const modules = {};
NAMES.forEach((name, col) => {
  const mod = { schema: 'mbb-module/1', id: name, name: LABELS[name], template: 'v2/rat', origin: `core, imported from ${MODULE_PDF}`, pieces: {} };
  template.pieces.forEach((tp, row) => {
    const p = sheet[`${col},${row}`];
    if (!p) return;
    const own = {};
    const ex = exceptions[name]?.[tp.id];
    if (ex) { own.outline = ex.outline; own.note = ex.note; }
    own.features = p.holes.map(describe).filter((f) => !isTemplateHole(f, tp)).sort((a, b) => (a.at?.[1] ?? 0) - (b.at?.[1] ?? 0) || (a.at?.[0] ?? 0) - (b.at?.[0] ?? 0));
    mod.pieces[tp.id] = own;
  });
  // pieces below the template rows belong to this module alone
  for (let row = PIECES.length; row < rowY.length; row++) {
    const p = sheet[`${col},${row}`];
    if (!p) continue;
    mod.extraPieces = [...(mod.extraPieces || []), {
      id: `extra${row - PIECES.length + 1}`, name: `${V.size(p.outline)[0].toFixed(0)} mm piece`, layer: 'back', material: 'any',
      stack: Object.keys(mod.pieces).length + (mod.extraPieces?.length || 0), placementAssumed: true,
      note: 'on the module sheet below this module\'s other pieces; where it goes is not in the drawing, so it is stacked behind them',
      outline: describe(p.outline), holes: p.holes.map(describe),
    }];
  }
  modules[name] = mod;
});

/* ------------------------------------------------------------ the check */

const tmpl = {
  schema: 'mbb-template/1', id: 'v2/rat', version: 'v2', variant: 'rat',
  frame: 'millimetres, y up, seen from outside the box, module locked',
  source: [MODULE_PDF, WALL_PDF],
  sheet: { thickness: 5 },
  assembly: { cut: 'matte side up; no kerf compensation', layers: 'a wall\'s three layers (and a lid\'s) are bonded with acrylic solvent glue, aligned in a gluing jig', matte: 'matte faces toward the inside of the box' },
  screws: { size: 'M3', pattern: r2(2 * SCREW_AT), note: 'one screw per corner: threads into the spring plate, snug in the outer plate, clearance in the back plates' },
  slot: { pitch: 75 },
  lock: { insertAngle: 26, lockedAngle: 0, turn: 'clockwise seen from outside', note: 'from the fit of the spring plate in the drawings; see coupon-v2.mjs' },
  pieces: template.pieces,
};
let worst = 0;
for (const name of NAMES) {
  const parts = G.moduleParts(tmpl, modules[name]);
  for (const part of parts) {
    const row = part.id.startsWith('extra') ? PIECES.length + Number(part.id.slice(5)) - 1 : PIECES.findIndex((p) => p.id === part.id);
    const drawn = sheet[`${NAMES.indexOf(name)},${row}`];
    const dOut = hausdorff(G.toPolygon(part.outline, 0.005), drawn.outline);
    if (part.holes.length !== drawn.holes.length) throw new Error(`${name} ${part.name}: ${part.holes.length} holes rebuilt, ${drawn.holes.length} drawn`);
    let dHole = 0;
    for (const h of drawn.holes) {
      const best = Math.min(...part.holes.map((s) => { const q = G.toPolygon(s, 0.005); return Math.hypot(V.centre(q)[0] - V.centre(h)[0], V.centre(q)[1] - V.centre(h)[1]) < 1 ? hausdorff(q, h) : Infinity; }));
      dHole = Math.max(dHole, best);
    }
    worst = Math.max(worst, dOut, dHole);
    if (dOut > TOL || dHole > TOL) throw new Error(`${name} ${part.name}: rebuilt piece is ${Math.max(dOut, dHole).toFixed(3)} mm off the drawing`);
  }
  const feats = Object.values(modules[name].pieces).flatMap((p) => p.features);
  const kinds = feats.reduce((a, f) => ({ ...a, [f.type]: (a[f.type] || 0) + 1 }), {});
  log(`${name}: ${parts.length} pieces, features ${JSON.stringify(kinds)}${exceptions[name] ? `, differs from template in: ${Object.keys(exceptions[name]).join(', ')}` : ''}`);
}
log(`check: every rebuilt piece is within ${worst.toFixed(3)} mm of the drawing (limit ${TOL})`);

/* ------------------------------------------------------------- write out */

if (!WRITE) { log('(check only: pass --write to write the data files)'); process.exit(0); }
const files = [[`${OUT}/template.json`, tmpl], ...NAMES.map((n) => [`${OUT}/modules/core/${n}.json`, modules[n]])];
const exists = files.filter(([f]) => existsSync(f));
if (exists.length && !FORCE) throw new Error(`refusing to overwrite ${exists.length} data file(s); they are the source of truth now (use --force to replace them)`);
// compact JSON: one feature or point per line
const json = (o) => JSON.stringify(o, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]').replace(/\{\s+"type": "(circle|rect|slot)",([^{}]*?)\n\s*\}/g, (m) => m.replace(/\s*\n\s*/g, ' ')) + '\n';
for (const [f, o] of files) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, json(o)); log(`wrote ${f.slice(REPO.length + 1)}`); }
