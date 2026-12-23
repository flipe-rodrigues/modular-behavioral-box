// The box's mechanisms, shared by the viewer (index.html) and the box editor (editor.html): the
// lids swing open on their hinges, the modules turn in their slots between locked and the angle at
// which they go in and come out, and a lever goes down when pressed. The module editor
// (module.html) has the press alone.
//
// The nodes that move carry userData.mech (from the "mech" of lib/assembly.js's nodes; in a GLB,
// from the node's extras, which three.js's loader puts in userData):
//   { kind: 'lid', point, axis, angle }: turns about the axis through point (both in the node's
//     parent's frame, in its units), up to angle degrees;
//   { kind: 'lock', angle }: turns about its own z (its axis, out of the box) up to angle degrees,
//     anticlockwise seen from outside: from locked (0) to where it goes in (the template's
//     lock.insertAngle; it locks turning clockwise);
//   { kind: 'press', point, axis, angle, beam }: as a lid, from at rest to pressed to its stop. beam:
//     the IR beam it blocks, { from, to, lever, blockedAt } (G.moduleMechanism in lib/geometry.js),
//     drawn as a red line when asked (showBeams).
// Parts on a moving node go with it: a lid carries its modules, its layers and its halves of the
// hinges and latches. Explode still works, its directions turning with the node.
import * as THREE from 'three';

const KINDS = ['lid', 'lock', 'press'];

// The nodes under root that move, each with where it is at rest. Call on a model at rest.
export function prepareMechanisms(root) {
  const out = [];
  root?.traverse((o) => {
    const m = o.userData?.mech;
    if (!m || !KINDS.includes(m.kind)) return;
    out.push({ obj: o, mech: m, position: o.position.clone(), quaternion: o.quaternion.clone() });
  });
  return out;
}

// Which mechanisms a model has: { lid: n, lock: n, press: n }.
export function mechanismCounts(list) {
  const n = { lid: 0, lock: 0, press: 0 };
  for (const { mech } of list) n[mech.kind]++;
  return n;
}

const Z = new THREE.Vector3(0, 0, 1);
const ease = (u) => u * u * (3 - 2 * u);

// Moves every node to the sliders: lid 0 (shut) to 1 (open), lock 0 (locked) to 1 (unlocked,
// at the angle it goes in at), press 0 (at rest) to 1 (pressed to its stop).
export function applyMechanisms(list, { lid = 0, lock = 0, press = 0 } = {}) {
  const q = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const { obj, mech, position, quaternion, beam } of list) {
    if (beam) placeBeam(beam, mech, press);
    if (mech.kind !== 'lock') {
      const a = THREE.MathUtils.degToRad(mech.angle * (mech.kind === 'lid' ? ease(lid) : press));
      const P = new THREE.Vector3(...mech.point);
      q.setFromAxisAngle(v.set(...mech.axis).normalize(), a);
      obj.position.copy(position).sub(P).applyQuaternion(q).add(P);
      obj.quaternion.copy(q).multiply(quaternion);
    } else {
      obj.quaternion.copy(quaternion).multiply(q.setFromAxisAngle(Z, THREE.MathUtils.degToRad(mech.angle * lock)));
    }
  }
}

/* ---------------------------------------------------------------- press */

export const beamBlocked = (list, press) => { const m = list.find((x) => x.mech.beam)?.mech; return m ? press * m.angle >= m.beam.blockedAt : null; };

const beamGeometry = new THREE.CylinderGeometry(1, 1, 1, 12);
const beamMaterial = new THREE.MeshBasicMaterial({ color: 0xff2a1a });

// Draws the IR beam of every lever in the list. The line is not a part: it is not picked, capped or measured.
export function showBeams(list) {
  for (const m of list) {
    if (!m.mech.beam || m.beam) continue;
    m.beam = new THREE.Mesh(beamGeometry, beamMaterial);
    m.beam.name = 'IR beam';
    m.beam.raycast = () => {};
    m.beam.userData.noCap = true;
    m.obj.parent.add(m.beam);
    placeBeam(m.beam, m.mech, 0);
  }
}
function placeBeam(mesh, { angle, beam }, press) {
  const a = new THREE.Vector3(...beam.from), b = new THREE.Vector3(...beam.to);
  const thick = a.distanceTo(b) / 46; // the drawn line's radius, about 0.45 mm in a model in mm or in metres
  if (press * angle >= beam.blockedAt) b.y = -beam.lever * Math.sign(b.y - a.y); // it ends at the lever's near side
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.scale.set(thick, a.distanceTo(b), thick);
}

// The Press slider, its play button and what the beam sees. root: the control's element, holding a
// range input, a button and an output; onChange(press) moves the model.
export class PressControl {
  constructor(root, onChange) {
    this.root = root;
    this.slider = root.querySelector('input');
    this.button = root.querySelector('button');
    this.note = root.querySelector('output');
    this.onChange = onChange;
    this.list = [];
    this.playing = false;
    this.slider.addEventListener('input', () => { this.play(false); this.set(+this.slider.value); });
    this.button.addEventListener('click', () => this.play(!this.playing));
  }
  get value() { return +this.slider.value; }
  // the mechanisms of the model now shown; hides the control if none can be pressed
  use(list) {
    this.list = list.filter((m) => m.mech.kind === 'press');
    this.root.hidden = !this.list.length;
    if (!this.list.length) this.play(false);
    this.say();
  }
  set(v) { this.slider.value = v; this.say(); this.onChange(v); }
  say() {
    const b = beamBlocked(this.list, this.value);
    this.note.textContent = b == null ? '' : b ? 'Beam blocked' : 'Beam clear';
    this.note.classList.toggle('blocked', !!b);
  }
  // presses again and again: down, a moment there, back up, a moment at rest
  play(on) {
    if (on === this.playing) return;
    this.playing = on;
    this.button.textContent = on ? '❚❚' : '▶';
    this.button.setAttribute('aria-pressed', String(on));
    this.button.title = on ? 'Stop' : 'Press again and again';
    cancelAnimationFrame(this.frame);
    if (!on) return;
    const t0 = performance.now(), step = (now) => {
      const t = ((now - t0) / 1000) % 2.8;
      this.set(t < 0.8 ? ease(t / 0.8) : t < 1.3 ? 1 : t < 1.9 ? 1 - ease((t - 1.3) / 0.6) : 0);
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}
