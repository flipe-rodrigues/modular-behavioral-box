// Orientation and scale overlay for a 3D view: a gizmo showing which way is right, up and front,
// and a scale bar in mm, measured at the orbit target (the middle of the model). Drawn as SVG
// over the canvas, so it stays sharp and never hides the model. Units are mm.
//
//   const orient = addOrientation(stage, camera, controls, { labels: { x: 'Right', y: 'Up', z: 'Front' } });
//   // in the render loop, after rendering:
//   orient.update();
import * as THREE from 'three';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
};
const AXES = [
  { key: 'x', dir: new THREE.Vector3(1, 0, 0), cls: 'ax-x' },
  { key: 'y', dir: new THREE.Vector3(0, 1, 0), cls: 'ax-y' },
  { key: 'z', dir: new THREE.Vector3(0, 0, 1), cls: 'ax-z' },
];
const NICE = [1, 2, 5];

export function addOrientation(container, camera, controls, { labels = { x: 'Right', y: 'Up', z: 'Front' }, className = '' } = {}) {
  const box = document.createElement('div');
  box.className = `orient ${className}`.trim();
  box.setAttribute('aria-hidden', 'true');

  // scale bar
  const scale = document.createElement('div');
  scale.className = 'orient-scale';
  scale.title = 'Scale at the middle of the model (nearer parts look larger, farther ones smaller)';
  const label = document.createElement('span');
  const bar = svgEl('svg', { height: 8 });
  const barPath = svgEl('path', { class: 'orient-bar' }, bar);
  scale.append(label, bar);

  // gizmo
  const R = 24, S = 2 * R + 30;
  const giz = svgEl('svg', { class: 'orient-gizmo', width: S, height: S, viewBox: `${-S / 2} ${-S / 2} ${S} ${S}` });
  svgEl('circle', { r: R + 13, class: 'orient-disc' }, giz);
  const items = AXES.map((a) => {
    const g = svgEl('g', { class: a.cls }, giz);
    const line = svgEl('line', { x1: 0, y1: 0 }, g);
    const dot = svgEl('circle', { r: 3 }, g);
    const text = svgEl('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' }, g);
    text.textContent = labels[a.key] ?? a.key;
    return { ...a, g, line, dot, text };
  });

  box.append(scale, giz);
  container.append(box);

  const q = new THREE.Quaternion(), v = new THREE.Vector3();
  let lastBar = '', lastPose = '';
  function update() {
    // gizmo: the world axes as the camera sees them
    q.copy(camera.quaternion).invert();
    const pose = camera.quaternion.toArray().map((n) => n.toFixed(4)).join();
    if (pose !== lastPose) {
      lastPose = pose;
      const order = items.map((it) => { v.copy(it.dir).applyQuaternion(q); return { it, x: v.x, y: -v.y, z: v.z }; }).sort((a, b) => a.z - b.z);
      for (const { it, x, y, z } of order) {
        giz.append(it.g); // nearest drawn last
        it.line.setAttribute('x2', (x * R).toFixed(2));
        it.line.setAttribute('y2', (y * R).toFixed(2));
        it.dot.setAttribute('cx', (x * R).toFixed(2));
        it.dot.setAttribute('cy', (y * R).toFixed(2));
        // the label just beyond the tip; an axis pointing at you gets its label beside the centre
        const len = Math.hypot(x, y), ux = len > 0.05 ? x / len : 0.7, uy = len > 0.05 ? y / len : -0.7;
        it.text.setAttribute('x', (x * R + ux * 12).toFixed(2));
        it.text.setAttribute('y', (y * R + uy * 12).toFixed(2));
        it.g.style.opacity = z < -0.2 ? 0.45 : 1; // pointing away from you
      }
    }
    // scale bar: mm per pixel at the orbit target
    const h = container.clientHeight;
    if (!h) return;
    const dist = camera.position.distanceTo(controls.target);
    const pxPerMm = h / (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom);
    if (!(pxPerMm > 0 && Number.isFinite(pxPerMm))) { scale.style.visibility = 'hidden'; return; } // camera not placed yet
    scale.style.visibility = '';
    let mm = 1;
    outer: for (let p = -1; p < 6; p++) for (const n of NICE) { mm = n * 10 ** p; if (mm * pxPerMm >= 50) break outer; }
    const px = Math.round(mm * pxPerMm);
    const key = `${mm}|${px}`;
    if (key !== lastBar) {
      lastBar = key;
      bar.setAttribute('width', px + 2);
      barPath.setAttribute('d', `M1 0V8M1 4H${px + 1}M${px + 1} 0V8`);
      label.textContent = mm >= 1000 ? `${mm / 1000} m` : `${+mm.toPrecision(3)} mm`;
    }
  }
  return { el: box, update };
}
