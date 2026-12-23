// Builds the lever module's bought parts: docs/models/parts/lever-arm.glb, what moves with the lever
// (the steel paddle with its two screws and nuts, and the three steel dowels that outweigh it), and
// docs/models/parts/lever-fixed.glb, what stays (the pin it turns on, and the three pin headers that
// reach from the LED ring board to the sensor board, 10 mm further out than in the poke).
//
//   cd docs/tools/from-drawings && node lever-hardware.mjs
//
// Drawn at the sizes named in the module's file (docs/data/v3/modules/core/lever.json) and at the
// usual sizes of M2 screws and nuts and of 2.54 mm stacking headers; nothing here is measured.
// Everything below is in the module's own frame, [x, y, z]: x down in the wall, y across, z out of
// the box from the face disc's box side, with the lever at rest; it is turned into the components'
// frame on writing (y along the module's axis, see moduleComponents in docs/lib/geometry.js).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THREE, Scene, log } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = (name) => resolve(HERE, `../../models/parts/${name}.glb`);

const TOP = -6.6, SCREWS = [-5.5, -14.5]; // the lever's upper edge; the screws' z
const indexed = (g) => { if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); return g; };
const place = (g) => indexed(g).applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
// a flat outline drawn as [y, z], d thick along x from x on
const upright = (shape, d, x) => place(new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 16 }).applyMatrix4(new THREE.Matrix4().set(0, 0, 1, x, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1)));
const circle = (r, y, z) => new THREE.Shape().absarc(y, z, r, 0, 2 * Math.PI, false);
const hole = (r, y, z) => new THREE.Path().absarc(y, z, r, 0, 2 * Math.PI, true);

const STEEL = { name: 'stainless steel', baseColorFactor: [0.64, 0.67, 0.7, 1], metallicFactor: 0.85, roughnessFactor: 0.32 };
const across = (d, l, x, z) => place(new THREE.CylinderGeometry(d / 2, d / 2, l, 40).translate(x, 0, z)); // a round bar along y
let scene, root;
const add = (name, g, mat = 'steel') => scene.add(root, name, { mesh: scene.mesh(name, g, mat) });

/* --- what moves with the lever */
scene = new Scene({ steel: STEEL });
root = scene.node('lever arm hardware');
// the paddle: 40 × 17.5 × 1, corners R3, on the lever's upper edge
const W = 20, Z0 = -19, Z1 = -1.5, R = 3, T = 1, p = new THREE.Shape();
p.moveTo(-W + R, Z0).lineTo(W - R, Z0).absarc(W - R, Z0 + R, R, -Math.PI / 2, 0).lineTo(W, Z1 - R).absarc(W - R, Z1 - R, R, 0, Math.PI / 2)
  .lineTo(-W + R, Z1).absarc(-W + R, Z1 - R, R, Math.PI / 2, Math.PI).lineTo(-W, Z0 + R).absarc(-W + R, Z0 + R, R, Math.PI, 1.5 * Math.PI);
for (const z of SCREWS) p.holes.push(hole(1.1, 0, z));
add('paddle', upright(p, T, TOP - T));
// two M2 × 5 button heads, down through the paddle into nuts in the lever's middle sheet
SCREWS.forEach((z, i) => {
  add(`screw ${i + 1} head`, upright(circle(1.9, 0, z), 1.2, TOP - T - 1.2));
  add(`screw ${i + 1} shank`, upright(circle(0.97, 0, z), 5, TOP - T));
  const nut = new THREE.Shape(Array.from({ length: 6 }, (_, k) => new THREE.Vector2(4 / Math.sqrt(3) * Math.cos(k * Math.PI / 3), z + 4 / Math.sqrt(3) * Math.sin(k * Math.PI / 3)))); // flats across z, held by the slot
  nut.holes.push(hole(1, 0, z));
  add(`nut ${i + 1}`, upright(nut, 1.6, -4.75));
});
// the three Ø8 × 20 dowels in the lever's tail
[[-5.2, 24.3], [4.6, 22.7], [13, 19.3]].forEach(([x, z], i) => add(`dowel ${i + 1}`, across(8, 20, x, z)));
scene.write(OUT('lever-arm'), root, 'Lever arm hardware', 'modular-behavioral-box: the bought parts that move with the lever (docs/tools/from-drawings/lever-hardware.mjs)');

/* --- what stays */
scene = new Scene({ steel: STEEL, plastic: { name: 'black plastic', baseColorFactor: [0.05, 0.05, 0.055, 1], metallicFactor: 0, roughnessFactor: 0.6 }, brass: { name: 'gold plated pins', baseColorFactor: [0.83, 0.68, 0.33, 1], metallicFactor: 0.8, roughnessFactor: 0.35 } });
root = scene.node('lever fixed hardware');
add('pin', across(4, 24, -3.85, 7.5)); // Ø4 × 24, across the module
// 2-pin stacking headers, on the sensor board's pins (their plastic ends at z = 27) and into the LED
// ring board's sockets (from z = 16.7): 8.5 mm of plastic, tails cut to 8 mm
const box = (w, d, h, x, y, z) => place(new THREE.BoxGeometry(w, d, h).translate(x, y, z));
[[0, 19.05], [0, -18.99], [-19, 0]].forEach(([x, y], i) => { const flat = x !== 0;
  add(`stacking header ${i + 1}`, box(flat ? 5.1 : 2.5, flat ? 2.5 : 5.1, 8.5, x, y, 22.75), 'plastic');
  for (const s of [-1, 1]) add(`stacking header ${i + 1} tail ${(s + 3) / 2}`, box(0.6, 0.6, 8, x + (flat ? s * 1.27 : 0), y + (flat ? 0 : s * 1.27), 14.5), 'brass'); });
scene.write(OUT('lever-fixed'), root, 'Lever fixed hardware', 'modular-behavioral-box: the lever’s pin and longer headers (docs/tools/from-drawings/lever-hardware.mjs)');
log('moving: paddle 40 × 17.5 × 1 mm, M2 × 5 screws and nuts, three dowels Ø8 × 20; fixed: pin Ø4 × 24, three stacking headers');
