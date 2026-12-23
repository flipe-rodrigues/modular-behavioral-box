// Builds docs/models/parts/adafruit-4566-aht20.glb: what the temperature and humidity module holds,
// an Adafruit AHT20 breakout (product 4566, STEMMA QT) with its cable's plug, its three screws
// and their nuts.
//
//   cd docs/tools/from-drawings && node aht20-4566.mjs
//
// The board's outline, holes, slots and part positions are from Adafruit's board file (EagleCAD, by
// Limor Fried/Ladyada for Adafruit Industries, CC BY-SA 3.0:
// https://github.com/adafruit/Adafruit-AHT20-PCB): 25.4 × 17.78 mm, corners R2.54, four Ø2.5 holes
// 20.32 × 12.7 mm apart, the sensor 1.27 mm off the middle, with a slot on three of its sides.
// Not in it, so taken from the parts' usual sizes and not measured: the board's thickness (1.6), the
// connectors' height (2.95, JST SH side entry), the plug, the wires, the screws and
// the nuts. Newer
// boards (from revision C) also have a jumper beside the LED.
//
// The frame is the components' (moduleComponents in docs/lib/geometry.js): y along the module's axis,
// out of the box. Everything below is in the module's own frame seen from outside, [x, y, z], turned
// into that on writing; z = 0 is the board's sensor side, against the clear X, and the sensor is
// on the axis. Seen from outside the board shows its back, a quarter turn round: its right connector
// points down, where the cable leaves.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THREE, Scene, log } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../models/parts/adafruit-4566-aht20.glb');

const PCB_T = 1.6, SENSOR = [12.7, 10.16], SHEET = 5; // the cap behind the board, the X before it
// board file [x, y] (sensor side up) -> module [x, y], seen from outside
const B = (x, y) => [SENSOR[1] - y, SENSOR[0] - x];

const indexed = (g) => { if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); return g; };
// [x, y, z] of the module -> the components' frame
const place = (g) => indexed(g).applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
const box = (w, h, d, x, y, z) => place(new THREE.BoxGeometry(w, h, d).translate(x, y, z + d / 2)); // z: its lower side
const disc = (r, d, x, y, z, seg = 40) => place(new THREE.CylinderGeometry(r, r, d, seg).rotateX(Math.PI / 2).translate(x, y, z + d / 2));
const hole = (r, [x, y]) => new THREE.Path().absarc(x, y, r, 0, 2 * Math.PI, true);

// the board
const W = 17.78, L = 25.4, R = 2.54, [bx, by] = B(L / 2, W / 2);
const s = new THREE.Shape(), x0 = bx - W / 2, x1 = bx + W / 2, y0 = by - L / 2, y1 = by + L / 2;
s.moveTo(x0 + R, y0).lineTo(x1 - R, y0).absarc(x1 - R, y0 + R, R, -Math.PI / 2, 0).lineTo(x1, y1 - R).absarc(x1 - R, y1 - R, R, 0, Math.PI / 2)
  .lineTo(x0 + R, y1).absarc(x0 + R, y1 - R, R, Math.PI / 2, Math.PI).lineTo(x0, y0 + R).absarc(x0 + R, y0 + R, R, Math.PI, 1.5 * Math.PI);
const HOLES = [[2.54, 15.24], [22.86, 15.24], [2.54, 2.54], [22.86, 2.54]].map(([x, y]) => B(x, y));
for (const h of HOLES) s.holes.push(hole(1.25, h));
for (let i = 0; i < 4; i++) s.holes.push(hole(0.5, B(12.7 + (i - 1.5) * 2.54, 2.54))); // the pin header's
{ // the slot on three sides of the sensor, 1.016 wide
  const k = 0.508, pts = [[10.16 - k, 7.62], [10.16 - k, 12.7 + k], [15.24 + k, 12.7 + k], [15.24 + k, 7.62], [15.24 - k, 7.62], [15.24 - k, 12.7 - k], [10.16 + k, 12.7 - k], [10.16 + k, 7.62]];
  s.holes.push(new THREE.Path(pts.map(([x, y]) => new THREE.Vector2(...B(x, y)))));
}
const pcb = place(new THREE.ExtrudeGeometry(s, { depth: PCB_T, bevelEnabled: false, curveSegments: 16 }));

const scene = new Scene({
  pcb: { name: 'circuit board (black)', baseColorFactor: [0.03, 0.035, 0.05, 1], metallicFactor: 0, roughnessFactor: 0.5 },
  gold: { name: 'gold plating', baseColorFactor: [0.83, 0.66, 0.3, 1], metallicFactor: 0.9, roughnessFactor: 0.35 },
  sensor: { name: 'AHT20 sensor', baseColorFactor: [0.85, 0.86, 0.87, 1], metallicFactor: 0.4, roughnessFactor: 0.45 },
  part: { name: 'chip parts', baseColorFactor: [0.3, 0.25, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  jst: { name: 'JST SH connector', baseColorFactor: [0.08, 0.08, 0.085, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  plug: { name: 'JST SH plug', baseColorFactor: [0.9, 0.89, 0.85, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  black: { name: 'wire, black (GND)', baseColorFactor: [0.02, 0.02, 0.02, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  red: { name: 'wire, red (V+)', baseColorFactor: [0.7, 0.03, 0.03, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  blue: { name: 'wire, blue (SDA)', baseColorFactor: [0.03, 0.12, 0.6, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  yellow: { name: 'wire, yellow (SCL)', baseColorFactor: [0.85, 0.65, 0.03, 1], metallicFactor: 0, roughnessFactor: 0.6 },
  nylon: { name: 'nylon screws and nuts M2', baseColorFactor: [0.85, 0.51, 0.17, 1], metallicFactor: 0, roughnessFactor: 0.6 }, // as the box's other nylon screws
});
const root = scene.node('Adafruit 4566 AHT20 circuit board');
const add = (name, g, mat) => scene.add(root, name, { mesh: scene.mesh(name, g, mat) });
add('board', pcb, 'pcb');
const ring = (r0, r1, [x, y], z) => { const h = new THREE.Shape().absarc(x, y, r1, 0, 2 * Math.PI, false); h.holes.push(hole(r0, [x, y])); return place(new THREE.ExtrudeGeometry(h, { depth: 0.03, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, z)); };
[...HOLES.map((h) => [1.25, 1.6, h]), ...[0, 1, 2, 3].map((i) => [0.5, 0.96, B(12.7 + (i - 1.5) * 2.54, 2.54)])].forEach(([a, b, h], i) => { add(`pad ${i + 1} back`, ring(a, b, h, PCB_T), 'gold'); add(`pad ${i + 1} front`, ring(a, b, h, -0.03), 'gold'); });
add('AHT20 sensor', box(3, 3, 1, 0, 0, -1), 'sensor');
// chip parts [board x, y, size along x, along y, height]
[[8.255, 5.588, 2, 1.25, 1.25], [12.7, 6.35, 0.8, 1.6, 0.8], [17.907, 9.652, 1.6, 3.2, 0.6], [3.556, 12.573, 0.8, 1.6, 0.7], [6.731, 8.636, 0.8, 1.6, 0.5]]
  .forEach(([x, y, w, h, t], i) => add(`chip part ${i + 1}`, box(h, w, t, ...B(x, y), -t), 'part'));
const JST_H = 2.95, [cx] = B(0, 8.89);
for (const [i, a, b] of [[1, 20.63, 24.88], [2, 0.52, 4.77]]) add(`connector ${i}`, box(6.1, b - a, JST_H, cx, B((a + b) / 2, 0)[1], -JST_H), 'jst');
// the cable in the connector that points down: its plug, and four wires that turn out of the wall
const top = B(24.88, 0)[1], zc = -JST_H / 2;
add('plug', box(5, 2.3, 2.4, cx, top - 1.15, zc - 1.2), 'plug');
['black', 'red', 'blue', 'yellow'].forEach((c, i) => {
  const x = cx + (i - 1.5), y = top - 2.3, p = [[x, y + 0.3, zc], [x, y - 1.5, zc], [x, y - 3.5, zc + 0.6], [x, y - 4.7, zc + 3], [x, y - 5, zc + 9], [x, y - 5.5, zc + 16]];
  add(`wire ${i + 1}`, place(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p.map((v) => new THREE.Vector3(...v))), 40, 0.45, 10)), c);
});
// three M2 × 16 pan heads through the cap, the board and the X, into nuts caged in the spring plate,
// against the X; the fourth hole stays free: the LED beside it needs the room
HOLES.filter(([x, y]) => !(x < 0 && y > 0)).forEach(([x, y], i) => {
  add(`screw ${i + 1} head`, disc(1.9, 1.6, x, y, PCB_T + SHEET), 'nylon');
  add(`screw ${i + 1} shank`, disc(0.95, 16, x, y, PCB_T + SHEET - 16), 'nylon');
  // 3.9 across flats, a little under the pocket's 4
  const nut = new THREE.Shape(Array.from({ length: 6 }, (_, k) => new THREE.Vector2(x + 3.9 / Math.sqrt(3) * Math.sin(k * Math.PI / 3), y + 3.9 / Math.sqrt(3) * Math.cos(k * Math.PI / 3))));
  nut.holes.push(hole(1, [x, y]));
  add(`nut ${i + 1}`, place(new THREE.ExtrudeGeometry(nut, { depth: 1.6, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -SHEET - 1.6)), 'nylon');
});
scene.write(OUT, root, 'Adafruit 4566 AHT20', 'modular-behavioral-box: Adafruit AHT20 breakout (product 4566), from its board file (CC BY-SA 3.0, Adafruit Industries) (docs/tools/from-drawings/aht20-4566.mjs)');
log(`screw holes at ${HOLES.map((h) => `[${h.map((v) => v.toFixed(2))}]`).join(' ')}; board middle [${bx.toFixed(2)}, ${by.toFixed(2)}]; cable at x ${cx.toFixed(2)}`);
