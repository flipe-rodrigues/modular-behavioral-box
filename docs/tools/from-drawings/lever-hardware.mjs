// Builds the lever module's bought parts, docs/models/parts/lever-arm.glb: the two steel
// pins the lever turns on, which move with it.
//
//   cd docs/tools/from-drawings && node lever-hardware.mjs
//
// Drawn at the sizes named in the module's file (docs/data/v3/modules/core/lever.json).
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

const scene = new Scene({ steel: STEEL }), root = scene.node('lever arm hardware');
const add = (name, g) => scene.add(root, name, { mesh: scene.mesh(name, g, 'steel') });
// Ø2.5 × 12 parallel pins, such as RS 0270530: [x, y, z] of each middle. Two, end to end across the
// lever
[[8, -6, 6.35], [8, 6, 6.35]].forEach(([x, y, z], i) => add(`pin ${i + 1}`, place(new THREE.CylinderGeometry(1.25, 1.25, 11.98, 32).translate(x, y, z))));
scene.write(OUT('lever-arm'), root, 'Lever arm hardware', 'modular-behavioral-box: the bought parts that move with the lever (docs/tools/from-drawings/lever-hardware.mjs)');
log('two pins Ø2.5 × 12');
