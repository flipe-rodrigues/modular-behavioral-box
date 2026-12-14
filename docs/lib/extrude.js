// Extrudes a flat piece (outline + holes, in mm) to a solid of the sheet's thickness, with
// explicit normals: flat on the two faces, smooth around curved edges and split at corners
// sharper than 35°. Without normals, viewers fall back to flat shading from screen-space
// derivatives, which shimmers on the long, thin triangles a traced outline produces.
//
// Shared by the browser (editor) and Node (build scripts); no dependencies. `triangulate`
// is THREE.ShapeUtils.triangulateShape or anything with the same contract:
// (outer: {x, y}[], holes: {x, y}[][]) => [a, b, c][] indexing outer then holes, in order.

const SMOOTH = Math.cos((35 * Math.PI) / 180);

const signedArea = (l) => {
  let a = 0;
  for (let i = 0; i < l.length; i++) { const [x1, y1] = l[i], [x2, y2] = l[(i + 1) % l.length]; a += x1 * y2 - x2 * y1; }
  return a / 2;
};

// loops: [[x, y], ...][] (the largest is the outline, the rest are holes). Returns plain
// arrays { position, normal, index } with z from 0 to depth.
export function extrudeArrays(loops, depth, triangulate) {
  const dedupe = (l) => l.filter((q, k) => { const r = l[(k + 1) % l.length]; return Math.hypot(q[0] - r[0], q[1] - r[1]) > 1e-6; });
  const withArea = loops.map((l) => dedupe(l)).filter((l) => l.length >= 3).map((l) => ({ l, a: signedArea(l) }));
  withArea.sort((p, q) => Math.abs(q.a) - Math.abs(p.a));
  const outer = withArea[0].a > 0 ? withArea[0].l : withArea[0].l.slice().reverse();        // CCW
  const holes = withArea.slice(1).map(({ l, a }) => (a < 0 ? l : l.slice().reverse()));     // CW
  const v2 = (l) => l.map(([x, y]) => ({ x, y }));
  const tris = triangulate(v2(outer), holes.map(v2));
  const pts = [outer, ...holes].flat();
  // Crossing loops make the triangulation fill holes or leave gaps without any error: check
  // that the triangles cover exactly the piece's area.
  const want = withArea.reduce((s, { a }, k) => s + (k ? -Math.abs(a) : Math.abs(a)), 0);
  const got = tris.reduce((s, [a, b, c]) => s + Math.abs((pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0])) / 2, 0);
  if (Math.abs(got - want) > 1e-3 * want + 0.01) throw new Error(`triangulation covers ${got.toFixed(1)} mm², the piece is ${want.toFixed(1)} mm²: its outline or holes cross`);
  const position = [], normal = [], index = [];
  const add = (x, y, z, nx, ny, nz) => { position.push(x, y, z); normal.push(nx, ny, nz); return position.length / 3 - 1; };
  const top = pts.map(([x, y]) => add(x, y, depth, 0, 0, 1));
  const bot = pts.map(([x, y]) => add(x, y, 0, 0, 0, -1));
  for (const [a, b, c] of tris) {
    const ccw = (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]) > 0;
    if (ccw) index.push(top[a], top[b], top[c], bot[a], bot[c], bot[b]);
    else index.push(top[a], top[c], top[b], bot[a], bot[b], bot[c]);
  }
  for (const l of [outer, ...holes]) { // material is to the left of every loop, so (dy, -dx) points out
    const n = l.length;
    const en = l.map((a, k) => { const b = l[(k + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy); return [dy / len, -dx / len]; });
    const at = (k, e) => { // normal at vertex k, for edge e (k - 1 or k)
      const p = en[(k - 1 + n) % n], q = en[k];
      if (p[0] * q[0] + p[1] * q[1] < SMOOTH) return en[e];
      const x = p[0] + q[0], y = p[1] + q[1], len = Math.hypot(x, y);
      return [x / len, y / len];
    };
    for (let k = 0; k < n; k++) {
      const m = (k + 1) % n, [ax, ay] = l[k], [bx, by] = l[m];
      const na = at(k, k), nb = at(m, k);
      const a0 = add(ax, ay, 0, na[0], na[1], 0), b0 = add(bx, by, 0, nb[0], nb[1], 0);
      const b1 = add(bx, by, depth, nb[0], nb[1], 0), a1 = add(ax, ay, depth, na[0], na[1], 0);
      index.push(a0, b0, b1, a0, b1, a1);
    }
  }
  return { position, normal, index };
}
