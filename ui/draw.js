// Draws a board on a canvas. The board, the timelapse, the pictures you export and the OBS page all use this one file.
import { getStroke } from './lib/freehand.js';
import { outline, route, middle, strokePts, clamp } from './geom.js';

export const COLOURS = ['ink', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink'];
const LIGHT = { ink: '#10303b', red: '#d92f45', orange: '#e0700b', yellow: '#c99700', green: '#1c8f4e', teal: '#00838f', blue: '#2563c9', violet: '#7446c4', pink: '#c93384' };
const DARK = { ink: '#eaf5f4', red: '#ff7080', orange: '#ff9f4a', yellow: '#ffd84d', green: '#5fdc8c', teal: '#2aeefb', blue: '#7fb2ff', violet: '#b79bff', pink: '#ff8ac6' };
export const NOTES = { ink: '#e3ebec', red: '#ffc9cb', orange: '#ffd5ab', yellow: '#ffec99', green: '#c4eec5', teal: '#b5ecef', blue: '#c5dcff', violet: '#dccfff', pink: '#ffcde6' };
export const PAPERS = {
  white: { bg: '#ffffff', dot: '#c3d2d5', line: '#e3ebed', dark: false },
  deep: { bg: '#08262f', dot: '#2a5764', line: '#143c48', dark: true },
  black: { bg: '#101112', dot: '#3b3f42', line: '#232628', dark: true },
};
export const themeOf = meta => PAPERS[meta?.bg] || PAPERS.white;
export const colour = (th, c) => (th.dark ? DARK : LIGHT)[c] || (th.dark ? DARK : LIGHT).ink;
const FILL = (th, c) => colour(th, c) + (th.dark ? '38' : '26');

export const SANS = 'Atkinson, "Segoe UI", Roboto, sans-serif', MONO = 'BoardMono, Consolas, monospace';
export const fontsReady = () => Promise.all([document.fonts.load(`600 20px Atkinson`), document.fonts.load(`20px BoardMono`)]).catch(() => { });

let ctxM = null;
const measure = () => { ctxM ||= document.createElement('canvas').getContext('2d'); ctxM.textRendering = 'auto'; return ctxM; };
let again = () => { };                                // called when a picture or formula has finished loading
const waiting = new Set();
export function onLoaded(fn) { waiting.add(fn); again = () => waiting.forEach(f => f()); return () => waiting.delete(fn); }

// ---------- pen ----------
const outlines = new WeakMap();                       // p -> { key, path }
export function strokePath(e) {
  const key = `${e.p.length}|${e.w}|${e.kx || 1}|${e.ky || 1}|${e.pen}`;
  const had = outlines.get(e.p);
  if (had?.key === key) return had.path;
  const pts = strokePts({ ...e, x: 0, y: 0 }).map(([x, y], i) => [x, y, e.p[i * 3 + 2]]);
  const path = new Path2D();
  if (e.pen === 'hl') {
    path.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) path.lineTo(pts[0][0] + .1, pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) path.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    if (pts.length > 1) path.lineTo(pts.at(-1)[0], pts.at(-1)[1]);
  } else {
    const o = getStroke(pts, { size: e.w * 1.7, thinning: .55, smoothing: .5, streamline: .32, simulatePressure: !e.pr, last: true });
    if (o.length) {
      path.moveTo(o[0][0], o[0][1]);
      for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length]; path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
      path.closePath();
    }
  }
  outlines.set(e.p, { key, path });
  return path;
}

// ---------- text ----------
const wraps = new Map();
export function wrap(text, font, w) {
  const key = font + '|' + Math.round(w) + '|' + text;
  let r = wraps.get(key);
  if (r) return r;
  const c = measure(); c.font = font;
  r = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(?<=\s)/)) {
      if (!line || c.measureText((line + word).trimEnd()).width <= w) { line += word; } else { r.push(line.trimEnd()); line = word; }
      while (c.measureText(line.trimEnd()).width > w && line.length > 1) {      // one word that is too long
        let n = line.length - 1; while (n > 1 && c.measureText(line.slice(0, n)).width > w) n--;
        r.push(line.slice(0, n)); line = line.slice(n);
      }
    }
    r.push(line.trimEnd());
  }
  if (wraps.size > 3000) wraps.clear();
  wraps.set(key, r);
  return r;
}
export const font = (fs, weight = 500) => `${weight} ${fs}px ${SANS}`;
/** The biggest letters that still fit. */
export function fit(text, w, h, max, min = 9, weight = 500) {
  for (let fs = max; ; fs = Math.max(min, fs * .92 - .2)) {
    const lines = wrap(text, font(fs, weight), w), c = measure(); c.font = font(fs, weight);
    const longest = Math.max(0, ...text.split(/\s/).map(q => c.measureText(q).width));
    if (fs <= min || (lines.length * fs * 1.25 <= h && longest <= w)) return { fs, lines };
  }
}
export const TEXT_W = 460;
export function sizeText(text, fs, w) {
  const c = measure(); c.font = font(fs);
  const lines = w ? wrap(text, font(fs), w) : text.split('\n');
  return { w: w || Math.max(12, ...lines.map(l => c.measureText(l).width)) + 2, h: Math.max(1, lines.length) * fs * 1.25 };
}
function para(c, lines, x, y, fs, align) {
  c.textAlign = align; c.textBaseline = 'alphabetic';
  lines.forEach((l, i) => c.fillText(l, x, y + fs * (.95 + i * 1.25)));
}
/** Where the writing goes inside a shape. */
export function textBox(e) {
  const i = { ellipse: [.15, .15], cloud: [.17, .24], diamond: [.24, .24], tri: [.25, .45], hex: [.16, .06], cyl: [.06, .2], queue: [.12, .08], person: [.05, .66] }[e.kind] || [.05, .05];
  const x = e.x + e.w * i[0], w = e.w * (1 - 2 * i[0]);
  if (e.kind === 'tri') return { x, y: e.y + e.h * .42, w, h: e.h * .54 };
  if (e.kind === 'person') return { x: e.x, y: e.y + e.h * .7, w: e.w, h: e.h * .3 };
  if (e.kind === 'cyl') return { x, y: e.y + e.h * .26, w, h: e.h * .68 };
  return { x, y: e.y + e.h * i[1], w, h: e.h * (1 - 2 * i[1]) };
}

// ---------- shapes ----------
function shapePaths(e) {
  const { x, y, w, h, kind } = e, p = new Path2D(), extra = new Path2D();
  if (kind === 'rect') p.roundRect(x, y, w, h, Math.min(3, w / 4, h / 4));
  else if (kind === 'round') p.roundRect(x, y, w, h, Math.min(18, w / 2.5, h / 2.5));
  else if (kind === 'ellipse') p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 7);
  else if (kind === 'cyl') {
    const r = Math.min(h * .13, w * .22);
    p.moveTo(x, y + r); p.ellipse(x + w / 2, y + r, w / 2, r, 0, Math.PI, 2 * Math.PI); p.lineTo(x + w, y + h - r); p.ellipse(x + w / 2, y + h - r, w / 2, r, 0, 0, Math.PI); p.closePath();
    extra.ellipse(x + w / 2, y + r, w / 2, r, 0, 0, Math.PI);
  } else if (kind === 'queue') {
    const r = Math.min(w * .1, h * .25);
    p.moveTo(x + r, y); p.lineTo(x + w - r, y); p.ellipse(x + w - r, y + h / 2, r, h / 2, 0, -Math.PI / 2, Math.PI / 2); p.lineTo(x + r, y + h); p.ellipse(x + r, y + h / 2, r, h / 2, 0, Math.PI / 2, 3 * Math.PI / 2);
    extra.ellipse(x + w - r, y + h / 2, r, h / 2, 0, Math.PI / 2, 3 * Math.PI / 2);
  } else if (kind === 'cloud') {
    const q = (u, v) => [x + u * w, y + v * h];
    p.moveTo(...q(.24, .92));
    for (const c of [[-.06, .96, -.04, .5, .16, .5], [.12, .18, .38, .1, .46, .26], [.56, -.06, .86, .06, .8, .36], [1.04, .36, 1.06, .92, .8, .92]]) p.bezierCurveTo(...q(c[0], c[1]), ...q(c[2], c[3]), ...q(c[4], c[5]));
    p.closePath();
  } else if (kind === 'person') {
    const s = Math.min(w, h * .68), cx = x + w / 2;
    p.arc(cx, y + s * .24, s * .22, 0, 7); p.closePath();
    p.moveTo(cx - s * .42, y + s * .98); p.bezierCurveTo(cx - s * .42, y + s * .4, cx + s * .42, y + s * .4, cx + s * .42, y + s * .98); p.closePath();
  } else { outline(kind, x, y, w, h).forEach((q, i) => i ? p.lineTo(...q) : p.moveTo(...q)); p.closePath(); }
  return [p, extra];
}
function arrowHead(c, pts, sw) {
  const b = pts.at(-1); let a = pts[pts.length - 2];
  for (let i = pts.length - 2; i >= 0; i--) { a = pts[i]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 8) break; }
  const g = Math.atan2(b[1] - a[1], b[0] - a[0]), l = 9 + sw * 2.4;
  c.beginPath(); c.moveTo(b[0] - Math.cos(g - .45) * l, b[1] - Math.sin(g - .45) * l); c.lineTo(...b); c.lineTo(b[0] - Math.cos(g + .45) * l, b[1] - Math.sin(g + .45) * l); c.stroke();
}
const DASH = { dash: s => [s * 4, s * 3.2], dot: s => [.1, s * 2.6] };

// ---------- pictures and formulas ----------
const pics = new Map();
function picture(src) {
  let i = pics.get(src);
  if (!i) { i = new Image(); i.onload = () => { i.ok = true; again(); }; i.src = src; pics.set(src, i); if (pics.size > 400) pics.delete(pics.keys().next().value); }
  return i.ok ? i : null;
}
let mathJax = null;
export function loadMath() {
  return mathJax ||= new Promise((ok, no) => {
    window.MathJax = { startup: { typeset: false }, svg: { fontCache: 'local' }, options: { enableMenu: false, enableAssistiveMml: false } };
    const s = document.createElement('script'); s.src = 'lib/mathjax.js'; s.onerror = no; s.onload = () => window.MathJax.startup.promise.then(() => ok(window.MathJax), no); document.head.append(s);
  });
}
const maths = new Map();
/** Returns { src, w, h, error } for a formula at 20 px letters. */
export async function setMath(tex, col) {
  const key = col + tex;
  if (maths.has(key)) return maths.get(key);
  const work = (async () => {
    const M = await loadMath(), svg = (await M.tex2svgPromise(tex, { display: true })).querySelector('svg');
    const bad = svg.querySelector('[data-mjx-error]')?.getAttribute('data-mjx-error') || '';
    const ex = 9, w = parseFloat(svg.getAttribute('width')) * ex, h = parseFloat(svg.getAttribute('height')) * ex;
    svg.setAttribute('width', w * 4); svg.setAttribute('height', h * 4); svg.removeAttribute('style'); svg.setAttribute('color', col);
    return { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg)), w, h, error: bad };
  })();
  maths.set(key, work); work.then(r => maths.set(key, r), () => maths.delete(key));
  return work;
}

// ---------- code ----------
export const LANGS = { python: 'Python', cpp: 'C++', java: 'Java', javascript: 'JavaScript', typescript: 'TypeScript', c: 'C', go: 'Go', rust: 'Rust', sql: 'SQL', bash: 'Shell', json: 'JSON', xml: 'HTML', css: 'CSS', plaintext: 'Plain' };
let hl = null, hlWork = null; const coded = new Map();
export const loadCode = () => hlWork ||= import('./lib/highlight.js').then(m => { hl = m.default; coded.clear(); again(); });
const TOKEN = { keyword: '#ff9ecb', built_in: '#7fdcff', type: '#7fdcff', literal: '#ffbe5c', number: '#ffbe5c', string: '#a6e887', comment: '#7fa3aa', title: '#8fbcff', attr: '#8fbcff', meta: '#c9b2ff', params: '#e8f4f3', symbol: '#ffbe5c', name: '#ff9ecb', 'selector-tag': '#ff9ecb', attribute: '#8fbcff', regexp: '#a6e887', variable: '#e8f4f3' };
function code(text, lang) {
  if (!hl) { loadCode(); return text.split('\n').map(t => [[t, '#e8f4f3']]); }
  const key = lang + '|' + text; let r = coded.get(key);
  if (r) return r;
  const box = document.createElement('template'); box.innerHTML = hl.highlight(text, { language: hl.getLanguage(lang) ? lang : 'plaintext' }).value;
  r = [[]];
  (function walk(n, col) {
    if (n.nodeType === 3) n.data.split('\n').forEach((t, i) => { if (i) r.push([]); if (t) r.at(-1).push([t, col]); });
    else n.childNodes.forEach(k => walk(k, (k.className && TOKEN[k.className.replace('hljs-', '').split(' ')[0]]) || col));
  })(box.content, '#e8f4f3');
  if (coded.size > 300) coded.clear();
  coded.set(key, r);
  return r;
}
export const CODE = { fs: 15, lh: 22, px: 16, top: 34, bottom: 14 };
export function sizeCode(text) {
  const c = measure(); c.font = `${CODE.fs}px ${MONO}`; c.textRendering = 'optimizeSpeed'; const l = text.split('\n');
  return { w: Math.max(160, ...l.map(q => c.measureText(q.replace(/\t/g, '    ')).width)) + CODE.px * 2, h: CODE.top + l.length * CODE.lh + CODE.bottom };
}

// ---------- one element ----------
/** env: { th: paper, get: id -> element, soon: { id: 0..1 } for the timelapse } */
export function drawEl(c, e, env) {
  const { th, get } = env;
  c.save();
  c.lineCap = c.lineJoin = 'round';
  const col = colour(th, e.col);
  switch (e.t) {
    case 'stroke': {
      c.translate(e.x, e.y);
      const path = strokePath(e);
      if (e.pen === 'hl') { c.globalAlpha = th.dark ? .38 : .34; c.strokeStyle = colour(th, e.col === 'yellow' && !th.dark ? 'yellow' : e.col); if (e.col === 'yellow' && !th.dark) c.strokeStyle = '#ffd400'; c.lineWidth = e.w; c.stroke(path); }
      else { c.fillStyle = col; c.fill(path); }
      break;
    }
    case 'shape': {
      const [p, extra] = shapePaths(e), sw = e.sw || 2.5;
      if (e.fill) { c.fillStyle = FILL(th, e.col); c.fill(p); }
      c.strokeStyle = col; c.lineWidth = sw; if (DASH[e.dash]) c.setLineDash(DASH[e.dash](sw)); c.stroke(p); c.stroke(extra);
      if (e.text) { const b = textBox(e), { fs, lines } = fit(e.text, b.w, b.h, e.fs || 20, 7, 600); c.fillStyle = colour(th, 'ink'); c.font = font(fs, 600); para(c, lines, b.x + b.w / 2, b.y + (b.h - lines.length * fs * 1.25) / 2, fs, 'center'); }
      break;
    }
    case 'line': {
      const pts = route(e, get), sw = e.sw || 2.5;
      c.strokeStyle = col; c.lineWidth = sw; if (DASH[e.dash]) c.setLineDash(DASH[e.dash](sw));
      c.beginPath(); c.moveTo(...pts[0]);
      if (e.route === 'elbow' && pts.length > 2) { for (let i = 1; i < pts.length - 1; i++) c.arcTo(...pts[i], ...pts[i + 1], Math.min(12, Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) / 2)); c.lineTo(...pts.at(-1)); }
      else for (let i = 1; i < pts.length; i++) c.lineTo(...pts[i]);
      c.stroke(); c.setLineDash([]);
      if (e.h1) arrowHead(c, pts, sw);
      if (e.h0) arrowHead(c, [...pts].reverse(), sw);
      if (e.text) {
        const m = middle(pts), fs = e.fs || 16; c.font = font(fs, 600); const w = c.measureText(e.text).width;
        if (env.clear) { c.globalCompositeOperation = 'destination-out'; c.fillStyle = '#000'; } else c.fillStyle = th.bg;
        c.beginPath(); c.roundRect(m[0] - w / 2 - 6, m[1] - fs * .72, w + 12, fs * 1.44, 4); c.fill(); c.globalCompositeOperation = 'source-over';
        c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(e.text, m[0], m[1] + 1);
      }
      break;
    }
    case 'note': {
      const f = Math.min(22, e.w * .16), p = new Path2D(), { x, y, w, h } = e;       // a corner that has come loose from the board
      p.moveTo(x, y); p.lineTo(x + w, y); p.lineTo(x + w, y + h - f); p.quadraticCurveTo(x + w - f * .2, y + h - f * .25, x + w - f, y + h); p.lineTo(x, y + h); p.closePath();
      c.fillStyle = NOTES[e.col] || NOTES.yellow; c.fill(p);
      c.fillStyle = '#0c2a3326'; c.beginPath(); c.moveTo(x + w, y + h - f); c.quadraticCurveTo(x + w - f * .2, y + h - f * .25, x + w - f, y + h); c.lineTo(x + w - f * .82, y + h - f * .82); c.closePath(); c.fill();
      if (e.text) { const m = Math.min(16, w * .09), { fs, lines } = fit(e.text, w - 2 * m, h - 2 * m, e.fs || 24); c.fillStyle = '#10303b'; c.font = font(fs, 550); c.beginPath(); c.rect(x, y, w, h); c.clip(); para(c, lines, x + m, y + m, fs, 'left'); }
      break;
    }
    case 'text': {
      const fs = e.fs || 24; c.fillStyle = col; c.font = font(fs); para(c, e.wrap ? wrap(e.text, font(fs), e.w) : e.text.split('\n'), e.x, e.y, fs, 'left');
      break;
    }
    case 'code': {
      const natural = sizeCode(e.text), k = e.w / natural.w;
      c.translate(e.x, e.y); c.scale(k, k);
      c.fillStyle = th.dark ? '#04161c' : '#0b2a34'; c.beginPath(); c.roundRect(0, 0, natural.w, natural.h, 8); c.fill();
      if (th.dark) { c.strokeStyle = '#28606e'; c.lineWidth = 1; c.stroke(); }
      c.textBaseline = 'middle'; c.fillStyle = '#9cc0c4'; c.font = font(12.5, 600); c.textAlign = 'left'; c.fillText(LANGS[e.lang] || 'Code', CODE.px, 17);
      c.font = `${CODE.fs}px ${MONO}`; c.textRendering = 'optimizeSpeed';     // <= stays <=
      code(e.text, e.lang).forEach((l, i) => { let x = CODE.px; for (const [t, q] of l) { const s = t.replace(/\t/g, '    '); c.fillStyle = q; c.fillText(s, x, CODE.top + (i + .5) * CODE.lh); x += c.measureText(s).width; } });
      break;
    }
    case 'math': {
      const m = maths.get(col + e.tex);
      if (m && m.src) { const i = picture(m.src); if (i) c.drawImage(i, e.x, e.y, e.w, e.h); }
      else if (!m) setMath(e.tex, col).then(() => again(), () => { });
      break;
    }
    case 'img': {
      const i = picture(e.src);
      if (i) c.drawImage(i, e.x, e.y, e.w, e.h); else { c.fillStyle = th.line; c.fillRect(e.x, e.y, e.w, e.h); }
      break;
    }
    case 'frame': {
      if (env.bare) break;
      c.strokeStyle = th.dark ? '#4b8594' : '#8fb0b7'; c.lineWidth = 1.5 / (env.zoom || 1); c.strokeRect(e.x, e.y, e.w, e.h);
      const fs = clamp(15 / (env.zoom || 1), 9, 60); c.fillStyle = th.dark ? '#9cc0c4' : '#4a6c75'; c.font = font(fs, 650); c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillText(e.name || 'Frame', e.x, e.y - fs * .35, e.w);
      break;
    }
  }
  c.restore();
}

/** Dots, squares or lines behind everything. */
export function drawPaper(c, meta, cam, W, H) {
  const th = themeOf(meta), kind = meta?.paper || 'dots';
  c.fillStyle = th.bg; c.fillRect(0, 0, W, H);
  if (kind === 'plain') return;
  let s = (kind === 'lines' ? 36 : 28) * cam.z; while (s < 14) s *= 4;
  const ox = ((-cam.x * cam.z) % s + s) % s, oy = ((-cam.y * cam.z) % s + s) % s;
  if (kind === 'dots') { c.fillStyle = th.dot; const r = clamp(s / 24, .8, 2.2); for (let x = ox; x < W; x += s) for (let y = oy; y < H; y += s) c.fillRect(x - r / 2, y - r / 2, r, r); return; }
  c.strokeStyle = th.line; c.lineWidth = 1; c.beginPath();
  for (let y = oy; y < H; y += s) { c.moveTo(0, Math.round(y) + .5); c.lineTo(W, Math.round(y) + .5); }
  if (kind === 'grid') for (let x = ox; x < W; x += s) { c.moveTo(Math.round(x) + .5, 0); c.lineTo(Math.round(x) + .5, H); }
  c.stroke();
}
/** The camera that shows a box in a window. */
export function camFor(b, W, H, pad = 40, maxZ = 2) {
  const z = clamp(Math.min((W - 2 * pad) / Math.max(1, b.w), (H - 2 * pad) / Math.max(1, b.h)), .03, maxZ);
  return { z, x: b.x + b.w / 2 - W / 2 / z, y: b.y + b.h / 2 - H / 2 / z };
}
