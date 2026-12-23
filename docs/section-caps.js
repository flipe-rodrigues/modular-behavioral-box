// Section caps, shared by the viewer and the two editors.
//
// The section is a clipping plane, which leaves each cut solid open: through the cut you saw its
// inside faces, and where two bonded layers share a face plane those faces fought in streaks. Caps
// close every cut with a flat face in the solid's colour, by the stencil buffer (as three.js's
// clipping-stencil example): per colour, each solid of that colour is drawn twice with no colour,
// back faces adding one to the stencil and front faces taking one away, so the stencil is non-zero
// exactly where the plane lies inside a solid; then a large plane on the section, in that colour,
// is drawn where the stencil is non-zero, and resets it.
//
// The helpers are children of the meshes they cap, so they move with explode and the mechanism
// sliders and hide with their mesh; they are never picked. A mesh with userData.noCap (a bought
// part, unless it is known to be a closed solid) gets no cap. Caps are opaque: a clear material's is a darker,
// greener tint of its colour, as the cut edge of clear acrylic looks.

import * as THREE from 'three';
import { insideOnly } from './ring-lights.js';

const ORDER = 1000; // after every ordinary opaque mesh (renderOrder 0), before the transparent ones
const noPick = () => {};

export class SectionCaps {
  constructor(scene) {
    this.scene = scene;
    this.helpers = []; // [mesh, parent] of the stencil passes
    this.caps = []; // the cap planes
    this.materials = [];
  }

  // Builds the helpers for the meshes under root (after their materials are set) and places the
  // caps on the plane, over box (a THREE.Box3 round the model). Call again when the materials or
  // the model change.
  build(root, plane, box) {
    this.clear();
    if (!root) return;
    const groups = new Map();
    root.traverse((o) => {
      if (!o.isMesh || o.userData.noCap || o.userData.capHelper) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!m || m.wireframe) return;
      const key = m.color ? `${m.color.getHexString()}|${m.roughness ?? ''}|${m.metalness ?? ''}` : 'grey';
      if (!groups.has(key)) groups.set(key, { material: m, meshes: [] });
      groups.get(key).meshes.push(o);
    });
    let order = ORDER;
    for (const { material, meshes } of groups.values()) {
      const pass = (side, op) => new THREE.MeshBasicMaterial({
        side, colorWrite: false, depthWrite: false, depthTest: false,
        stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op,
      });
      const back = pass(THREE.BackSide, THREE.IncrementWrapStencilOp), front = pass(THREE.FrontSide, THREE.DecrementWrapStencilOp);
      this.materials.push(back, front);
      for (const mesh of meshes) {
        for (const mat of [back, front]) {
          const h = new THREE.Mesh(mesh.geometry, mat);
          h.renderOrder = order;
          h.userData.capHelper = true;
          h.raycast = noPick;
          mesh.add(h);
          this.helpers.push([h, mesh]);
        }
      }
      // a clear material's cut shows as a cut acrylic edge does: a darker, greener tint of its colour
      const color = material.color ? material.color.clone() : new THREE.Color(0xc9ccd1);
      if (material.transparent && material.opacity < 1) color.multiply(new THREE.Color(0.62, 0.78, 0.76));
      const capMat = new THREE.MeshStandardMaterial({
        color,
        roughness: Math.max(0.5, material.roughness ?? 0.6), metalness: material.metalness ?? 0, side: THREE.DoubleSide,
        stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
      });
      if (material.userData.insideOnly) insideOnly(capMat); // the LED rings' light stays in the box on its cut too
      this.materials.push(capMat);
      const cap = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), capMat);
      cap.renderOrder = order + 1;
      cap.userData.capHelper = true;
      cap.raycast = noPick;
      cap.frustumCulled = false;
      this.scene.add(cap);
      this.caps.push(cap);
      order += 2;
    }
    this.place(plane, box);
  }

  // Lays the caps on the plane, a hair to the kept side (so the plane does not clip them), each a
  // square twice the box's diagonal across, centred on the box's centre.
  place(plane, box) {
    const n = plane.normal, q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    const c = box && !box.isEmpty() ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3();
    const size = box && !box.isEmpty() ? 2 * box.getSize(new THREE.Vector3()).length() : 1000;
    const at = c.clone().addScaledVector(n, -plane.distanceToPoint(c) + 0.01);
    for (const cap of this.caps) {
      cap.position.copy(at);
      cap.quaternion.copy(q);
      cap.scale.setScalar(size);
    }
  }

  clear() {
    for (const [h, parent] of this.helpers) parent.remove(h);
    for (const cap of this.caps) { this.scene.remove(cap); cap.geometry.dispose(); }
    for (const m of this.materials) m.dispose();
    this.helpers = []; this.caps = []; this.materials = [];
  }
}
