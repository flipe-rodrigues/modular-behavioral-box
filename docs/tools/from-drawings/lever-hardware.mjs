// Builds docs/models/parts/lever-hardware.glb: the bought parts of the lever module: the steel
// paddle with its two screws and nuts, the pin the lever turns on, and the two magnets.
//
//   cd docs/tools/from-drawings && node lever-hardware.mjs
//
// Drawn at the sizes named in the module's file (docs/data/v3/modules/core/lever.json) and at the
// usual sizes of M2 screws and nuts; nothing here is measured. Everything below is in the module's
// own frame, [x, y, z]: x down in the wall, y across, z out of the box from the face disc's box
// side, with the lever at rest; it is turned into the components' frame on writing (y along the
// module's axis, see moduleComponents in docs/lib/geometry.js).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THREE, Scene, log } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../models/parts/lever-hardware.glb');

const TOP = -6.6, SCREWS = [-5.5, -14.5]; // the lever's upper edge; the screws' z
const indexed = (g) => { if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); return g; };
const place = (g) => indexed(g).applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
// a flat outline drawn as [y, z], d thick along x from x on
const upright = (shape, d, x) => place(new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 16 }).applyMatrix4(new THREE.Matrix4().set(0, 0, 1, x, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1)));
const circle = (r, y, z) => new THREE.Shape().absarc(y, z, r, 0, 2 * Math.PI, false);
const hole = (r, y, z) => new THREE.Path().absarc(y, z, r, 0, 2 * Math.PI, true);

const scene = new Scene({
  steel: { name: 'stainless steel', baseColorFactor: [0.64, 0.67, 0.7, 1], metallicFactor: 0.85, roughnessFactor: 0.32 },
  magnet: { name: 'magnet (nickel plated)', baseColorFactor: [0.8, 0.79, 0.76, 1], metallicFactor: 0.9, roughnessFactor: 0.2 },
});
const root = scene.node('lever hardware');
const add = (name, g, mat) => scene.add(root, name, { mesh: scene.mesh(name, g, mat) });

// the paddle: 40 × 17.5 × 1.5, corners R3, on the lever's upper edge
const W = 20, Z0 = -19, Z1 = -1.5, R = 3, T = 1.5, p = new THREE.Shape();
p.moveTo(-W + R, Z0).lineTo(W - R, Z0).absarc(W - R, Z0 + R, R, -Math.PI / 2, 0).lineTo(W, Z1 - R).absarc(W - R, Z1 - R, R, 0, Math.PI / 2)
  .lineTo(-W + R, Z1).absarc(-W + R, Z1 - R, R, Math.PI / 2, Math.PI).lineTo(-W, Z0 + R).absarc(-W + R, Z0 + R, R, Math.PI, 1.5 * Math.PI);
for (const z of SCREWS) p.holes.push(hole(1.1, 0, z));
add('paddle', upright(p, T, TOP - T), 'steel');
// two M2 × 5 button heads, down through the paddle into nuts in the lever's middle sheet
SCREWS.forEach((z, i) => {
  add(`screw ${i + 1} head`, upright(circle(1.9, 0, z), 1.2, TOP - T - 1.2), 'steel');
  add(`screw ${i + 1} shank`, upright(circle(0.97, 0, z), 5, TOP - T), 'steel');
  const nut = new THREE.Shape(Array.from({ length: 6 }, (_, k) => new THREE.Vector2(4 / Math.sqrt(3) * Math.cos(k * Math.PI / 3), z + 4 / Math.sqrt(3) * Math.sin(k * Math.PI / 3)))); // flats across z, held by the slot
  nut.holes.push(hole(1, 0, z));
  add(`nut ${i + 1}`, upright(nut, 1.6, -4.75), 'steel');
});
// the pin the lever turns on: Ø3 × 24, across the module
add('pin', place(new THREE.CylinderGeometry(1.5, 1.5, 24, 32).translate(-8, 0, 16)), 'steel');
// the magnets, facing each other: Ø4 × 3 in the lever, Ø4 × 5 in the holder above it
add('lever magnet', upright(circle(2, 0, 7.5), 3, -6.5), 'magnet');
add('fixed magnet', upright(circle(2, 0, 7.5), 5, -12.7), 'magnet');
scene.write(OUT, root, 'Lever hardware', 'modular-behavioral-box: the lever module’s bought parts (docs/tools/from-drawings/lever-hardware.mjs)');
log('paddle 40 × 17.5 × 1.5 mm, M2 × 5 screws and nuts, pin Ø3 × 24, magnets Ø4 × 3 and Ø4 × 5');
