// Builds the lever module's bought parts: docs/models/parts/lever-arm.glb, what moves with the lever
// (the two steel pins it turns on, glued into it), and docs/models/parts/lever-fixed.glb, what stays
// (the three pin headers that reach from the LED ring board to the sensor board, 10 mm further out
// than in the poke).
//
//   cd docs/tools/from-drawings && node lever-hardware.mjs
//
// Drawn at the sizes named in the module's file (docs/data/v3/modules/core/lever.json) and at the
// usual sizes of 2.54 mm stacking headers; nothing here is measured.
// Everything below is in the module's own frame, [x, y, z]: x down in the wall, y across, z out of
// the box from the face disc's box side, with the lever at rest; it is turned into the components'
// frame on writing (y along the module's axis, see moduleComponents in docs/lib/geometry.js).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THREE, Scene, log } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = (name) => resolve(HERE, `../../models/parts/${name}.glb`);

const indexed = (g) => { if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); return g; };
const place = (g) => indexed(g).applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
const STEEL = { name: 'stainless steel', baseColorFactor: [0.64, 0.67, 0.7, 1], metallicFactor: 0.85, roughnessFactor: 0.32 };
let scene, root;
const add = (name, g, mat = 'steel') => scene.add(root, name, { mesh: scene.mesh(name, g, mat) });

/* --- what moves with the lever */
scene = new Scene({ steel: STEEL });
root = scene.node('lever arm hardware');
// two Ø2.5 × 12 pins, end to end across the lever (parallel pins, such as RS 0270530)
for (const s of [-1, 1]) add(`pin ${(s + 3) / 2}`, place(new THREE.CylinderGeometry(1.25, 1.25, 11.98, 32).translate(0, s * 6, 8)));
scene.write(OUT('lever-arm'), root, 'Lever arm hardware', 'modular-behavioral-box: the bought parts that move with the lever (docs/tools/from-drawings/lever-hardware.mjs)');

/* --- what stays */
scene = new Scene({ plastic: { name: 'black plastic', baseColorFactor: [0.05, 0.05, 0.055, 1], metallicFactor: 0, roughnessFactor: 0.6 }, brass: { name: 'gold plated pins', baseColorFactor: [0.83, 0.68, 0.33, 1], metallicFactor: 0.8, roughnessFactor: 0.35 } });
root = scene.node('lever fixed hardware');

// 2-pin stacking headers, on the sensor board's pins (their plastic ends at z = 27) and into the LED
// ring board's sockets (from z = 16.7): 8.5 mm of plastic, tails cut to 8 mm
const box = (w, d, h, x, y, z) => place(new THREE.BoxGeometry(w, d, h).translate(x, y, z));
[[0, 19.05], [0, -18.99], [-19, 0]].forEach(([x, y], i) => { const flat = x !== 0;
  add(`stacking header ${i + 1}`, box(flat ? 5.1 : 2.5, flat ? 2.5 : 5.1, 8.5, x, y, 22.75), 'plastic');
  for (const s of [-1, 1]) add(`stacking header ${i + 1} tail ${(s + 3) / 2}`, box(0.6, 0.6, 8, x + (flat ? s * 1.27 : 0), y + (flat ? 0 : s * 1.27), 14.5), 'brass'); });
scene.write(OUT('lever-fixed'), root, 'Lever fixed hardware', 'modular-behavioral-box: the lever’s longer headers (docs/tools/from-drawings/lever-hardware.mjs)');
log('moving: two pins Ø2.5 × 12; fixed: three stacking headers');
