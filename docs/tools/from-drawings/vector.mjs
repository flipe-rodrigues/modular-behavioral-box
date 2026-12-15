// Exact 2D geometry from the SolidWorks PDF exports, for cut files: chains the drawing's
// line segments into closed outlines (no rasterising), plus loop utilities and a PDF writer
// that follows the laser convention (hairline strokes are cut, fills are rastered).
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/* ---------------------------------------------------------------- loops */

export const area = (l) => { let a = 0; for (let i = 0; i < l.length; i++) { const [x1, y1] = l[i], [x2, y2] = l[(i + 1) % l.length]; a += x1 * y2 - x2 * y1; } return a / 2; };
export const bbox = (l) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of l) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; return b; };
export const size = (l) => { const b = bbox(l); return [b[2] - b[0], b[3] - b[1]]; };
export const centre = (l) => { const b = bbox(l); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
export const move = (l, dx, dy) => l.map(([x, y]) => [x + dx, y + dy]);
export const turn = (l, a, [cx, cy] = [0, 0]) => { const c = Math.cos(a), s = Math.sin(a); return l.map(([x, y]) => [cx + c * (x - cx) - s * (y - cy), cy + s * (x - cx) + c * (y - cy)]); };
export const mirrorX = (l) => l.map(([x, y]) => [-x, y]).reverse();
export function inside([x, y], l) {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [xi, yi] = l[i], [xj, yj] = l[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// Joins open polylines whose ends meet (within tol mm) into closed loops.
export function chainLoops(subs, tol = 0.05) {
  const lines = subs.filter((s) => s.pts.length > 1).map((s) => s.pts.slice());
  const loops = [], open = [];
  const key = (p) => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
  const ends = new Map(); // cell -> [{i, end}]
  const addEnd = (i, end) => { const p = end ? lines[i].at(-1) : lines[i][0]; const k = key(p); (ends.get(k) || ends.set(k, []).get(k)).push({ i, end }); };
  lines.forEach((l, i) => { addEnd(i, 0); addEnd(i, 1); });
  const used = new Uint8Array(lines.length);
  const near = (p) => {
    const cx = Math.round(p[0] / tol), cy = Math.round(p[1] / tol);
    let best = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const e of ends.get(`${cx + dx},${cy + dy}`) || []) {
      if (used[e.i]) continue;
      const q = e.end ? lines[e.i].at(-1) : lines[e.i][0];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d <= tol && (!best || d < best.d)) best = { ...e, d };
    }
    return best;
  };
  for (let i = 0; i < lines.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const loop = lines[i].slice();
    for (;;) {
      const tail = loop.at(-1);
      if (loop.length > 2 && Math.hypot(tail[0] - loop[0][0], tail[1] - loop[0][1]) <= tol) { loop.pop(); loops.push(loop); break; }
      const n = near(tail);
      if (!n) { open.push(loop); break; }
      used[n.i] = 1;
      const seg = n.end ? lines[n.i].slice().reverse() : lines[n.i];
      loop.push(...seg.slice(1));
    }
  }
  return { loops, open };
}

// Groups loops into pieces: an outline and the holes directly inside it (even nesting depth = material).
export function pieces(loops) {
  const info = loops.map((l) => ({ l, a: Math.abs(area(l)), b: bbox(l) }));
  const contains = (A, B) => A !== B && A.a > B.a && B.b[0] >= A.b[0] && B.b[1] >= A.b[1] && B.b[2] <= A.b[2] && B.b[3] <= A.b[3] && inside(B.l[0], A.l);
  for (const B of info) {
    const parents = info.filter((A) => contains(A, B));
    B.depth = parents.length;
    B.parent = parents.sort((p, q) => p.a - q.a)[0] || null;
  }
  return info.filter((p) => p.depth % 2 === 0).map((p) => ({ outline: p.l, holes: info.filter((h) => h.parent === p).map((h) => h.l) }));
}

// A loop that is a circle (all points within tol of one radius): { c, r }, else null.
export function asCircle(l, tol = 0.05) {
  if (l.length < 12) return null;
  const c = centre(l);
  const rs = l.map(([x, y]) => Math.hypot(x - c[0], y - c[1]));
  const r = rs.reduce((a, b) => a + b) / rs.length;
  return Math.max(...rs.map((v) => Math.abs(v - r))) <= tol ? { c, r } : null;
}

// Smallest distance between two loops (mm).
export function gap(A, B) {
  const segDist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  let d = Infinity;
  const one = (P, Q) => { for (const p of P) for (let i = 0; i < Q.length; i++) { const v = segDist(p, Q[i], Q[(i + 1) % Q.length]); if (v < d) d = v; } };
  one(A, B); one(B, A);
  return d;
}

/* ------------------------------------------------------------------ PDF */

// Writes a one-page PDF in mm. items: { cut: [loop | circle] } hairline strokes,
// { fill: [loop] } even-odd filled areas, black at fillOpacity (raster engraving; see-through,
// so whatever lies under an engraved area stays visible in the file). Circles ({ c, r }) are
// written as true curves.
export function writeCutPdf(file, widthMM, heightMM, items, { title = '', hairline = 0.001, fillOpacity = 0.5 } = {}) {
  const f = (v) => (Math.round(v * 1000) / 1000).toString();
  const pathOf = (g) => {
    if (g.r) { // circle: four cubic Béziers
      const k = 0.5522847498 * g.r, [x, y] = g.c, r = g.r;
      return `${f(x + r)} ${f(y)} m ${f(x + r)} ${f(y + k)} ${f(x + k)} ${f(y + r)} ${f(x)} ${f(y + r)} c ${f(x - k)} ${f(y + r)} ${f(x - r)} ${f(y + k)} ${f(x - r)} ${f(y)} c ` +
        `${f(x - r)} ${f(y - k)} ${f(x - k)} ${f(y - r)} ${f(x)} ${f(y - r)} c ${f(x + k)} ${f(y - r)} ${f(x + r)} ${f(y - k)} ${f(x + r)} ${f(y)} c h`;
    }
    return g.map(([x, y], i) => `${f(x)} ${f(y)} ${i ? 'l' : 'm'}`).join(' ') + ' h';
  };
  const ops = ['q', '2.8346457 0 0 2.8346457 0 0 cm', '1 j 1 J'];
  for (const it of items) {
    if (it.fill) ops.push('q /Fill gs 0 0 0 rg', ...it.fill.map(pathOf), 'f* Q');
    if (it.cut) ops.push('0 0 0 RG', `${hairline} w`, ...it.cut.map((g) => `${pathOf(g)} S`));
  }
  ops.push('Q');
  const content = ops.join('\n');
  const W = (widthMM * 72) / 25.4, H = (heightMM * 72) / 25.4;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Contents 4 0 R /Resources << /ExtGState << /Fill << /Type /ExtGState /ca ${f(fillOpacity)} >> >> >> >>`,
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    `<< /Title (${title.replace(/[()\\]/g, '')}) /Producer (modular-behavioral-box cut export) >>`,
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(out, 'latin1'));
}
