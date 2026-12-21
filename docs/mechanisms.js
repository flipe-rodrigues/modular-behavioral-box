// The box's mechanisms, shared by the viewer (index.html) and the box editor (editor.html): the
// lids swing open on their hinges, and the modules turn in their slots between locked and the
// angle at which they go in and come out.
//
// The nodes that move carry userData.mech (from the "mech" of lib/assembly.js's nodes; in a GLB,
// from the node's extras, which three.js's loader puts in userData):
//   { kind: 'lid', point, axis, angle }: turns about the axis through point (both in the node's
//     parent's frame, in its units), up to angle degrees;
//   { kind: 'lock', angle }: turns about its own z (its axis, out of the box) up to angle degrees,
//     anticlockwise seen from outside: from locked (0) to where it goes in (the template's
//     lock.insertAngle; it locks turning clockwise).
// Parts on a moving node go with it: a lid carries its modules, its layers and its halves of the
// hinges and latches. Explode still works, its directions turning with the node.
import * as THREE from 'three';

// The nodes under root that move, each with where it is at rest. Call on a model at rest.
export function prepareMechanisms(root) {
  const out = [];
  root?.traverse((o) => {
    const m = o.userData?.mech;
    if (!m || (m.kind !== 'lid' && m.kind !== 'lock')) return;
    out.push({ obj: o, mech: m, position: o.position.clone(), quaternion: o.quaternion.clone() });
  });
  return out;
}

// Which mechanisms a model has: { lid: n, lock: n }.
export function mechanismCounts(list) {
  const n = { lid: 0, lock: 0 };
  for (const { mech } of list) n[mech.kind]++;
  return n;
}

const Z = new THREE.Vector3(0, 0, 1);
const ease = (u) => u * u * (3 - 2 * u);

// Moves every node to the sliders: lid 0 (shut) to 1 (open), lock 0 (locked) to 1 (unlocked,
// at the angle it goes in at).
export function applyMechanisms(list, { lid = 0, lock = 0 } = {}) {
  const q = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const { obj, mech, position, quaternion } of list) {
    if (mech.kind === 'lid') {
      const a = THREE.MathUtils.degToRad(mech.angle * ease(lid));
      const P = new THREE.Vector3(...mech.point);
      q.setFromAxisAngle(v.set(...mech.axis).normalize(), a);
      obj.position.copy(position).sub(P).applyQuaternion(q).add(P);
      obj.quaternion.copy(q).multiply(quaternion);
    } else {
      obj.quaternion.copy(quaternion).multiply(q.setFromAxisAngle(Z, THREE.MathUtils.degToRad(mech.angle * lock)));
    }
  }
}
