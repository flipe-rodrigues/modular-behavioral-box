// Builds docs/models/parts/visaton-k36wp.glb: the speaker the speaker module holds, a Visaton
// K 36 WP, 8 Ω (art. no. 2912; Farnell 1675520), from the dimension drawing on its data sheet
// (visaton.de, "K 36 WP", drawing of 28.09.2022). Visaton publishes no 3D model of it.
//
//   cd docs/tools/from-drawings && node speaker-k36wp.mjs
//
// From the drawing: a Ø36 ± 0.3 front rim, a Ø33.8 ± 0.2 basket behind it, 6.2 ± 0.3 deep in
// all (under 6.5 with the solder tabs); the rim is 1.5 thick and the basket ends 3.3 from the
// front. Not on the drawing, so drawn by eye: the magnet's diameter (about Ø22), the diaphragm's
// shape and the solder tabs. The front's 31 mm opening is the data sheet's cutout diameter.
//
// The frame is the components' (see moduleComponents in docs/lib/geometry.js): the speaker's axis
// is y, its front at y = 0 and its back toward +y; millimetres, written in metres.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THREE, Scene, log } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../models/parts/visaton-k36wp.glb');

const RIM = 18, RIM_T = 1.5, BASKET = 16.9, BASKET_END = 3.3, DEPTH = 6.2, OPENING = 15.5, MAGNET = 11;
const lathe = (pts) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 96);
const parts = {
  // ABS basket: the front rim round the opening, the basket, and its back round the magnet
  basket: lathe([[OPENING, 0.7], [OPENING, 0], [RIM, 0], [RIM, RIM_T], [BASKET, RIM_T], [BASKET, BASKET_END], [MAGNET, BASKET_END], [MAGNET, 1.4], [OPENING, 0.7]]),
  // Mylar diaphragm, a shallow cone with a dome in the middle
  diaphragm: lathe([[OPENING, 0.7], [11, 1.0], [7.2, 1.25], [6.8, 1.2], [5, 0.85], [2.5, 0.62], [0, 0.55]]),
  // the magnet, behind the basket
  magnet: lathe([[MAGNET, BASKET_END], [MAGNET, DEPTH - 0.4], [MAGNET - 0.4, DEPTH], [0, DEPTH]]),
};
// two solder tabs on the basket's back, near its rim, reaching just under 6.5 mm
const tabs = [-2.2, 2.2].map((x) => new THREE.BoxGeometry(1.6, 3.1, 0.3).translate(x, BASKET_END + 1.55, -(BASKET - 2.2)));

const scene = new Scene({
  basket: { name: 'ABS black', baseColorFactor: [0.03, 0.03, 0.035, 1], metallicFactor: 0, roughnessFactor: 0.55 },
  diaphragm: { name: 'Mylar', baseColorFactor: [0.12, 0.12, 0.13, 1], metallicFactor: 0, roughnessFactor: 0.35, doubleSided: true },
  magnet: { name: 'steel', baseColorFactor: [0.35, 0.36, 0.38, 1], metallicFactor: 0.8, roughnessFactor: 0.4 },
  tab: { name: 'tinned brass', baseColorFactor: [0.78, 0.76, 0.7, 1], metallicFactor: 0.9, roughnessFactor: 0.3 },
});
const root = scene.node('Visaton K 36 WP loudspeaker');
for (const [k, g] of Object.entries(parts)) scene.add(root, k, { mesh: scene.mesh(k, g, k) });
tabs.forEach((g, i) => scene.add(root, `solder tab ${i + 1}`, { mesh: scene.mesh(`solder tab ${i + 1}`, g, 'tab') }));
scene.write(OUT, root, 'Visaton K 36 WP', 'modular-behavioral-box: Visaton K 36 WP, 8 ohm, from its data sheet drawing (docs/tools/from-drawings/speaker-k36wp.mjs)');
log(`front rim Ø${2 * RIM}, basket Ø${2 * BASKET} to ${BASKET_END} mm, ${DEPTH} mm deep`);
