// Writes the print files of a v3 lid's printed parts (hinge leaves, latch housing, bolt and
// keeper) as STL, one file per part and sheet, from the same geometry as the editors
// (lidHardware in docs/lib/geometry.js): docs/models/v3/print/<part>-<sheet>mm.stl.
// Every lid takes the same parts (two hinges, two latches), whatever its wall; one of each is written.
//   node lid-print.mjs
// Parts lie as they sit on the wall, the face that touches the acrylic down: that is how they
// print (the hinge knuckles and the housing's roof print without supports).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from '../../lib/geometry.js';
import { extrudeArrays } from '../../lib/extrude.js';
import { triangulate } from './lib.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DATA = resolve(REPO, 'docs/data/v3');
const OUT = resolve(REPO, 'docs/models/v3/print');
const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));
const template = readJSON(`${DATA}/template.json`), fasteners = readJSON(`${DATA}/fasteners.json`);

const rotate = ([x, y, z, w], [vx, vy, vz]) => {
  const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
  return [ix * w - iw * x - iy * z + iz * y, iy * w - iw * y - iz * x + ix * z, iz * w - iw * z - ix * y + iy * x];
};
// Binary STL of triangles [[a, b, c], ...], each corner [x, y, z] in mm.
function stl(tris, name) {
  const buf = Buffer.alloc(84 + 50 * tris.length);
  buf.write(name.slice(0, 79), 0, 'ascii');
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    const o = 84 + 50 * i;
    const u = t[1].map((v, k) => v - t[0][k]), v = t[2].map((q, k) => q - t[0][k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    n.forEach((c, k) => buf.writeFloatLE(c / l, o + 4 * k));
    t.flat().forEach((c, k) => buf.writeFloatLE(c, o + 12 + 4 * k));
  });
  return buf;
}

mkdirSync(OUT, { recursive: true });
for (const thickness of Object.keys(fasteners.bySheetThickness).map(Number)) {
  const ctx = G.sheetContext({ thickness }, fasteners);
  const t = G.sizedTemplate(template, ctx);
  const w = G.wallLayers(t, ctx, 5, 5, new Set(), { hinge: 'bottom' }); // any wall: the parts are the same
  const first = w.hardware.hinges[0].x, latch = w.hardware.latches[0].x, reach = t.wall.lid.hinged.hinge.length;
  const parts = new Map();
  for (const s of G.lidHardware(t, ctx, w.hardware)) {
    if (s.material !== 'printed') continue;
    const mid = s.footprint.reduce((a, p) => a + p[0], 0) / s.footprint.length;
    if (s.part.startsWith('hinge') && Math.abs(mid - first) > reach) continue; // one hinge
    if (s.part.startsWith('latch') && Math.abs(mid - latch) > reach) continue; // one latch
    const { position, index } = extrudeArrays(s.loops, s.depth, triangulate);
    const pts = [];
    for (let i = 0; i < position.length; i += 3) pts.push(rotate(s.rotation, position.slice(i, i + 3)).map((c, k) => c + s.translation[k]));
    const tris = [];
    for (let i = 0; i < index.length; i += 3) tris.push([pts[index[i]], pts[index[i + 1]], pts[index[i + 2]]]);
    parts.set(s.part, [...(parts.get(s.part) || []), ...tris]);
  }
  for (const [part, tris] of parts) {
    const lo = [0, 1, 2].map((k) => Math.min(...tris.flat().map((p) => p[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...tris.flat().map((p) => p[k])));
    const moved = tris.map((tr) => tr.map((p) => p.map((c, k) => c - lo[k])));
    const file = `${OUT}/${part.replace(/ /g, '-')}-${thickness}mm.stl`;
    writeFileSync(file, stl(moved, `${part}, ${thickness} mm sheet (${ctx.animal} box), mm`));
    console.log(`${file.slice(REPO.length + 1)}: ${tris.length} triangles, ${hi.map((v, k) => (v - lo[k]).toFixed(1)).join(' × ')} mm`);
  }
}
