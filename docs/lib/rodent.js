// To-scale rats and mice for the viewer, in millimetres, standing on the ground (y = 0), nose
// towards +x. Each loads a model from models/animals/ (see the README there for sources and
// licences); if that fails, a simple one built from a few smooth shapes stands in.
import * as THREE from 'three';

// Typical adult lab animals: head-and-body length, tail length (mm), and the look of the stand-in.
export const RODENTS = {
  rat: {
    name: 'Rat', body: 220, tail: 190, // adult Long-Evans, about 350 g
    fur: '#b9aa9a', ear: 0.055, eye: 0.012, girth: 0.19, note: 'adult Long-Evans rat, about 350 g: 22 cm head and body',
    model: 'models/animals/rat-long-evans.glb',
    // its tail, straight out behind in the model, is curled round its rump and along its left
    // side (curlTail) so that it fits a 5-slot box: it starts at x = -112 mm
    curl: { base: -112, radius: 26, lead: 14 },
    credit: { what: 'Rat', title: 'Lab Rat', by: 'victorberdugo1', href: 'https://sketchfab.com/3d-models/lab-rat-9f1e720a87ac40e7bda7096d760cced7', license: 'CC BY 4.0', licenseHref: 'https://creativecommons.org/licenses/by/4.0/', changed: 'Long-Evans coat added, tail curled' },
  },
  mouse: {
    name: 'Mouse', body: 90, tail: 85, // adult C57BL/6, about 25 g
    fur: '#3b3734', ear: 0.085, eye: 0.02, girth: 0.2, note: 'C57BL/6 mouse, female, 146 days, 22 g: a 3D scan at its own size',
    model: 'models/animals/mouse-c57bl6.glb',
    credit: { what: 'Mouse', title: 'C57BL/6 scan', by: 'Matt Gaidica (Neurotech Hub, with the Papouin Lab), © 2026 Washington University in St. Louis', href: 'https://sketchfab.com/3d-models/7d952a75faf74cbfa3a82e7406b3dc50', license: 'CC BY-NC-SA 4.0', licenseHref: 'https://creativecommons.org/licenses/by-nc-sa/4.0/', changed: 'reduced' },
  },
};

// The animal's model, standing on y = 0; the simple stand-in if it can't be loaded.
export async function loadRodent(kind, loader) {
  const sp = RODENTS[kind];
  try {
    const gltf = await loader.loadAsync(sp.model);
    const rodent = new THREE.Group();
    rodent.name = sp.name;
    rodent.add(gltf.scene);
    rodent.updateMatrixWorld(true);
    if (sp.curl) gltf.scene.traverse((o) => { if (o.isMesh) curlTail(o.geometry, sp.curl); });
    rodent.updateMatrixWorld(true);
    gltf.scene.position.y -= new THREE.Box3().setFromObject(rodent).min.y;
    rodent.userData = { kind, note: sp.note, credit: sp.credit };
    return rodent;
  } catch (e) {
    console.warn(`${sp.name}: ${sp.model} did not load, showing a simple stand-in`, e);
    return makeRodent(kind);
  }
}
const PINK = '#d8a19c';

// Curls a tail that runs straight out behind (toward -x from x = base) round the rump and
// forward along the animal's side, in the ground's plane: its centre line keeps its length and
// its height, its section keeps its shape. The line leaves the base straight for lead mm, turns
// half round on a circle of the given radius, and runs forward. Changes the geometry in place.
export function curlTail(geo, { base, radius, lead }) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  if (!pos) return;
  // the tail's centre line: the middle of its section, every 3 mm along x
  const STEP = 3, bins = new Map();
  let xmin = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    if (x >= base) continue;
    xmin = Math.min(xmin, x);
    const b = Math.floor((base - x) / STEP), m = bins.get(b) ?? { lo: Infinity, hi: -Infinity };
    m.lo = Math.min(m.lo, pos.getZ(i)); m.hi = Math.max(m.hi, pos.getZ(i));
    bins.set(b, m);
  }
  if (!isFinite(xmin)) return;
  const nb = Math.floor((base - xmin) / STEP) + 1, zc = [];
  for (let b = 0; b < nb; b++) { const m = bins.get(b); zc.push(m ? (m.lo + m.hi) / 2 : zc[b - 1] ?? 0); }
  const smooth = zc.map((_, b) => { let t = 0, n = 0; for (let k = b - 2; k <= b + 2; k++) if (zc[k] != null) { t += zc[k]; n++; } return t / n; });
  const zAt = (x) => { const f = (base - x) / STEP, b = Math.min(nb - 1, Math.max(0, Math.floor(f))), c = Math.min(nb - 1, b + 1), t = f - b; return smooth[b] * (1 - t) + smooth[c] * t; };
  const z0 = smooth[0];
  // length along the centre line, from the base: u(x)
  const uAt = [0];
  for (let b = 1; b < nb; b++) uAt.push(uAt[b - 1] + Math.hypot(STEP, smooth[b] - smooth[b - 1]));
  const lenAt = (x) => { const f = (base - x) / STEP, b = Math.min(nb - 2, Math.max(0, Math.floor(f))); return uAt[b] + (f - b) * (uAt[b + 1] - uAt[b]); };
  // the curled line: heading from -x (angle π) turning toward -z, then forward (+x)
  const D = 0.5, total = uAt[nb - 1] + STEP, path = [];
  const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)), RAMP = 12;
  let x = base, z = z0, turn = 0, downAt = null;
  for (let u = 0; u <= total + D; u += D) {
    path.push([x, z, turn]);
    let k = ease((u - lead) / RAMP) / radius;
    if (downAt == null && turn >= Math.PI - RAMP / 2 / radius) downAt = u;
    if (downAt != null) k *= 1 - ease((u - downAt) / RAMP);
    turn += k * D;
    x += Math.cos(Math.PI + turn) * D; z += Math.sin(Math.PI + turn) * D;
  }
  const at = (u) => { const f = Math.min(path.length - 1.001, Math.max(0, u / D)), i = Math.floor(f), t = f - i, a = path[i], b = path[i + 1]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
  for (let i = 0; i < pos.count; i++) {
    const x0 = pos.getX(i);
    if (x0 >= base) continue;
    const u = lenAt(x0), [cx, cz, phi] = at(u);
    // the offset across the line (at the base, from the line's start: no seam with the rump)
    const w = 1 - ease(u / lead), d = pos.getZ(i) - zAt(x0) + w * (zAt(x0) - z0);
    const c = Math.cos(phi), s = Math.sin(phi);
    pos.setX(i, cx - d * s);
    pos.setZ(i, cz + d * c);
    if (nor) { const nx = nor.getX(i), nz = nor.getZ(i); nor.setX(i, nx * c - nz * s); nor.setZ(i, nx * s + nz * c); }
  }
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

// The stand-in: a rodent of head-and-body length 1 is built, then scaled to its size.
export function makeRodent(kind) {
  const sp = RODENTS[kind];
  const L = sp.body, g = sp.girth;
  const mat = (color, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
  const fur = mat(sp.fur), skin = mat(PINK, 0.6), eyeMat = mat('#0b0b0c', 0.2);
  const rodent = new THREE.Group();
  rodent.name = sp.name;
  const unit = new THREE.Group(); // built at length 1
  unit.scale.setScalar(L);
  rodent.add(unit);

  // Body and head: a lathe round the long axis, from the rump (s = 0) to the nose (s = 1).
  const prof = [
    [0, 0], [0.04, 0.62], [0.1, 0.86], [0.2, 0.98], [0.3, 1], [0.42, 0.95], [0.55, 0.8],
    [0.64, 0.64], [0.7, 0.6], [0.76, 0.6], [0.84, 0.48], [0.92, 0.3], [0.97, 0.15], [1, 0],
  ];
  const curve = new THREE.SplineCurve(prof.map(([s, r]) => new THREE.Vector2(r * g, s)));
  const pts = curve.getPoints(48).map((p) => new THREE.Vector2(Math.max(p.x, 0), p.y));
  pts[0].x = 0; pts[pts.length - 1].x = 0;
  const bodyGeo = new THREE.LatheGeometry(pts, 40);
  bodyGeo.rotateZ(-Math.PI / 2);          // axis along +x, nose at x = 1
  bodyGeo.scale(1, 0.85, 1.05);            // a little flatter than round
  const body = new THREE.Mesh(bodyGeo, fur);
  const lift = 0.85 * g + 0.035;           // belly just off the ground
  body.position.set(-0.5, lift, 0);
  body.rotation.z = -0.06;                 // rump a little higher than the head
  unit.add(body);

  // Places on the body, by s along it and the side offsets as fractions of the girth there.
  const at = (s, up, side) => {
    const r = curve.getPoint(Math.min(1, Math.max(0, s))).x;
    const p = new THREE.Vector3(s, up * r * 0.85, side * r * 1.05);
    p.applyAxisAngle(new THREE.Vector3(0, 0, 1), -0.06);
    return p.add(new THREE.Vector3(-0.5, lift, 0));
  };

  // Ears, eyes and nose.
  for (const z of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), skin);
    ear.scale.set(sp.ear, sp.ear * 1.1, sp.ear * 0.25);
    ear.position.copy(at(0.74, 0.85, z * 0.55));
    ear.rotation.set(z * 0.5, z * 0.35, 0);
    unit.add(ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(sp.eye, 14, 10), eyeMat);
    eye.position.copy(at(0.85, 0.35, z * 0.8));
    unit.add(eye);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), skin);
  nose.position.copy(at(0.995, 0, 0));
  unit.add(nose);

  // Legs: short pink feet under the shoulders and haunches.
  for (const [s, z, len] of [[0.66, -1, 0.05], [0.66, 1, 0.05], [0.24, -1, 0.07], [0.24, 1, 0.07]]) {
    const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, len, 4, 10), skin);
    foot.rotation.z = Math.PI / 2;
    const p = at(s, 0, z * 0.75);
    foot.position.set(p.x + 0.01, 0.022, p.z);
    unit.add(foot);
  }

  // Tail: from the rump, curving round on the ground, tapering to a point.
  const T = sp.tail / L, base = at(0.02, -0.1, 0);
  const path = new THREE.CatmullRomCurve3([
    base,
    new THREE.Vector3(base.x - 0.12 * T, 0.035, 0.02 * T),
    new THREE.Vector3(base.x - 0.45 * T, 0.018, 0.12 * T),
    new THREE.Vector3(base.x - 0.75 * T, 0.015, 0.32 * T),
    new THREE.Vector3(base.x - 0.85 * T, 0.015, 0.6 * T),
  ]);
  const segs = 60, radial = 10, r0 = 0.018;
  const tailGeo = new THREE.TubeGeometry(path, segs, r0, radial, false);
  const pos = tailGeo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const c = path.getPointAt(i / segs), k = 1 - 0.85 * (i / segs);
    for (let j = 0; j <= radial; j++) {
      const n = i * (radial + 1) + j;
      v.fromBufferAttribute(pos, n).sub(c).multiplyScalar(k).add(c);
      pos.setXYZ(n, v.x, v.y, v.z);
    }
  }
  tailGeo.computeVertexNormals();
  unit.add(new THREE.Mesh(tailGeo, skin));

  // Keep the tail's thickness on the ground: nothing below y = 0.
  rodent.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rodent);
  unit.position.y -= box.min.y;
  rodent.userData = { kind, note: sp.note, length: sp.body, tail: sp.tail };
  return rodent;
}
