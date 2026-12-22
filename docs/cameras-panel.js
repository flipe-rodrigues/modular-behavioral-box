// The box editor's Cameras panel, on the right: you put Camera modules where you want cameras
// (the Modules palette), and the planner (lib/cameras.js) picks the camera model, each one's
// lens and where it points, for 3D pose of the animal on the floor, again whenever the cameras
// move. Each setup it recommends opens to what to buy and where, and to how well it sees at each
// height. It shows what each camera sees (rendered from its lens), downloads each camera's
// printed mount (STL), and colours the 3D box's floor by the 3D error at a height you pick.
import * as THREE from 'three';
import * as C from './lib/cameras.js';
import { extrudeArrays } from './lib/extrude.js';

const WALL_NAME = { top: 'Ceiling', front: 'Front wall', back: 'Back wall', left: 'Left wall', right: 'Right wall', bottom: 'Floor' };
const HUES = [0x2b8cbe, 0xe6550d, 0x31a354, 0x756bb1, 0xd6616b, 0x17becf, 0xbcbd22, 0x8c564b];
const hex = (i) => `#${HUES[i % HUES.length].toString(16).padStart(6, '0')}`;
const triangulate = (outer, holes) => THREE.ShapeUtils.triangulateShape(outer.map((p) => new THREE.Vector2(p.x, p.y)), holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))));
const VIEW_W = 288; // the rendered views' width, CSS pixels

// A sensor's width × height, mm: sizes are metric throughout, so not its format in inches.
const sensorSize = (cam) => { const { w, h } = C.sensorOf(cam); return `${w.toFixed(1)} × ${h.toFixed(1)}`; };

export function camerasPanel({ $, el, template, fasteners, modules, catalogue, getBox, changed, scene, hideForViews = () => [], assembled = () => () => {} }) {
  let results = null, resultsKey = null, planned = null, busy = false, timer = 0;
  const overlay = new THREE.Group();
  overlay.name = 'camera error map';
  let open = null, mapLevel = 1; // the setup opened in the table (a camera id); the error map's height
  const pbOf = () => C.plannerBox({ template, fasteners, modules, box: getBox() });
  const fmt = (x, d = 2) => (x == null ? '–' : x.toFixed(d));

  // What the plan depends on: the sheet, the size and where the cameras are.
  const layoutKey = (pb) => JSON.stringify([getBox().sheet.thickness, getBox().size, C.cameraSlots(pb).map((s) => `${s.wall}|${s.key}`)]);
  const mountsMatch = (pb) => {
    const want = C.cameraSlots(pb).map((s) => `${s.wall}|${s.key}`).sort().join(), have = (getBox().cameras?.mounts || []).map((m) => `${m.wall}|${m.slot}`).sort().join();
    return want === have;
  };

  // Mounts whose slot no longer holds a Camera module, or that no longer fit, are dropped.
  function prune() {
    const box = getBox();
    if (!box.cameras) return;
    box.cameras.mounts = box.cameras.mounts.filter((m) => box.walls[m.wall]?.[m.slot] === C.CAMERA);
    if (box.cameras.mounts.length) {
      try { box.cameras.mounts = C.placedCameras(pbOf(), catalogue, box.cameras).out.map((c) => c.mount); } catch { box.cameras.mounts = []; }
    }
    if (!box.cameras.mounts.length) delete box.cameras;
  }

  // After every change: drop stale mounts, and plan again (shortly) if the cameras moved, or
  // the sheet or size changed. A box opened with its cameras planned keeps them.
  function sync() {
    prune();
    let pb;
    try { pb = pbOf(); } catch { return; }
    const key = layoutKey(pb);
    if (planned === null && mountsMatch(pb)) planned = key; // as opened
    if (key === planned) return;
    clearTimeout(timer);
    timer = setTimeout(() => plan(), 200);
  }

  async function plan() {
    if (busy) { clearTimeout(timer); timer = setTimeout(() => plan(), 200); return; }
    const pb = pbOf(), key = layoutKey(pb), slots = C.cameraSlots(pb);
    planned = key;
    if (!slots.length) { results = null; if (getBox().cameras) { delete getBox().cameras; changed(); } else render(); return; }
    busy = true;
    const found = [], models = catalogue.cameras.filter((c) => c.fps >= (catalogue.minFps ?? 0));
    try {
      for (const [i, cam] of models.entries()) {
        $('#camNote').textContent = `Choosing lenses and aims for ${slots.length} camera${slots.length > 1 ? 's' : ''}: the ${cam.id} (${i + 1} of ${models.length})…`;
        await new Promise((r) => setTimeout(r, 0));
        const r = C.planSlots(pb, catalogue, cam, slots, { seed: 1 });
        if (r) found.push(r);
      }
    } finally { busy = false; }
    if (layoutKey(pbOf()) !== key) { sync(); return; } // changed meanwhile
    found.sort((a, b) => a.score - b.score);
    results = found;
    resultsKey = key;
    if (found.length) apply(found[0]); else render();
  }

  // Takes a plan: the box file's cameras entry.
  function apply(r) {
    getBox().cameras = C.cameraEntry(r);
    changed();
  }

  $('#camPlan').addEventListener('click', () => { planned = null; clearTimeout(timer); plan(); });
  $('#camViews').addEventListener('change', () => { draw(); views(); });

  function download(m, i) {
    const box = getBox(), x = C.mountSolids({ template, fasteners, modules, box, catalogue }, m.wall, m.slot);
    if (!x) return;
    const blob = new Blob([C.stlOf(x.solids, triangulate, extrudeArrays)], { type: 'model/stl' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `camera-mount-${i + 1}-${m.wall}-${m.slot.replace(',', '-')}-${box.sheet.thickness}mm.stl` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // The panel is there while the box has a camera slot (or a camera on the floor to warn about).
  let placed = [], pbNow = null;
  function render() {
    const box = getBox();
    let stats = null, slots = [];
    placed = [];
    try {
      pbNow = pbOf();
      slots = C.cameraSlots(pbNow);
      placed = C.placedCameras(pbNow, catalogue, box.cameras).out;
      if (placed.length) stats = C.scoreViews(pbNow, placed.map((c) => c.view), true);
    } catch { pbNow = null; }
    const floor = C.floorCameras(box);
    const show = slots.length > 0 || floor.length > 0;
    $('#camSide').hidden = !show;
    document.querySelector('.editor-layout')?.classList.toggle('with-cams', show);
    if (!show) { $('#camList').replaceChildren(); return; }
    const cam = placed[0]?.cam;
    if (!busy) {
      $('#camNote').textContent = placed.length
        ? `${placed.length} × ${cam.name}: ${cam.pixels.join(' × ')} px, ${cam.pixel} µm, ${cam.fps} fps, ${sensorSize(cam)} mm ${cam.sensor} sensor. Two or more see ${Math.round(100 * stats.seen2)}% of the animal's space, three or more ${Math.round(100 * stats.seen3)}%. 3D error ${fmt(stats.mean)} mm on average (95%: ${fmt(stats.p95)} mm) per pixel of keypoint error.`
        : slots.length ? 'Choosing…' : '';
    }
    const fresh = results?.length && pbNow && resultsKey === layoutKey(pbNow);
    const warn = [];
    if (floor.length) warn.push(`A camera on the floor (${floor.join(', ')}) can't see the floor: it is left out.`);
    const reach = slots.filter((s) => s.reachable);
    if (reach.length) warn.push(`Within the animal's reach (under ${pbNow.animal.reach} mm up): ${reach.map((s) => `${WALL_NAME[s.wall].toLowerCase()} ${s.key}`).join(', ')}. A printed mount there may be chewed.`);
    const best = fresh ? results.find((r) => r.camera.id === cam?.id) : null;
    for (const [i, j] of best?.clashes || []) warn.push(`Cameras ${i + 1} and ${j + 1} are too close: their bodies would touch. Move one.`);
    const top = stats?.levels?.at(-1);
    if (placed.length >= 2 && top && top.seen2 < 0.6) {
      // what helps most: another of the setups, the ceiling's corners, or a taller box
      const other = fresh && results.reduce((a, r) => ((r.levels?.at(-1).seen2 ?? 0) > (a?.levels.at(-1).seen2 ?? 0) ? r : a), null);
      const { wide, deep } = getBox().size, corner = (c) => { const [r, k] = c.slot.key.split(',').map(Number); return c.slot.wall === 'top' && (r === 0 || r === deep - 1) && (k === 0 || k === wide - 1); };
      const tip = other && other.levels.at(-1).seen2 > top.seen2 + 0.1 ? `The ${other.camera.id.replace('BFS-U3-', '')} setup sees ${Math.round(100 * other.levels.at(-1).seen2)}% there.`
        : placed.every(corner) ? 'A taller box puts the cameras farther from it, and they see more.' : "Cameras in the ceiling's corners usually see more.";
      warn.push(`Rearing: ${Math.round(top.height)} mm up, two or more cameras see only ${Math.round(100 * top.seen2)}% of the box. ${tip}`);
    }
    $('#camWarn').replaceChildren(...warn.map((w) => el('li', { textContent: w })));
    $('#camWarn').hidden = !warn.length;

    renderSetups(fresh ? results : placed.length ? [{ camera: cam, cams: placed, ...stats }] : [], cam);
    // cameras the box's symmetry maps onto each other, mounted the same way
    const twin = new Map();
    for (const g of C.symmetryGroups(pbNow, placed.map((c) => c.slot))) g.slice(1).forEach((j) => twin.set(j, g[0]));
    const mountText = (c) => c.pose.mode === 'bore'
      ? `Its lens reaches ${fmt(-c.pose.s, 0)} mm into the box, through a bore along its axis printed in the module.`
      : c.pose.s < 0 ? `Its lens reaches ${fmt(-c.pose.s, 0)} mm into the box, through the module's opening.`
      : `Its lens is ${fmt(c.pose.s, 0)} mm out of the box, too wide to tilt through the module's opening.`;
    const focusText = (c) => {
      const f = c.view.focus;
      if (!f) return 'It sees none of the animal\'s space.';
      const soft = f.lo < f.near - 5 || f.hi > f.far + 5;
      return `Focus at ${Math.round(f.at)} mm, f/${fmt(f.fNumber, 1)}: sharp from ${Math.round(f.near)} ${isFinite(f.far) ? `to ${Math.round(f.far)} mm` : 'mm out'}${soft ? `; it sees ${Math.round(f.lo)} to ${Math.round(f.hi)} mm, the rest softer` : ''}.`;
    };
    $('#camList').replaceChildren(...placed.map((c, i) => {
      const S = C.sensorOf(c.cam);
      const stl = el('button', { type: 'button', className: 'small-btn', textContent: 'STL', title: 'Download this camera\'s mount to print (PETG): the module and its cradle, face down, in mm' });
      stl.addEventListener('click', () => download(c.mount, i));
      const canvas = el('canvas', { className: 'cam-view', width: Math.round(VIEW_W * devicePixelRatio), height: Math.round((VIEW_W * S.h * devicePixelRatio) / S.w) });
      canvas.style.aspectRatio = `${S.w} / ${S.h}`;
      canvas.style.borderColor = hex(i);
      const dot = el('span', { className: 'cam-dot' });
      dot.style.background = hex(i);
      return el('li', { className: 'cam-card' },
        el('div', { className: 'cam-head' }, dot, el('strong', { textContent: `${i + 1}. ${WALL_NAME[c.slot.wall]} ${c.slot.key}` }), stl),
        canvas,
        el('p', { className: 'cam-text', textContent: `${twin.has(i) ? `Mounted as camera ${twin.get(i) + 1}, by the box's symmetry. ` : ''}${c.lens.name}, ${c.lens.f} mm. Tilted ${Math.round(c.pose.tilt)}° from straight in. ${mountText(c)} ${focusText(c)}` }));
    }));
    views();
  }

  // The setups, best first: each camera model with its own lenses and aims. A row's arrow opens
  // it; the row itself puts it in the box.
  let shown = { list: [], cam: null };
  const pct = (x) => `${Math.round(100 * x)}%`;
  function renderSetups(list, cam) {
    shown = { list, cam };
    const table = $('#camModels');
    table.hidden = !list.length;
    table.replaceChildren();
    if (!list.length) return;
    table.append(el('thead', {}, el('tr', {}, ...['Camera', 'fps', 'Error', '95%', '2+', '3+'].map((h) => el('th', { textContent: h })))));
    const body = el('tbody');
    for (const r of list) {
      const id = r.camera.id, on = id === cam?.id, isOpen = open === id;
      const arrow = el('button', { type: 'button', className: 'cam-open', textContent: isOpen ? '▾' : '▸', title: 'What to buy and where, and how well it sees at each height' });
      arrow.setAttribute('aria-expanded', String(isOpen));
      arrow.setAttribute('aria-label', `Details of the ${id} setup`);
      arrow.addEventListener('click', (e) => { e.stopPropagation(); open = isOpen ? null : id; renderSetups(list, cam); });
      const tr = el('tr', { className: `cam-row${on ? ' active' : ''}`, title: on ? 'In the box now' : `Use the ${r.camera.name} (${r.camera.sensor}, ${sensorSize(r.camera)} mm), with its own lenses and aims` },
        el('td', {}, arrow, id.replace('BFS-U3-', '')), ...[String(r.camera.fps), fmt(r.mean), fmt(r.p95), pct(r.seen2), pct(r.seen3)].map((t) => el('td', { textContent: t })));
      tr.addEventListener('click', () => { if (!on) apply(r); });
      body.append(tr);
      if (isOpen) { const td = el('td', {}, setupDetail(r, on)); td.colSpan = 6; body.append(el('tr', { className: 'cam-detail' }, td)); }
    }
    table.append(body);
  }

  const link = (href, textContent, title) => el('a', { href, textContent, title: title ?? '', target: '_blank', rel: 'noopener' });
  // What one setup takes: the parts with their sellers in the EU, and its views by height.
  function shoppingList(r) {
    const n = r.cams.length, by = new Map();
    for (const c of r.cams) by.set(c.lens, (by.get(c.lens) ?? 0) + 1);
    const cs = r.camera.mount === 'CS' && catalogue.adapter;
    return [{ n, part: r.camera, what: `${r.camera.sensor}, ${sensorSize(r.camera)} mm, ${r.camera.pixels.join(' × ')} px, ${r.camera.fps} fps, USB3` },
      ...[...by].map(([part, k]) => ({ n: k, part, what: `${part.f} mm, f/${part.fNumber}, C-mount` })),
      ...(cs ? [{ n, part: catalogue.adapter, what: catalogue.adapter.note }] : [])];
  }
  function setupDetail(r, on) {
    const items = shoppingList(r);
    const rows = items.map(({ n, part, what }) => {
      const sellers = Object.entries(part.buy ?? {}).flatMap(([k, url]) => [' ', link(url, catalogue.sellers[k]?.name ?? k, catalogue.sellers[k]?.note)]);
      return el('li', {}, el('div', {}, `${n} × `, el('strong', { textContent: part.name + (part.order && !part.name.includes(part.order) ? ` (${part.order})` : '') })), el('div', { className: 'cam-what', textContent: what }),
        ...(sellers.length || part.source ? [el('div', { className: 'cam-buy' }, ...sellers, ...(part.source ? [' ', link(part.source, 'Data sheet')] : []))] : []));
    });
    const copy = el('button', { type: 'button', className: 'small-btn', textContent: 'Copy list' });
    copy.addEventListener('click', async () => {
      const text = items.map(({ n, part, what }) => [`${n} × ${part.name}${part.order ? ` (order code ${part.order})` : ''}: ${what}`, ...Object.entries(part.buy ?? {}).map(([k, url]) => `    ${catalogue.sellers[k]?.name ?? k}: ${url}`)].join('\n')).join('\n');
      try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { copy.textContent = 'Could not copy'; }
      setTimeout(() => { copy.textContent = 'Copy list'; }, 1500);
    });
    const lv = el('table', { className: 'cam-levels' }, el('thead', {}, el('tr', {}, ...['Height', 'Error', '2+', '3+'].map((h) => el('th', { textContent: h })))));
    const tb = el('tbody');
    (r.levels ?? []).forEach((l, i) => {
      const tr = el('tr', { className: on && i === mapLevel ? 'active' : '', title: on ? 'Show the error at this height on the floor' : '' }, ...[`${Math.round(l.height)} mm`, fmt(l.mean), pct(l.seen2), pct(l.seen3)].map((t) => el('td', { textContent: t })));
      if (on) tr.addEventListener('click', () => { mapLevel = i; $('#camViews').checked = true; renderSetups(shown.list, shown.cam); draw(); views(); });
      tb.append(tr);
    });
    lv.append(tb);
    return el('div', { className: 'cam-setup' },
      el('div', { className: 'cam-head' }, el('strong', { textContent: 'What to buy' }), copy), el('ul', { className: 'cam-parts' }, ...rows),
      el('p', { className: 'cam-text', textContent: 'Also: a USB 3 cable with locking screws per camera, enough USB 3 bandwidth in the computer, and IR light. Hover a seller for how it sells.' }),
      el('div', { className: 'cam-head' }, el('strong', { textContent: 'By height over the floor' })), lv,
      el('p', { className: 'cam-text', textContent: `The last row is a rearing animal's reach.${on ? ' Click a height to colour the floor by the error there.' : ''}` }));
  }

  // In 3D: the error over the floor at one height (grey: seen by fewer than two cameras).
  function draw(world) {
    if (world) world.add(overlay);
    overlay.clear();
    if (!$('#camViews').checked || !placed.length || !pbNow) return;
    const pb = pbNow, y0 = -pb.half[1], body = pb.heights[mapLevel] ?? pb.heights[1];
    // the error map: a 41 × 41 grid on the floor
    const n = 41, grid = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid.push({ p: [-pb.half[0] + ((2 * pb.half[0]) * i) / (n - 1), y0 + body, -pb.half[2] + ((2 * pb.half[2]) * j) / (n - 1)], w: 1 });
    const pg = { ...pb, pts: grid }, vs = placed.map((c) => C.viewInfo(pg, c.pose, c.cam, c.lens, c.view.focus ?? undefined));
    const geo = new THREE.PlaneGeometry(2 * pb.half[0], 2 * pb.half[2], n - 1, n - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, colors = new Float32Array(pos.count * 3), cc = new THREE.Color();
    const lo = 0.3 * pb.k, hi = 1.2 * pb.k; // mm per pixel: green to red
    for (let v = 0; v < pos.count; v++) {
      const i = Math.round(((pos.getX(v) + pb.half[0]) / (2 * pb.half[0])) * (n - 1)), j = Math.round(((pos.getZ(v) + pb.half[2]) / (2 * pb.half[2])) * (n - 1)), k = j * n + i;
      let tot = null, cnt = 0;
      for (const V of vs) if (V[k]) { cnt++; tot = tot ? tot.map((a, q) => a + V[k][q]) : V[k].slice(); }
      const e = cnt >= 2 ? C.errorOf(tot, Infinity) : Infinity;
      if (!isFinite(e)) cc.set(0x9aa0a6);
      else { const t = Math.min(1, Math.max(0, Math.log(e / lo) / Math.log(hi / lo))); cc.setHSL((1 - t) * 0.33, 0.75, 0.5); }
      colors.set([cc.r, cc.g, cc.b], 3 * v);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const map = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    map.position.y = y0 + 0.6;
    map.raycast = () => {};
    overlay.add(map);
  }

  // What each camera sees: the scene rendered from its lens's pupil, with its sensor's field of
  // view, image up being away from the camera's bottom, and nothing nearer than its lens front
  // (so the module's opening frames the view). One renderer draws them all in turn.
  let viewRenderer = null, viewQueued = false;
  function views() {
    if (viewQueued) return;
    viewQueued = true;
    requestAnimationFrame(() => {
      viewQueued = false;
      const canvases = [...document.querySelectorAll('#camList canvas.cam-view')];
      if (!canvases.length || $('#camSide').hidden) return;
      if (!viewRenderer) {
        viewRenderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, preserveDrawingBuffer: true });
        viewRenderer.outputColorSpace = THREE.SRGBColorSpace;
        viewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      }
      const hidden = hideForViews().filter((o) => o.visible), restore = assembled(); // seen as built, not exploded
      for (const o of hidden) o.visible = false;
      try {
        placed.forEach((c, i) => {
          const cv = canvases[i];
          if (!cv) return;
          const S = C.sensorOf(c.cam), w = cv.width, h = cv.height;
          viewRenderer.setSize(w, h, false);
          const cam = new THREE.PerspectiveCamera((2 * Math.atan(S.h / 2 / c.lens.f) * 180) / Math.PI, S.w / S.h, C.PUPIL + 0.5, 4000);
          cam.position.set(...c.pose.C);
          cam.up.set(...c.pose.yc).negate();
          cam.lookAt(new THREE.Vector3(...c.pose.C).add(new THREE.Vector3(...c.pose.v)));
          viewRenderer.render(scene, cam);
          cv.getContext('2d').drawImage(viewRenderer.domElement, 0, 0, w, h);
        });
      } finally { for (const o of hidden) o.visible = true; restore(); }
    });
  }

  return { prune, sync, render, draw, views, plan };
}
