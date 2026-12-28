// Shapes, distances, connector routes, and turning a rough drawing into a clean shape. No drawing here, so all of it can be tested in Node.

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const round = (x, n = 10) => Math.round(x * n) / n;
export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
  return dist(px, py, ax + t * dx, ay + t * dy);
}
export const inside = (b, x, y, m = 0) => x >= b.x - m && y >= b.y - m && x <= b.x + b.w + m && y <= b.y + b.h + m;
export const touches = (a, b) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export function boxOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export function join(boxes) {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y };
}
export function inPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// ---------- pen strokes: p = [dx, dy, pressure, dx, dy, pressure, ...] from x, y ----------
export const strokePts = e => { const o = [], kx = e.kx || 1, ky = e.ky || 1; for (let i = 0; i < e.p.length; i += 3) o.push([e.x + e.p[i] * kx, e.y + e.p[i + 1] * ky]); return o; };
const strokeBox = new WeakMap();
function pBox(p) {
  let b = strokeBox.get(p);
  if (!b || b.n !== p.length) { const pts = []; for (let i = 0; i < p.length; i += 3) pts.push([p[i], p[i + 1]]); b = { ...boxOf(pts), n: p.length }; strokeBox.set(p, b); }
  return b;
}

// ---------- the outline of a shape ----------
export const KINDS = ['rect', 'round', 'ellipse', 'diamond', 'tri', 'hex', 'cyl', 'queue', 'cloud', 'person'];
/** Points around the outline, for hit tests and for connectors. */
export function outline(kind, x, y, w, h) {
  const p = (...a) => a.map(([u, v]) => [x + u * w, y + v * h]);
  if (kind === 'ellipse' || kind === 'cloud') return Array.from({ length: 40 }, (_, i) => { const a = i / 40 * 2 * Math.PI; return [x + w / 2 + Math.cos(a) * w / 2, y + h / 2 + Math.sin(a) * h / 2]; });
  if (kind === 'diamond') return p([.5, 0], [1, .5], [.5, 1], [0, .5]);
  if (kind === 'tri') return p([.5, 0], [1, 1], [0, 1]);
  if (kind === 'hex') return p([.2, 0], [.8, 0], [1, .5], [.8, 1], [.2, 1], [0, .5]);
  return p([0, 0], [1, 0], [1, 1], [0, 1]);
}
export const hasBox = e => e.t !== 'stroke' && e.t !== 'line';

/** Where the line from the middle of the box to (tx, ty) leaves the shape. */
export function edge(e, tx, ty, gap = 0) {
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const pts = outline(e.t === 'shape' ? e.kind : 'rect', e.x, e.y, e.w, e.h);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    const rx = tx - cx, ry = ty - cy, sx = bx - ax, sy = by - ay, d = rx * sy - ry * sx;
    if (!d) continue;
    const t = ((ax - cx) * sy - (ay - cy) * sx) / d, u = ((ax - cx) * ry - (ay - cy) * rx) / d;
    if (t >= 0 && u >= -1e-9 && u <= 1 + 1e-9 && (!best || t < best)) best = t;
  }
  const l = dist(cx, cy, tx, ty) || 1, k = (best ?? 0) + gap / l;
  return [cx + (tx - cx) * k, cy + (ty - cy) * k];
}

// ---------- connectors ----------
/** A line's end is { x, y } or { id, x, y }: stuck to an element, with the last place as a fallback. Returns the points of the route. */
export function route(e, get) {
  const A = e.a.id && get(e.a.id), B = e.b.id && get(e.b.id), gap = 5;
  const ok = o => o && hasBox(o) && o.w !== undefined;
  const mid = (o, end) => ok(o) ? [o.x + o.w / 2, o.y + o.h / 2] : [end.x, end.y];
  const a = mid(A, e.a), b = mid(B, e.b);
  if (e.route === 'elbow') {
    const boxA = ok(A) ? A : { x: a[0], y: a[1], w: 0, h: 0 }, boxB = ok(B) ? B : { x: b[0], y: b[1], w: 0, h: 0 };
    const gx = Math.max(boxB.x - boxA.x - boxA.w, boxA.x - boxB.x - boxB.w), gy = Math.max(boxB.y - boxA.y - boxA.h, boxA.y - boxB.y - boxB.h);
    const flat = gx >= gy, dir = flat ? Math.sign(b[0] - a[0]) || 1 : Math.sign(b[1] - a[1]) || 1;
    const s = ok(A) ? (flat ? edge(A, a[0] + dir * 1e4, a[1], gap) : edge(A, a[0], a[1] + dir * 1e4, gap)) : a;
    const f = ok(B) ? (flat ? edge(B, b[0] - dir * 1e4, b[1], gap) : edge(B, b[0], b[1] - dir * 1e4, gap)) : b;
    if (flat) { if (Math.abs(s[1] - f[1]) < 1) return [s, f]; const m = (s[0] + f[0]) / 2; return [s, [m, s[1]], [m, f[1]], f]; }
    if (Math.abs(s[0] - f[0]) < 1) return [s, f];
    const m = (s[1] + f[1]) / 2; return [s, [s[0], m], [f[0], m], f];
  }
  if (e.route === 'curve') {
    const s = ok(A) ? edge(A, b[0], b[1], gap) : a, f = ok(B) ? edge(B, a[0], a[1], gap) : b;
    const dx = f[0] - s[0], dy = f[1] - s[1], k = .5, flat = Math.abs(dx) >= Math.abs(dy);
    const c1 = flat ? [s[0] + dx * k, s[1]] : [s[0], s[1] + dy * k], c2 = flat ? [f[0] - dx * k, f[1]] : [f[0], f[1] - dy * k];
    const o = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24, u = 1 - t; o.push([0, 1].map(j => u * u * u * s[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * f[j])); }
    return o;
  }
  return [ok(A) ? edge(A, b[0], b[1], gap) : a, ok(B) ? edge(B, a[0], a[1], gap) : b];
}
export function middle(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(...pts[i - 1], ...pts[i]);
  let left = L / 2;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(...pts[i - 1], ...pts[i]);
    if (left <= d && d) { const k = left / d; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]; }
    left -= d;
  }
  return pts[0];
}

// ---------- where an element is, and whether you touch it ----------
export function bounds(e, get) {
  if (e.t === 'stroke') {
    const b = pBox(e.p), kx = e.kx || 1, ky = e.ky || 1, m = e.w / 2;
    return { x: e.x + b.x * kx - m, y: e.y + b.y * ky - m, w: b.w * kx + 2 * m, h: b.h * ky + 2 * m };
  }
  if (e.t === 'line') { const b = boxOf(route(e, get)); return { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 }; }
  return { x: e.x, y: e.y, w: e.w, h: e.h };
}
/** 2: right on it. 1: inside an empty shape or a frame, so something else may be meant. 0: no. */
export function hit(e, x, y, tol, get) {
  if (e.t === 'stroke') {
    if (!inside(bounds(e, get), x, y, tol)) return 0;
    const pts = strokePts(e), r = tol + e.w / 2;
    if (pts.length === 1) return dist(x, y, ...pts[0]) <= r ? 2 : 0;
    for (let i = 1; i < pts.length; i++) if (segDist(x, y, ...pts[i - 1], ...pts[i]) <= r) return 2;
    return 0;
  }
  if (e.t === 'line') {
    const pts = route(e, get);
    for (let i = 1; i < pts.length; i++) if (segDist(x, y, ...pts[i - 1], ...pts[i]) <= tol + 3) return 2;
    if (e.text) { const m = middle(pts); if (Math.abs(x - m[0]) < 30 && Math.abs(y - m[1]) < 14) return 2; }
    return 0;
  }
  if (e.t === 'frame') {
    if (inside({ x: e.x, y: e.y - 28, w: Math.min(e.w, 220), h: 28 }, x, y)) return 2;
    return inside(e, x, y, tol) && !inside(e, x, y, -tol) ? 2 : 0;
  }
  if (e.t === 'shape') {
    const o = outline(e.kind, e.x, e.y, e.w, e.h);
    for (let i = 0; i < o.length; i++) if (segDist(x, y, ...o[i], ...o[(i + 1) % o.length]) <= tol + 2) return 2;
    return inPoly(o, x, y) ? (e.fill || (e.text && Math.abs(y - e.y - e.h / 2) < 20) ? 2 : 1) : 0;
  }
  return inside(e, x, y, tol / 2) ? 2 : 0;
}

// ---------- the eraser that cuts ----------
/** What is left of a stroke after rubbing at (x, y): null when it wasn't touched, or a list of point lists. */
export function cut(e, x, y, r) {
  if (!inside(bounds(e), x, y, r)) return null;
  const kx = e.kx || 1, ky = e.ky || 1, R = r + e.w / 2, runs = [];
  let run = [], any = false, prev = null, free = null;
  const push = () => { if (run.length >= 6) runs.push(run); run = []; };
  for (let i = 0; i < e.p.length; i += 3) {
    const px = e.x + e.p[i] * kx, py = e.y + e.p[i + 1] * ky, pr = e.p[i + 2];
    if (prev) {                                      // fast strokes have few points, so look between them too
      const n = Math.ceil(dist(prev[0], prev[1], px, py) / Math.max(1, R / 2));
      for (let k = 1; k < n; k++) {
        const t = k / n, qx = prev[0] + (px - prev[0]) * t, qy = prev[1] + (py - prev[1]) * t;
        if (dist(qx, qy, x, y) < R) { any = true; if (free && run.length) run.push(...free); push(); free = null; }
        else { free = [qx, qy, pr]; if (any && !run.length) { run.push(...free); free = null; } }
      }
    }
    if (dist(px, py, x, y) < R) { any = true; if (free && run.length) run.push(...free); push(); } else run.push(px, py, pr);
    free = null;
    prev = [px, py];
  }
  push();
  return any ? runs : null;
}

// ---------- rough drawing -> clean shape ----------
function resample(pts, n) {
  let L = 0; for (let i = 1; i < pts.length; i++) L += dist(...pts[i - 1], ...pts[i]);
  const step = L / (n - 1), o = [pts[0]]; let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1]; const b = pts[i]; let d = dist(...a, ...b);
    while (acc + d >= step && d > 0 && o.length < n) { const k = (step - acc) / d; a = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; o.push(a); d = dist(...a, ...b); acc = 0; }
    acc += d;
  }
  while (o.length < n) o.push(pts[pts.length - 1]);
  return { pts: o, L };
}
function corners(pts, eps) {                          // Ramer-Douglas-Peucker
  if (pts.length < 3) return pts;
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = segDist(...pts[i], ...pts[0], ...pts[pts.length - 1]); if (d > far) { far = d; at = i; } }
  return far <= eps ? [pts[0], pts[pts.length - 1]] : [...corners(pts.slice(0, at + 1), eps).slice(0, -1), ...corners(pts.slice(at), eps)];
}
/** Average distance from the drawing to the outline, and from the outline to the drawing. */
function misfit(pts, poly) {
  let s = 0;
  for (const p of pts) { let m = Infinity; for (let i = 0; i < poly.length; i++) m = Math.min(m, segDist(...p, ...poly[i], ...poly[(i + 1) % poly.length])); s += m; }
  const back = resample([...poly, poly[0]], 32).pts; let r = 0;
  for (const p of back) { let m = Infinity; for (let i = 1; i < pts.length; i++) m = Math.min(m, segDist(...p, ...pts[i - 1], ...pts[i])); r += m; }
  return (s / pts.length + r / back.length) / 2;
}
const flat = (a, b) => {                              // almost level or upright lines become exactly that
  const g = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])) * 180 / Math.PI;
  if (g < 5 || g > 175) return [b[0], a[1]];
  if (Math.abs(g - 90) < 5) return [a[0], b[1]];
  return b;
};
/** pts: [[x, y], ...]. Returns { t: 'line', arrow, a, b } or { t: 'shape', kind, x, y, w, h }, or null when it looks like neither. */
export function recognise(pts, strict = false) {
  if (pts.length < 4) return null;
  const { pts: P, L } = resample(pts, 72), box = boxOf(P), D = Math.hypot(box.w, box.h);
  if (D < 24) return null;
  const start = P[0], end = P[P.length - 1], chord = dist(...start, ...end);
  if (chord / L > (strict ? .97 : .93)) return { t: 'line', arrow: false, a: start, b: flat(start, end) };

  // An arrow in one go: a long straight part, then a small hook at the tip.
  const c = corners(P, D * .045);
  if (c.length >= 3 && c.length <= 6) {
    const shaft = dist(...c[0], ...c[1]), rest = c.slice(1);
    const head = Math.max(...rest.map(q => dist(...q, ...c[1])));
    const back = rest.slice(1).some(q => (q[0] - c[1][0]) * (c[0][0] - c[1][0]) + (q[1] - c[1][1]) * (c[0][1] - c[1][1]) > 0);
    if (back && head < shaft * .45 && L - shaft > shaft * .12 && L - shaft < shaft * 1.7) return { t: 'line', arrow: true, a: c[0], b: flat(c[0], c[1]) };
  }

  if (chord > L * .22) return null;                   // not closed
  if (box.w < 16 || box.h < 16) return null;
  let best = null;
  for (const kind of ['rect', 'ellipse', 'diamond', 'tri']) {
    const m = misfit(P, outline(kind, box.x, box.y, box.w, box.h)) / D;
    if (!best || m < best.m) best = { kind, m };
  }
  if (best.m > (strict ? .034 : .055)) return null;
  let { x, y, w, h } = box;
  if (w / h > .85 && w / h < 1.18) { const s = (w + h) / 2; x += (w - s) / 2; y += (h - s) / 2; w = h = s; }
  return { t: 'shape', kind: best.kind, x, y, w, h };
}

// ---------- lining things up ----------
/** Puts boxes in a neat grid that keeps their rough order. Returns [{ x, y }, ...]. */
export function tidy(boxes, gap = 20) {
  const n = boxes.length, all = join(boxes), w = Math.max(...boxes.map(b => b.w)), h = Math.max(...boxes.map(b => b.h));
  const cols = clamp(Math.round(Math.sqrt(n * all.w / Math.max(1, all.h) * h / w)), 1, n);
  const rowsFirst = boxes.map((b, i) => ({ b, i })).sort((p, q) => p.b.y - q.b.y);
  const out = [];
  for (let r = 0; r * cols < n; r++) rowsFirst.slice(r * cols, (r + 1) * cols).sort((p, q) => p.b.x - q.b.x).forEach(({ i }, k) => { out[i] = { x: all.x + k * (w + gap), y: all.y + r * (h + gap) }; });
  return out;
}
