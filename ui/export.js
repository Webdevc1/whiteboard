// Pictures and PDFs of a board, drawn by the same code as the board itself.
import { drawEl, drawPaper, themeOf, loadMath, loadCode, setMath, colour, onLoaded } from './draw.js';
import { bounds, join, touches } from './geom.js';

/** Formulas, code colours and pictures load by themselves, but an export must wait for them. */
export async function ready(els, th) {
  if (els.some(e => e.t === 'code')) await loadCode();
  const m = els.filter(e => e.t === 'math'); if (m.length) { await loadMath(); await Promise.all(m.map(e => setMath(e.tex, colour(th, e.col)).catch(() => { }))); }
  if (!m.length && !els.some(e => e.t === 'img')) return;
  const c = document.createElement('canvas').getContext('2d'), env = { th, get: () => null };
  await new Promise(ok => { let t, off; const settle = () => { clearTimeout(t); t = setTimeout(() => { off(); ok(); }, 150); }; off = onLoaded(settle); els.forEach(e => (e.t === 'math' || e.t === 'img') && drawEl(c, e, env)); settle(); });
}
export async function picture(board, { box, only, paper = true, scale = 2, pad = 32, most = 8000, bare = true } = {}) {
  const get = i => board.alive(i), els = only || board.list(), th = themeOf(board.meta); await ready(els, th);
  const b = box || join(els.map(e => bounds(e, get))) || { x: 0, y: 0, w: 400, h: 250 }, x = b.x - pad, y = b.y - pad, w = b.w + 2 * pad, h = b.h + 2 * pad, k = Math.min(scale, most / w, most / h);
  const cv = document.createElement('canvas'); cv.width = Math.ceil(w * k); cv.height = Math.ceil(h * k); const c = cv.getContext('2d');
  if (paper) drawPaper(c, { ...board.meta, paper: paper === true ? 'plain' : paper }, { x, y, z: k }, cv.width, cv.height);
  c.setTransform(k, 0, 0, k, -x * k, -y * k);
  for (const e of els) if (touches(bounds(e, get), { x, y, w, h })) drawEl(c, e, { th, get, zoom: k, bare, clear: !paper });
  return cv;
}
export const blobOf = (cv, type = 'image/png', q) => new Promise(ok => cv.toBlob(ok, type, q));

/** One page for each picture. A PDF is a list of numbered objects and a table that says where each one starts. */
export async function pdf(canvases) {
  const parts = [], at = []; let size = 0; const enc = new TextEncoder();
  const put = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); size += u.length; }, obj = (n, ...d) => { at[n] = size; put(`${n} 0 obj\n`); d.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n%\u00e2\u00e3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, `<< /Type /Pages /Count ${canvases.length} /Kids [${canvases.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  for (const [i, cv] of canvases.entries()) {
    const n = 3 + i * 3, k = 842 / Math.max(cv.width, cv.height), w = (cv.width * k).toFixed(2), h = (cv.height * k).toFixed(2), jpg = new Uint8Array(await (await blobOf(cv, 'image/jpeg', .93)).arrayBuffer()), draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    obj(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream');
  }
  const start = size; put(`xref\n0 ${at.length}\n0000000000 65535 f \n${at.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${at.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
