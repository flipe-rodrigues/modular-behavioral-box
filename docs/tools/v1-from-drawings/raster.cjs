// Raster helpers: draw cut lines, label the pieces they separate, trace a piece's outline.

function rasterize(subpaths, bbox, res) {
  const [x0, y0, x1, y1] = bbox;
  const W = Math.ceil((x1 - x0) / res) + 3, H = Math.ceil((y1 - y0) / res) + 3;
  const grid = new Uint8Array(W * H);
  const ox = x0 - res, oy = y0 - res;
  const mark = (x, y) => {
    const i = Math.floor((x - ox) / res), j = Math.floor((y - oy) / res);
    if (i >= 0 && j >= 0 && i < W && j < H) grid[j * W + i] = 1;
  };
  for (const sp of subpaths) {
    const pts = sp.closed ? [...sp.pts, sp.pts[0]] : sp.pts;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (res * 0.25)));
      for (let s = 0; s <= n; s++) mark(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n);
    }
  }
  return { W, H, grid, ox, oy, res };
}

// 4-connected labelling of non-line pixels. Label 1 is whatever touches the border.
function label(r) {
  const { W, H, grid } = r;
  const lab = new Int32Array(W * H);
  const faces = [null];
  const stack = new Int32Array(W * H);
  let next = 0;
  const fill = (start, id) => {
    let sp = 0, area = 0, sx = 0, sy = 0, minx = W, miny = H, maxx = 0, maxy = 0;
    stack[sp++] = start; lab[start] = id;
    while (sp) {
      const p = stack[--sp];
      const x = p % W, y = (p - x) / W;
      area++; sx += x; sy += y;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (x > 0 && !grid[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < W - 1 && !grid[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && !grid[p - W] && !lab[p - W]) { lab[p - W] = id; stack[sp++] = p - W; }
      if (y < H - 1 && !grid[p + W] && !lab[p + W]) { lab[p + W] = id; stack[sp++] = p + W; }
    }
    return { id, start, area, cx: sx / area, cy: sy / area, bb: [minx, miny, maxx, maxy] };
  };
  for (let p = 0; p < W * H; p++) {
    if (grid[p] || lab[p]) continue;
    faces.push(fill(p, ++next));
  }
  const rr = r.res;
  for (const f of faces.slice(1)) {
    f.areaMM = f.area * rr * rr;
    f.cxMM = r.ox + (f.cx + 0.5) * rr;
    f.cyMM = r.oy + (f.cy + 0.5) * rr;
    f.bbMM = [r.ox + f.bb[0] * rr, r.oy + f.bb[1] * rr, r.ox + (f.bb[2] + 1) * rr, r.oy + (f.bb[3] + 1) * rr];
    const s = f.start, x = s % W, y = (s - x) / W;
    f.border = f.bb[0] === 0 || f.bb[1] === 0 || f.bb[2] === W - 1 || f.bb[3] === H - 1;
    f.sample = [r.ox + (x + 0.5) * rr, r.oy + (y + 0.5) * rr];
  }
  r.lab = lab;
  r.faces = faces;
  return faces;
}

// Boundary loops of one face, inside on the left (outer loop CCW, holes CW), in mm.
function trace(r, id) {
  const { W, H, lab, ox, oy, res } = r;
  const f = r.faces[id];
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H && lab[y * W + x] === id;
  // vertex key = vy*(W+1)+vx ; edges stored by start vertex
  const out = new Map();
  const add = (ax, ay, bx, by) => {
    const k = ay * (W + 1) + ax;
    const e = { ax, ay, bx, by, used: false };
    if (out.has(k)) out.get(k).push(e); else out.set(k, [e]);
  };
  const [x0, y0, x1, y1] = f.bb;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!inside(x, y)) continue;
    // pixel spans vertices (x,y)-(x+1,y+1); inside on the left of each edge
    if (!inside(x, y - 1)) add(x, y, x + 1, y);           // bottom edge, going +x
    if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1);   // right edge, going +y
    if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1);   // top edge, going -x
    if (!inside(x - 1, y)) add(x, y + 1, x, y);           // left edge, going -y
  }
  const loops = [];
  for (const list of out.values()) for (const e0 of list) {
    if (e0.used) continue;
    const loop = [];
    let e = e0;
    while (e && !e.used) {
      e.used = true;
      loop.push([e.ax, e.ay]);
      const cand = (out.get(e.by * (W + 1) + e.bx) || []).filter((c) => !c.used);
      if (cand.length <= 1) { e = cand[0]; continue; }
      // saddle: prefer the left turn (keeps diagonal pixels apart, matching 4-connectivity)
      const dx = e.bx - e.ax, dy = e.by - e.ay;
      e = cand.find((c) => (c.bx - c.ax) === -dy && (c.by - c.ay) === dx) || cand[0];
    }
    if (loop.length >= 4) loops.push(loop.map(([vx, vy]) => [ox + vx * res, oy + vy * res]));
  }
  return loops;
}

function signedArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; }
  return a / 2;
}

// Douglas–Peucker on a closed loop.
function simplify(loop, tol) {
  if (loop.length < 8) return loop;
  // split at the two farthest-apart points
  let a = 0, b = 0, best = -1;
  for (let i = 0; i < loop.length; i += Math.max(1, Math.floor(loop.length / 64))) {
    for (let j = 0; j < loop.length; j++) {
      const d = (loop[i][0] - loop[j][0]) ** 2 + (loop[i][1] - loop[j][1]) ** 2;
      if (d > best) { best = d; a = i; b = j; }
    }
  }
  if (a > b) [a, b] = [b, a];
  const dp = (pts) => {
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const st = [[0, pts.length - 1]];
    while (st.length) {
      const [i, j] = st.pop();
      const [ax, ay] = pts[i], [bx, by] = pts[j];
      const L = Math.hypot(bx - ax, by - ay) || 1e-9;
      let md = 0, mi = -1;
      for (let k = i + 1; k < j; k++) {
        const d = Math.abs((bx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (by - ay)) / L;
        if (d > md) { md = d; mi = k; }
      }
      if (md > tol) { keep[mi] = 1; st.push([i, mi], [mi, j]); }
    }
    return pts.filter((_, k) => keep[k]);
  };
  const first = dp(loop.slice(a, b + 1));
  const second = dp([...loop.slice(b), ...loop.slice(0, a + 1)]);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

function pointInPoly(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

module.exports = { rasterize, label, trace, simplify, signedArea, pointInPoly };
