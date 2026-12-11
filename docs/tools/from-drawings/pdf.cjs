// Minimal PDF reader for Illustrator-made laser-cut files: finds the page content
// stream, splits it by optional-content layer, and returns flattened paths in mm.
const fs = require('fs');
const zlib = require('zlib');
// (CommonJS helper, loaded from build.mjs via createRequire)

function readObjects(buf) {
  const s = buf.toString('latin1');
  const objs = new Map();
  const re = /(\d+)\s+0\s+obj\s*/g;
  let m;
  while ((m = re.exec(s))) {
    const id = +m[1];
    const start = m.index + m[0].length;
    const end = s.indexOf('endobj', start);
    let body = s.slice(start, end);
    let stream = null;
    const si = body.indexOf('stream');
    if (si >= 0 && body.slice(0, si).trim().startsWith('<<')) {
      let ds = start + si + 6;
      if (s[ds] === '\r') ds++;
      if (s[ds] === '\n') ds++;
      const dict = body.slice(0, si);
      const lenM = dict.match(/\/Length (\d+)(\s+0\s+R)?/);
      let len = lenM && !lenM[2] ? +lenM[1] : s.indexOf('endstream', ds) - ds;
      stream = buf.slice(ds, ds + len);
      if (/FlateDecode/.test(dict) && !/ASCII85/.test(dict)) {
        try { stream = zlib.inflateSync(stream); } catch { try { stream = zlib.inflateRawSync(stream.slice(2)); } catch {} }
      }
      body = dict;
    }
    objs.set(id, { body, stream });
    re.lastIndex = end;
  }
  return objs;
}

// Tokenize a content stream and interpret path operators.
function interpret(content, ocgNames) {
  const toks = content.match(/\/[^\s\/\[\]()<>]+|\((?:\\.|[^\\)])*\)|<<|>>|\[|\]|[^\s\/\[\]()<>]+/g) || [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const gstack = [];
  let layerStack = [];
  let stroke = null, fill = null;
  let cur = null, subs = [], pt = [0, 0];
  const paths = [];
  const tx = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  const mul = (a, b) => [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  const bez = (p0, p1, p2, p3) => {
    const out = [];
    const n = Math.max(4, Math.min(48, Math.ceil(
      (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1])) / 1.2)));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
    }
    return out;
  };
  const finish = (op) => {
    if (cur && cur.pts.length > 1) subs.push(cur);
    if (subs.length && op !== 'n') {
      paths.push({ layer: layerStack.filter(Boolean).slice(-1)[0] || null, stroke, fill: /[fFbB]/.test(op) ? fill : null, op, subs });
    }
    cur = null; subs = [];
  };
  for (const t of toks) {
    if (/^[-+.\d]/.test(t) || t[0] === '/' || t[0] === '(' || t === '[' || t === ']' || t === '<<' || t === '>>') { stack.push(t); continue; }
    const nums = () => stack.map(Number);
    switch (t) {
      case 'q': gstack.push(ctm.slice()); break;
      case 'Q': ctm = gstack.pop() || [1, 0, 0, 1, 0, 0]; break;
      case 'cm': ctm = mul(nums().slice(-6), ctm); break;
      case 'm': { if (cur && cur.pts.length > 1) subs.push(cur); const [x, y] = nums().slice(-2); pt = [x, y]; cur = { pts: [tx(x, y)], closed: false }; break; }
      case 'l': { const [x, y] = nums().slice(-2); pt = [x, y]; cur?.pts.push(tx(x, y)); break; }
      case 'c': { const [x1, y1, x2, y2, x3, y3] = nums().slice(-6); const p = bez(tx(...pt), tx(x1, y1), tx(x2, y2), tx(x3, y3)); cur?.pts.push(...p); pt = [x3, y3]; break; }
      case 'v': { const [x2, y2, x3, y3] = nums().slice(-4); const p = bez(tx(...pt), tx(...pt), tx(x2, y2), tx(x3, y3)); cur?.pts.push(...p); pt = [x3, y3]; break; }
      case 'y': { const [x1, y1, x3, y3] = nums().slice(-4); const p = bez(tx(...pt), tx(x1, y1), tx(x3, y3), tx(x3, y3)); cur?.pts.push(...p); pt = [x3, y3]; break; }
      case 'h': if (cur) cur.closed = true; break;
      case 're': { const [x, y, w, h] = nums().slice(-4); if (cur && cur.pts.length > 1) subs.push(cur); cur = { pts: [tx(x, y), tx(x + w, y), tx(x + w, y + h), tx(x, y + h)], closed: true }; subs.push(cur); cur = null; break; }
      case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n':
        if (t === 's' || t === 'b' || t === 'b*') { if (cur) cur.closed = true; }
        finish(t); break;
      case 'RG': stroke = nums().slice(-3).join(','); break;
      case 'K': stroke = 'cmyk:' + nums().slice(-4).join(','); break;
      case 'G': stroke = 'g:' + nums().slice(-1)[0]; break;
      case 'SC': case 'SCN': stroke = 'sc:' + stack.join(','); break;
      case 'rg': fill = nums().slice(-3).join(','); break;
      case 'BDC': {
        const name = stack.find((x) => x[0] === '/' && x !== '/OC');
        layerStack.push(stack[0] === '/OC' && ocgNames[name] ? ocgNames[name] : null);
        break;
      }
      case 'BMC': layerStack.push(null); break;
      case 'EMC': layerStack.pop(); break;
    }
    stack.length = 0;
  }
  return paths;
}

function load(file) {
  const buf = fs.readFileSync(file);
  const objs = readObjects(buf);
  const page = [...objs.values()].find((o) => /\/Type\s*\/Page\b/.test(o.body) && /\/Contents/.test(o.body));
  const mb = page.body.match(/\/MediaBox\s*\[([^\]]+)\]/)[1].trim().split(/\s+/).map(Number);
  const contentIds = (page.body.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/)[1].match(/\d+(?=\s+0\s+R)/g) || []).map(Number);
  // Optional content: /Properties << /MC0 12 0 R ... >> in resources
  const ocgNames = {};
  let res = page.body;
  const resRef = page.body.match(/\/Resources\s+(\d+)\s+0\s+R/);
  if (resRef) res = objs.get(+resRef[1]).body;
  const propBlock = res.match(/\/Properties\s*<<([\s\S]*?)>>/);
  if (propBlock) for (const [, k, id] of propBlock[1].matchAll(/\/(\w+)\s*(\d+)\s+0\s+R/g)) {
    const o = objs.get(+id);
    const nm = o && o.body.match(/\/Name\s*\(([^)]*)\)/);
    if (nm) ocgNames['/' + k] = nm[1];
  }
  const content = contentIds.map((id) => objs.get(id).stream.toString('latin1')).join('\n');
  const paths = interpret(content, ocgNames);
  const k = 25.4 / 72;
  for (const p of paths) for (const sp of p.subs) sp.pts = sp.pts.map(([x, y]) => [x * k, y * k]);
  const on = (objs.get(1)?.body.match(/\/ON\[([^\]]*)\]/)?.[1] || '');
  return { mediaBox: mb.map((v) => v * k), paths, ocgNames, catalogOn: on };
}

// Every page of a multi-page PDF (SolidWorks exports), in page order: [{ subs, bb }] in mm.
function loadPages(file) {
  const objs = readObjects(fs.readFileSync(file));
  const k = 25.4 / 72;
  const root = [...objs.values()].find((o) => /\/Type\s*\/Pages\b/.test(o.body) && !/\/Parent/.test(o.body));
  const order = [];
  const walk = (o) => {
    if (/\/Type\s*\/Page\b/.test(o.body)) { order.push(o); return; }
    const kids = o.body.match(/\/Kids\s*\[([^\]]*)\]/)[1].match(/\d+(?=\s+0\s+R)/g).map(Number);
    for (const id of kids) walk(objs.get(id));
  };
  walk(root);
  return order.map((page) => {
    const ids = (page.body.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/)[1].match(/\d+(?=\s+0\s+R)/g) || []).map(Number);
    const subs = interpret(ids.map((id) => objs.get(id).stream.toString('latin1')).join('\n'), {})
      .flatMap((q) => q.subs).map((sp) => ({ closed: sp.closed, pts: sp.pts.map(([x, y]) => [x * k, y * k]) }));
    const xs = subs.flatMap((sp) => sp.pts.map((q) => q[0])), ys = subs.flatMap((sp) => sp.pts.map((q) => q[1]));
    let bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < xs.length; i++) bb = [Math.min(bb[0], xs[i]), Math.min(bb[1], ys[i]), Math.max(bb[2], xs[i]), Math.max(bb[3], ys[i])];
    return { subs, bb };
  });
}

module.exports = { load, loadPages };

if (require.main === module) {
  const r = load(process.argv[2]);
  const byLayer = {};
  for (const p of r.paths) {
    const key = `${p.layer}|${p.stroke}|${p.fill}|${p.op}`;
    byLayer[key] = byLayer[key] || { paths: 0, subs: 0, closed: 0 };
    byLayer[key].paths++;
    byLayer[key].subs += p.subs.length;
    byLayer[key].closed += p.subs.filter((s) => s.closed).length;
  }
  console.log('mediaBox(mm)', r.mediaBox.map((v) => v.toFixed(1)).join(' '), 'ocgs', JSON.stringify(r.ocgNames));
  console.table(byLayer);
}
