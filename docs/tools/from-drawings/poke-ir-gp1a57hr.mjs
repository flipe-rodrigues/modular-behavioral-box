// Builds docs/models/parts/poke-ir-gp1a57hr.glb: the poke's IR emitter and receiver, the two arms
// of a Sharp GP1A57HR slotted photointerrupter cut apart (the sensor board's footprint is
// GP1A57HR_CUT5) and soldered 25.3 mm apart, so that the beam crosses the poke hole instead of
// the interrupter's 10 mm slot. The board's STEP file (v2/rat poke simple v2.0.step) has their
// footprint but not their bodies, so they are drawn here:
//
//   cd docs/tools/from-drawings && node poke-ir-gp1a57hr.mjs
//
// Sizes, estimated from photographs of a soldered board, with the RJ jack beside them (it stands
// 16.6 mm off the board in its STEP model) as the scale: each arm stands about 14.7 mm off the
// board's underside, and is about 4.2 × 4.9 mm across, the size of the holes the outer plate and
// the first back plate have for them (4.3 × 5.0). With the board on the first back plate, that
// puts each arm's end 0.3 mm short of the face disc, and its window (on the face toward the other
// arm, 2.5 mm from its end; where it is exactly, and its size, are not measured) in the spring
// plate's layer, in the lens's notch, looking across the lens's Ø18 hole.
//
// The frame is the components' (see moduleComponents in docs/lib/geometry.js), placed with no
// turn at the module's centre: y along the module's axis, y = 0 at the sensor board's underside
// (the face of the first back plate), the arms toward -y; z = -(the module's y). Millimetres,
// written in metres.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THREE, Scene } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../models/parts/poke-ir-gp1a57hr.glb');

export const ARM = { length: 14.7, wide: 4.9, deep: 4.2, at: 12.66 }; // at: the arm's centre from the module's axis
const WINDOW = { w: 1.4, h: 1.6, from: 2.5, proud: 0.08 };

const scene = new Scene({
  housing: { name: 'black PBT (GP1A57HR housing)', baseColorFactor: [0.035, 0.035, 0.04, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  window: { name: 'IR window', baseColorFactor: [0.16, 0.12, 0.13, 1], metallicFactor: 0, roughnessFactor: 0.15 },
});
const root = scene.node('GP1A57HR emitter and receiver');
for (const [k, side] of [[1, 'arm at the module’s -y'], [-1, 'arm at the module’s +y']]) {
  const z = k * ARM.at; // model z = -(module y)
  const arm = new THREE.BoxGeometry(ARM.wide, ARM.length, ARM.deep).translate(0, -ARM.length / 2, z);
  // the window, on the face toward the module's axis
  const face = z - Math.sign(z) * ARM.deep / 2;
  const win = new THREE.BoxGeometry(WINDOW.w, WINDOW.h, WINDOW.proud * 2).translate(0, -ARM.length + WINDOW.from, face);
  scene.add(root, `GP1A57HR ${side}`, { mesh: scene.mesh(`GP1A57HR ${side}`, arm, 'housing') });
  scene.add(root, `GP1A57HR ${side} window`, { mesh: scene.mesh(`GP1A57HR ${side} window`, win, 'window') });
}
scene.write(OUT, root, 'GP1A57HR emitter and receiver', 'modular-behavioral-box: the poke’s IR emitter and receiver, a GP1A57HR cut in two, sized from photographs (docs/tools/from-drawings/poke-ir-gp1a57hr.mjs)');
