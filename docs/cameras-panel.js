// The box editor's Cameras panel: place N cameras with the planner (lib/cameras.js), list
// them, download each camera's printed mount (STL), and draw in 3D what they see: each
// camera's view out to the floor, and the 3D error over the floor.
import * as THREE from 'three';
import * as C from './lib/cameras.js';
import * as G from './lib/geometry.js';
import { extrudeArrays } from './lib/extrude.js';

const WALL_NAME = { top: 'ceiling', front: 'front wall', back: 'back wall', left: 'left wall', right: 'right wall', bottom: 'floor' };
const HUES = [0x2b8cbe, 0xe6550d, 0x31a354, 0x756bb1, 0xd6616b, 0x17becf, 0xbcbd22, 0x8c564b];
const triangulate = (outer, holes) => THREE.ShapeUtils.triangulateShape(outer.map((p) => new THREE.Vector2(p.x, p.y)), holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))));

export function camerasPanel({ $, el, template, fasteners, modules, catalogue, getBox, changed }) {
  let results = null, busy = false;
  const overlay = new THREE.Group();
  overlay.name = 'camera views';
  const pbOf = () => C.plannerBox({ template, fasteners, modules, box: getBox() });
  const fmt = (x, d = 2) => (x == null ? '–' : x.toFixed(d));

  // Cameras whose slot is no longer a camera module, or that no longer fit (the sheet or the
  // size changed), are dropped; then the entry, if none are left.
  function prune() {
    const box = getBox();
    if (!box.cameras) return;
    box.cameras.mounts = box.cameras.mounts.filter((m) => box.walls[m.wall]?.[m.slot] === C.CAMERA);
    if (box.cameras.mounts.length) {
      try { const pb = pbOf(); const { out } = C.placedCameras(pb, catalogue, box.cameras); box.cameras.mounts = out.map((c) => c.mount); } catch { box.cameras.mounts = []; }
    }
    if (!box.cameras.mounts.length) delete box.cameras;
  }

  // Takes a plan: the old cameras' slots go back to the fill, the new ones get camera modules.
  function apply(r) {
    const box = getBox();
    for (const m of box.cameras?.mounts || []) if (box.walls[m.wall]?.[m.slot] === C.CAMERA) delete box.walls[m.wall][m.slot];
    box.cameras = C.cameraEntry(r);
    for (const m of box.cameras.mounts) (box.walls[m.wall] ||= {})[m.slot] = C.CAMERA;
    for (const w of Object.keys(box.walls)) if (!Object.keys(box.walls[w]).length) delete box.walls[w];
    changed();
  }

  $('#camPlan').addEventListener('click', async () => {
    if (busy) return;
    const n = Math.max(1, Math.min(8, Math.round(+$('#camCount').value || 4)));
    $('#camCount').value = n;
    busy = true;
    $('#camPlan').disabled = true;
    const pb = pbOf(), found = [], models = catalogue.cameras.filter((c) => c.fps >= (catalogue.minFps ?? 0));
    const free = pb.slots.filter((s) => s.ok).length;
    try {
      for (const [i, cam] of models.entries()) {
        $('#camNote').textContent = `Placing ${n} cameras: trying the ${cam.id} (${i + 1} of ${models.length}), in ${free} free slots…`;
        await new Promise((r) => setTimeout(r, 20));
        const r = C.planModel(pb, catalogue, cam, n, { seed: 1 });
        if (r) found.push(r);
      }
    } finally { busy = false; $('#camPlan').disabled = false; }
    found.sort((a, b) => a.score - b.score);
    results = found;
    if (found.length) apply(found[0]);
    else { $('#camNote').textContent = `No way to place ${n} cameras: ${free} free slots out of reach (Covers on the ceiling, or high on the side walls).`; render(); }
  });
  $('#camClear').addEventListener('click', () => {
    const box = getBox();
    for (const m of box.cameras?.mounts || []) if (box.walls[m.wall]?.[m.slot] === C.CAMERA) delete box.walls[m.wall][m.slot];
    for (const w of Object.keys(box.walls)) if (!Object.keys(box.walls[w]).length) delete box.walls[w];
    delete box.cameras;
    results = null;
    changed();
  });
  $('#camViews').addEventListener('change', () => draw());

  function download(m, i) {
    const box = getBox(), x = C.mountSolids({ template, fasteners, modules, box, catalogue }, m.wall, m.slot);
    if (!x) return;
    const blob = new Blob([C.stlOf(x.solids, triangulate, extrudeArrays)], { type: 'model/stl' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `camera-mount-${i + 1}-${m.wall}-${m.slot.replace(',', '-')}-${box.sheet.thickness}mm.stl` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // The panel: the plan's camera models (click one to take it), then the cameras placed.
  function render() {
    const box = getBox();
    let pb = null, placed = [], stats = null;
    try {
      pb = pbOf();
      placed = C.placedCameras(pb, catalogue, box.cameras).out;
      if (placed.length) stats = C.scoreViews(pb, placed.map((c) => c.view), true);
    } catch { /* the box itself reports it */ }
    const cam = placed[0]?.cam;
    $('#camClear').hidden = !placed.length;
    if (!busy) {
      const free = pb ? pb.slots.filter((s) => s.ok).length : 0;
      $('#camNote').textContent = placed.length
        ? `${placed.length} × ${cam.name} (${cam.pixels.join(' × ')} px, ${cam.pixel} µm, ${cam.fps} fps, ${cam.format}). Seen by two or more: ${Math.round(100 * stats.seen2)}% of the animal's space; by three or more: ${Math.round(100 * stats.seen3)}%. 3D error ${fmt(stats.mean)} mm on average (95%: ${fmt(stats.p95)} mm) for each pixel of keypoint error.`
        : `The planner picks the camera, each lens, the slots and the tilts for 3D pose of one ${pb?.ctx.animal ?? 'animal'} on the floor. It uses free slots out of reach: Covers on the ceiling, and on the side walls those at least ${pb?.animal.reach ?? 250} mm up (${free} here).`;
    }
    const table = $('#camModels');
    table.hidden = !results?.length;
    table.replaceChildren();
    if (results?.length) {
      table.append(el('thead', {}, el('tr', {}, ...['Camera', 'fps', 'Error', '95%', '2+', '3+'].map((h) => el('th', { textContent: h })))));
      const body = el('tbody');
      for (const r of results) {
        const tr = el('tr', { className: r.camera.id === cam?.id ? 'active' : '', title: `Take this plan: ${r.cams.length} × ${r.camera.name}, ${r.camera.sensor}, ${r.camera.format}` },
          el('td', { textContent: r.camera.id.replace('BFS-U3-', '') }), el('td', { textContent: String(r.camera.fps) }),
          el('td', { textContent: fmt(r.mean) }), el('td', { textContent: fmt(r.p95) }),
          el('td', { textContent: `${Math.round(100 * r.seen2)}%` }), el('td', { textContent: `${Math.round(100 * r.seen3)}%` }));
        tr.addEventListener('click', () => apply(r));
        body.append(tr);
      }
      table.append(body);
    }
    $('#camList').replaceChildren(...placed.map((c, i) => {
      const fo = C.focusOf(pb, c, c.cam), sw = el('span', { className: 'cam-dot' });
      sw.style.background = `#${HUES[i % HUES.length].toString(16).padStart(6, '0')}`;
      const stl = el('button', { type: 'button', className: 'small-btn', textContent: 'STL', title: 'Download this camera\'s mount to print (PETG): the module and its cradle, face down, in mm' });
      stl.addEventListener('click', () => download(c.mount, i));
      return el('li', {}, sw, el('span', { className: 'cam-text', textContent: `${WALL_NAME[c.slot.wall]} ${c.slot.key}: ${c.lens.name} (${c.lens.f} mm), tilted ${Math.round(c.pose.tilt)}°. Focus at ${Math.round(fo?.focus ?? 0)} mm; f/${fmt(fo?.fNumber, 1)} keeps ${Math.round(fo?.near ?? 0)}–${Math.round(fo?.far ?? 0)} mm sharp${fo && fo.fNumber > 16 ? ' (past f/16: focus on the floor)' : ''}.` }), stl);
    }));
  }

  // In 3D: each camera's view (its sensor's corners out to the floor) and the error map over
  // the floor at the animal's body height (grey: seen by fewer than two cameras).
  function draw(world) {
    if (world) world.add(overlay);
    overlay.clear();
    const box = getBox();
    if (!$('#camViews').checked || !box.cameras) return;
    let pb, placed;
    try { pb = pbOf(); placed = C.placedCameras(pb, catalogue, box.cameras).out; } catch { return; }
    if (!placed.length) return;
    const y0 = -pb.half[1], body = pb.animal.heights[1];
    placed.forEach((c, i) => {
      const S = C.sensorOf(c.cam), col = HUES[i % HUES.length], pts = [];
      const corner = (sx, sy) => {
        const d = new THREE.Vector3(...c.pose.v).addScaledVector(new THREE.Vector3(...c.pose.xc), (sx * S.w) / 2 / c.lens.f).addScaledVector(new THREE.Vector3(...c.pose.yc), (sy * S.h) / 2 / c.lens.f);
        // to where the ray leaves the box's inside (the floor, or a wall)
        const C0 = new THREE.Vector3(...c.pose.C), o = C0.toArray(), dd = d.toArray();
        let t1 = Infinity;
        for (let k = 0; k < 3; k++) if (Math.abs(dd[k]) > 1e-9) t1 = Math.min(t1, ((dd[k] > 0 ? pb.half[k] : -pb.half[k] + (k === 1 ? 0.5 : 0)) - o[k]) / dd[k]);
        return C0.clone().addScaledVector(d, isFinite(t1) ? t1 : 900);
      };
      const ends = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => corner(a, b)), C0 = new THREE.Vector3(...c.pose.C);
      for (const e of ends) pts.push(C0, e);
      ends.forEach((e, k) => pts.push(e, ends[(k + 1) % 4]));
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      overlay.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.85, depthTest: true })));
    });
    // the error map: a 41 × 41 grid on the floor
    const n = 41, grid = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid.push({ p: [-pb.half[0] + ((2 * pb.half[0]) * i) / (n - 1), y0 + body, -pb.half[2] + ((2 * pb.half[2]) * j) / (n - 1)], w: 1 });
    const pg = { ...pb, pts: grid }, views = placed.map((c) => C.viewInfo(pg, c.pose, c.cam, c.lens));
    const geo = new THREE.PlaneGeometry(2 * pb.half[0], 2 * pb.half[2], n - 1, n - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, colors = new Float32Array(pos.count * 3), cc = new THREE.Color();
    const lo = 0.3 * pb.k, hi = 1.2 * pb.k; // mm per pixel: green to red
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), z = pos.getZ(v);
      const i = Math.round(((x + pb.half[0]) / (2 * pb.half[0])) * (n - 1)), j = Math.round(((z + pb.half[2]) / (2 * pb.half[2])) * (n - 1)), k = j * n + i;
      let tot = null, cnt = 0;
      for (const V of views) if (V[k]) { cnt++; tot = tot ? tot.map((a, q) => a + V[k][q]) : V[k].slice(); }
      const e = cnt >= 2 ? C.errorOf(tot, Infinity) : Infinity;
      if (!isFinite(e)) cc.set(0x9aa0a6);
      else { const t = Math.min(1, Math.max(0, Math.log(e / lo) / Math.log(hi / lo))); cc.setHSL((1 - t) * 0.33, 0.75, 0.5); }
      colors.set([cc.r, cc.g, cc.b], 3 * v);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const map = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    map.position.y = y0 + 0.6;
    map.raycast = () => {}; // clicks go through to the box
    overlay.add(map);
    overlay.traverse((o) => { if (o.isLineSegments) o.raycast = () => {}; });
  }

  return { prune, render, draw };
}
