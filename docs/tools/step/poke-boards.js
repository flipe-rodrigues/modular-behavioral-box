// Builds models/v2/poke-boards.glb: the v2 nose poke module with its two circuit boards in place.
// See README.md in this folder.
//
// The module's pieces come from models/v2/box.glb (the first poke module, in its own frame: its
// axis is z, the face disc at the lowest z, the animal's side). The boards come from the GLBs that
// convert.html made (laid flat, y up, millimetres under a 1/1000 node). Where they go:
// - The LED ring (45 mm across) sits in the spring plate's Ø45 hole with its LEDs against the face
//   disc, so they shine through the white acrylic. Its three two-pin socket headers stand out of
//   the hole through the outer plate's three slots (two opposite on y, one on -x), which turns it.
// - The sensor board plugs into the ring: its three two-pin headers point down at the same places.
//   It takes the place of the second back plate, which in the drawing has the board's outline and
//   is not acrylic; its parts and connectors face out of the box.
// - The first back plate has the header slots too, but on the drawing it is turned 90° from the
//   outer plate's; turned 90° clockwise its slots, and the cut-outs it shares with the outer
//   plate, line up. The drawings don't fix how the pieces turn, so this follows the boards.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const log = (...a) => { console.log(...a); document.querySelector('#log').textContent += a.join(' ') + '\n'; };
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = async (url) => (await loader.loadAsync(url)).scene;
const [box, sensor, ring] = await Promise.all(['../../models/v2/box.glb', '../../models/v2/pcb/poke-sensor-board.glb', '../../models/v2/pcb/poke-led-ring.glb'].map(load));

let module = null;
box.traverse((o) => { if (!module && o.name === 'poke_module-1') module = o; });
if (!module) throw new Error('no poke_module-1 in models/v2/box.glb');
box.updateMatrixWorld(true);
const toModule = new THREE.Matrix4().copy(module.matrixWorld).invert();
const MM = new THREE.Matrix4().makeScale(1000, 1000, 1000);

// the module's pieces in its own frame, in millimetres
const pieces = {};
for (const m of module.children) {
  const g = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(MM, new THREE.Matrix4().multiplyMatrices(toModule, m.matrixWorld)));
  const mesh = new THREE.Mesh(g, m.material);
  mesh.name = m.name;
  pieces[m.name.replace(/^poke_module_/, '')] = mesh;
}
const zOf = (k) => { const b = new THREE.Box3().setFromObject(pieces[k]); return [b.min.z, b.max.z]; };
const [, faceTop] = zOf('inner_layer');            // the face disc's outer side: the ring's LEDs rest on it
const [plate2Bottom] = zOf('back_plate_2');        // where the sensor board goes
pieces.back_plate_1.geometry.rotateZ(-Math.PI / 2); // turned 90° clockwise, to line up with the outer plate

// A board GLB in millimetres, its y (up, the side with its headers) along the module's +z. Its x
// goes to the module's -y and its z to -x, which puts the ring's opposite headers on y and the
// third on -x, where the outer plate's slots are.
const place = (scene, name, yAtZero) => {
  const board = scene.children[0];                 // the 1/1000 node
  board.scale.setScalar(1);
  const g = new THREE.Group();
  g.name = name;
  g.add(board);
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0));
  g.quaternion.setFromRotationMatrix(basis);
  g.position.set(0, 0, yAtZero);
  return g;
};
// The sensor board plugs into the ring: its pins ("Pino…") must stand where the ring's socket pins
// ("6130xx11821_PIN…") are. Each board was centred on its own outline, so line them up by the pins.
const pinCentre = (scene, re) => {
  scene.updateMatrixWorld(true);
  const c = new THREE.Vector3(); let n = 0;
  scene.traverse((o) => { if (re.test(o.name) && !re.test(o.parent?.name || '')) { const b = new THREE.Box3().setFromObject(o); c.add(b.getCenter(new THREE.Vector3())); n++; } });
  if (n !== 6) throw new Error(`expected 6 pins matching ${re}, found ${n}`);
  return c.divideScalar(n).multiplyScalar(1000);   // the GLB is in metres
};
const shift = pinCentre(ring, /^6130xx11821_PIN/).sub(pinCentre(sensor, /^Pino/));
const ringBoard = place(ring, 'poke LED ring circuit board', faceTop);                 // LEDs (y = 0) on the face disc
const sensorBoard = place(sensor, 'poke sensor circuit board', plate2Bottom - 9.0);    // board's underside (y = 9.0) where the plate was
sensorBoard.children[0].position.add(new THREE.Vector3(shift.x, 0, shift.z));
log(`sensor board moved ${shift.x.toFixed(2)}, ${shift.z.toFixed(2)} mm (board x, z) so that its pins meet the ring's sockets`);

// Each board becomes one part, so that it explodes whole: its meshes merged, one per colour, named
// after the board (the viewer counts a group of such meshes as one part). The boards' own entries in
// the viewer keep every component's name.
const solid = (g) => {
  g.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
  const byColour = new Map();
  g.traverse((o) => {
    if (!o.isMesh) return;
    const key = o.material.color.getHexString();
    if (!byColour.has(key)) byColour.set(key, { material: o.material, geos: [] });
    byColour.get(key).geos.push(o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
  });
  const merged = new THREE.Group();
  merged.name = g.name;
  merged.position.copy(g.position);
  merged.quaternion.copy(g.quaternion);
  let k = 0;
  for (const { material, geos } of byColour.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(geos.map((x) => (x.index ? x : x.toNonIndexed())), false), material);
    mesh.name = `${g.name}_${++k}`;
    merged.add(mesh);
  }
  return merged;
};

// Named as the box's are, so that the viewer's explode takes it apart along the poke's axis.
const out = new THREE.Group();
out.name = 'nose poke module-1';
for (const k of ['inner_layer', 'middle_layer', 'outer_layer', 'back_plate_1']) out.add(pieces[k]);
out.add(ringBoard, sensorBoard);
out.updateMatrixWorld(true);

// checks: the ring in the spring plate's hole, the boards' headers meeting
const bb = (o) => new THREE.Box3().setFromObject(o);
const ringBox = bb(ringBoard), sensorBox = bb(sensorBoard);
log(`face disc top z ${faceTop.toFixed(2)}, ring z ${ringBox.min.z.toFixed(2)}–${ringBox.max.z.toFixed(2)}, sensor board z ${sensorBox.min.z.toFixed(2)}–${sensorBox.max.z.toFixed(2)} mm`);
log(`ring ${(ringBox.max.x - ringBox.min.x).toFixed(2)} mm across, in the spring plate's hole`);

out.remove(ringBoard, sensorBoard);
out.add(solid(ringBoard), solid(sensorBoard));

// in the box's orientation (as the module sits in the wall), in metres
const holder = new THREE.Group();
holder.name = 'wall-1';
module.matrixWorld.decompose(new THREE.Vector3(), holder.quaternion, new THREE.Vector3());
const metres = new THREE.Group();
metres.scale.setScalar(0.001);
metres.add(out);
holder.add(metres);
const glb = await new GLTFExporter().parseAsync(holder, { binary: true });
log(`poke-boards.glb: ${(glb.byteLength / 1e6).toFixed(2)} MB`);
if (new URLSearchParams(location.search).has('save')) { await fetch('/out/poke-boards.glb', { method: 'PUT', body: glb }); log('saved'); }
log('done');
