// The LED rings, lit (box editor): a module whose circuit board carries a ring of RGB LEDs (the
// Poke and the Light; "leds" on the component in the module file) glows in the colour the box
// file's "lights" gives its slot. The LEDs shine through the white face disc, so its inner side
// shows them as a soft ring; the LEDs themselves light up on the board; and a light in front of
// the module colours the box round it. Only for looks: nothing cut depends on it.
import * as THREE from 'three';

const MAX_LIGHTS = 8; // light sources in the scene at once; more rings than that share them
const REACH = 45;     // how far in front of the face disc a ring's light source stands, mm
const POWER = 900;    // its strength, and how fast it falls off with distance (as in the v1 box: mostly near the ring)
const FALL = 1.5;

// The sources cast no shadows, so by themselves they would shine through the walls, on the cameras
// and boards behind them. A material passed to insideOnly takes their light only as far out as the
// walls' inner layer (in the box's own frame, which is the world's), wherever the piece is.
const limit = { value: new THREE.Vector3(1e9, 1e9, 1e9) };
const CALL = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
export function insideOnly(material) {
  material.userData.insideOnly = true;
  material.onBeforeCompile = (shader) => {
    const chunk = THREE.ShaderChunk.lights_fragment_begin;
    if (!chunk.includes(CALL)) { console.warn('ring-lights: three.js changed its point lights, so the rings shine through the walls'); return; }
    shader.uniforms.ringLimit = limit;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 ringLimit;')
      .replace('#include <lights_fragment_begin>', chunk.replace(CALL, `${CALL}
		directLight.color *= float( all( lessThan( abs( transpose( mat3( viewMatrix ) ) * ( geometryPosition - viewMatrix[ 3 ].xyz ) ), ringLimit ) ) );`));
  };
  material.customProgramCacheKey = () => 'insideOnly';
  return material;
}
const inside = new WeakMap(); // a material -> its insideOnly copy, shared by every piece that uses it
// Gives every piece of the box that isn't wholly in the walls' inner layer (those face the light,
// and keep it when the box is exploded) its insideOnly material. half: half the box's inside; T: the sheet.
function keepInside(root, half, T) {
  limit.value.set(...half.map((h) => h + T));
  const reach = limit.value.clone().addScalar(0.1), b = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o.userData.glow || o.userData.pick || o.material.userData.insideOnly) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    if (['x', 'y', 'z'].every((k) => Math.max(-b.min[k], b.max[k]) <= reach[k])) return;
    if (!inside.has(o.material)) inside.set(o.material, insideOnly(o.material.clone()));
    o.material = inside.get(o.material);
  });
}

const textures = new Map();
// A picture of the ring, size mm across: each LED a soft spot, whitish in the middle. hole: the
// radius of the hole in the face disc; blur: how wide a spot is.
function ringTexture(color, leds, size, blur, hole) {
  const k = [color, leds.count, leds.radius, size, blur, hole].join('|');
  if (textures.has(k)) return textures.get(k);
  const N = 256, c = document.createElement('canvas'), g = c.getContext('2d'), mm = N / size, rgb = new THREE.Color(color);
  c.width = c.height = N;
  const css = (t, a) => { const x = rgb.clone().lerp(new THREE.Color('#ffffff'), t); return `rgba(${[x.r, x.g, x.b].map((v) => Math.round(255 * THREE.MathUtils.clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055, 0, 1))).join(',')},${a})`; };
  for (let i = 0; i < leds.count; i++) {
    const a = (2 * Math.PI * i) / leds.count, x = N / 2 + leds.radius * mm * Math.cos(a), y = N / 2 + leds.radius * mm * Math.sin(a), r = blur * mm;
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, css(0.55, 0.95)); s.addColorStop(0.25, css(0.2, 0.7)); s.addColorStop(1, css(0, 0));
    g.fillStyle = s;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  if (hole) { g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; g.beginPath(); g.arc(N / 2, N / 2, hole * mm, 0, 2 * Math.PI); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  textures.set(k, t);
  return t;
}
function glow(color, leds, size, blur, hole, z) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: ringTexture(color, leds, size, blur, hole), transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  m.position.z = z;
  m.renderOrder = 2;
  m.raycast = () => {};
  m.userData.noCap = m.userData.glow = true;
  return m;
}

// Lights the rings of the box under root. colorOf(wall, slot): '#rrggbb', or null for a ring that
// is off; ringOf(wall, slot): { count, radius, hole } of the ring of the module there, or null.
// half and T: see keepInside.
export function lightRings(root, colorOf, ringOf, half, T) {
  const lit = [];
  root.traverse((o) => {
    const s = o.userData.slot, color = s && colorOf(s.face, s.key), leds = color && ringOf(s.face, s.key);
    const face = leds && o.children.find((c) => / inner layer$/.test(c.name)); // the face disc
    if (face) lit.push({ o, color, leds, face });
  });
  for (const { o, color, leds, face } of lit) {
    const board = o.children.find((c) => /LED ring/.test(c.name));
    // on the face disc's inner side, soft; it moves with the disc when the box is exploded
    face.add(glow(color, leds, 2 * leds.disc, 8, leds.hole, -0.25));
    // on the LEDs themselves (the board's model has its y along the module's axis)
    if (board) { const g = glow(color, leds, 2 * leds.radius + 8, 2.6, 0, 0); g.rotation.x = Math.PI / 2; g.position.set(0, leds.at, 0); board.add(g); }
  }
  if (lit.length) keepInside(root, half, T);
  // the light they give: one source each, or, past MAX_LIGHTS, one for each run of neighbours
  const n = Math.min(MAX_LIGHTS, lit.length), per = lit.length / n;
  for (let i = 0; i < n; i++) {
    const group = lit.slice(Math.round(i * per), Math.round((i + 1) * per)), mid = new THREE.Vector3(), sum = new THREE.Color(0, 0, 0);
    root.updateMatrixWorld(true);
    for (const { o, color, face } of group) {
      mid.add(o.localToWorld(new THREE.Vector3(0, 0, face.position.z - REACH)));
      const c = new THREE.Color(color);
      sum.r += c.r; sum.g += c.g; sum.b += c.b;
    }
    const light = new THREE.PointLight(sum.multiplyScalar(1 / group.length), POWER * group.length ** 0.7, 0, FALL);
    light.position.copy(mid.multiplyScalar(1 / group.length));
    root.add(light);
  }
  return lit.length;
}
