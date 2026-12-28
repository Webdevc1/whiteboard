// The timelapse. It plays the board's own list of changes again: every stroke is drawn as fast as you drew it, and the time you spent thinking is cut out.
import { Board, byTime } from './model.js';
import { drawEl, drawPaper, themeOf, camFor } from './draw.js';
import { bounds, join, clamp } from './geom.js';
import { ready } from './export.js';
import { icon } from './icons.js';

export const SIZES = { wide: [1920, 1080], tall: [1080, 1920], square: [1080, 1080] };
const PAUSE = 450, POP = 260;

/** Steps with a start and an end in "drawing time", idle time removed. Things that were made in one go (a paste, a template) stay one step. */
export function steps(ops) {
  const out = []; let at = 0, lastReal = null;
  for (const { op, at: t } of byTime(ops)) {
    const same = out.at(-1); if (same && same.s === op.s && same.t === t) { same.ops.push(op); continue; }
    const drawn = op.c.t === 'stroke' && op.c.d > 0, len = drawn ? clamp(op.c.d, 60, 6000) : POP, began = t - (drawn ? op.c.d : 0);
    if (lastReal !== null) at += clamp(began - lastReal, 0, PAUSE);
    out.push({ s: op.s, t, ops: [op], from: at, to: at + len, drawn }); at += len; lastReal = t;
  }
  return { list: out, total: at };
}

export class Film {
  constructor(canvas, board) {
    this.cv = canvas; this.c = canvas.getContext('2d', { alpha: false }); this.src = board; this.t = 0; this.follow = false;
    Object.assign(this, steps(board.ops)); this.whole = join(board.list().map(e => bounds(e, i => board.alive(i)))) || { x: 0, y: 0, w: 800, h: 500 }; this.reset();
  }
  reset() { this.b = new Board(this.src.id); this.n = 0; this.focus = null; this.cam = null; }
  size(w, h) { this.cv.width = w; this.cv.height = h; this.cam = null; this.draw(this.t); }
  /** Draws the board as it was at time t. */
  draw(t) {
    if (t < this.t) this.reset(); this.t = t;
    const get = i => this.b.alive(i);
    while (this.n < this.list.length && this.list[this.n].to <= t) { const s = this.list[this.n++]; s.ops.forEach(o => this.b.apply(o)); this.look(s.ops, get); }
    const s = this.list[this.n]; let half = null;
    if (s?.drawn && s.from < t) { const c = s.ops[0].c, k = (t - s.from) / (s.to - s.from), m = Math.max(3, Math.ceil(c.p.length / 3 * k) * 3); half = { id: s.ops[0].i, ...c, p: c.p.slice(0, m) }; this.focus = this.near(bounds({ ...c, id: 'x' }, get)); }
    const { width: W, height: H } = this.cv, pad = Math.min(W, H) * .07, goal = camFor(this.follow && this.focus || this.whole, W, H, pad, this.follow ? 2.2 : 4);
    if (!this.follow || !this.cam) this.cam = goal; else { const k = .045, mid = q => [q.x + W / 2 / q.z, q.y + H / 2 / q.z], [ax, ay] = mid(this.cam), [bx, by] = mid(goal), z = this.cam.z * (goal.z / this.cam.z) ** k; this.cam = { z, x: ax + (bx - ax) * k - W / 2 / z, y: ay + (by - ay) * k - H / 2 / z }; }
    const c = this.c, th = themeOf(this.b.meta.bg ? this.b.meta : this.src.meta), env = { th, get, zoom: this.cam.z, bare: true }, cam = this.cam;
    c.setTransform(1, 0, 0, 1, 0, 0); drawPaper(c, this.b.meta.bg ? this.b.meta : this.src.meta, cam, W, H); c.setTransform(cam.z, 0, 0, cam.z, -cam.x * cam.z, -cam.y * cam.z);
    for (const e of this.b.list()) drawEl(c, e, env);
    if (half) drawEl(c, half, env);
  }
  near(b) { const m = 420, w = Math.max(b.w + 200, m * 1.6), h = Math.max(b.h + 160, m); return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h }; }
  look(ops, get) { const b = join(ops.map(o => this.b.alive(o.i)).filter(Boolean).slice(0, 80).map(e => bounds(e, get))); if (b) this.focus = this.near(b); }
}

export async function openFilm(el, board, { save, say, tall }) {
  if (!steps(board.ops).total || !board.list().length) { say('Draw something first, then the timelapse can show it.'); return; }
  await ready(board.list(), themeOf(board.meta));
  el.innerHTML = `<div class="screen"><canvas></canvas></div><div class="bar">
    <button class="icon" id="fPlay" title="Play or pause (Space)"></button><input type="range" id="fAt" min="0" max="1000" value="0" aria-label="Position"><span class="time"></span>
    <select id="fLen" aria-label="Length"><option value="15">15 seconds</option><option value="30" selected>30 seconds</option><option value="60">1 minute</option><option value="0">As fast as I drew</option></select>
    <select id="fSize" aria-label="Shape of the video"><option value="wide">Wide, 16:9</option><option value="tall">Tall, for Shorts</option><option value="square">Square</option></select>
    <select id="fCam" aria-label="Camera"><option value="">Whole board</option><option value="1">Follow the pen</option></select>
    <button class="main" id="fSave">Save video</button><button id="fEnd">Close</button></div>`;
  el.hidden = false;
  const $ = q => el.querySelector(q), film = new Film($('canvas'), board); let playing = false, last = 0, raf = 0, rec = null;
  const secs = () => +$('#fLen').value || film.total / 1000, clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const show = () => { $('#fAt').value = film.t / film.total * 1000; $('.time').textContent = `${clock(film.t / film.total * secs())} / ${clock(secs())}`; $('#fPlay').innerHTML = icon(playing ? 'pause' : 'play'); };
  const tick = now => {
    if (!playing) return; const dt = Math.min(100, now - last); last = now;
    film.draw(Math.min(film.total, film.t + dt * film.total / (secs() * 1000)));
    if (film.t >= film.total) { playing = false; if (rec) setTimeout(() => rec?.stop(), 1200); } show();
    if (playing) raf = requestAnimationFrame(tick); else if (rec) hold();
  };
  const hold = () => { if (rec) { film.draw(film.total); requestAnimationFrame(hold); } };       // the recorder only sees a frame when something is drawn
  const play = on => { playing = on; if (on) { if (film.t >= film.total) film.draw(0); last = performance.now(); raf = requestAnimationFrame(tick); } show(); };
  const shape = () => { film.size(...SIZES[$('#fSize').value]); show(); };
  $('#fPlay').onclick = () => play(!playing); $('#fAt').oninput = e => { playing = false; film.draw(e.target.value / 1000 * film.total); show(); };
  $('#fLen').onchange = show; $('#fSize').onchange = shape; $('#fCam').onchange = e => { film.follow = !!e.target.value; film.cam = null; film.draw(film.t); };
  const close = () => { playing = false; cancelAnimationFrame(raf); if (rec) { const r = rec; rec = null; r.onstop = null; r.stop(); } el.hidden = true; el.innerHTML = ''; removeEventListener('keydown', keys, true); };
  const keys = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (!rec) play(!playing); } };
  addEventListener('keydown', keys, true); $('#fEnd').onclick = close; el.close = close;
  $('#fSave').onclick = () => {
    if (rec) { const r = rec; rec = null; r.onstop = null; r.stop(); playing = false; lock(false); return say('Stopped. No video was saved.'); }
    const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder?.isTypeSupported(t));
    if (!type) return say('This device can\'t make videos. Save it on your laptop.');
    const chunks = []; film.draw(0); rec = new MediaRecorder(film.cv.captureStream(60), { mimeType: type, videoBitsPerSecond: 14e6 });
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = async () => { rec = null; lock(false); const ok = await save(`${(board.meta.name || 'Board').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'Board'} timelapse.${type.includes('mp4') ? 'mp4' : 'webm'}`, new Blob(chunks, { type: type.split(';')[0] })); if (ok) say('Video saved.'); };
    rec.start(1000); lock(true); play(true);
  };
  const lock = on => { for (const q of el.querySelectorAll('select, input, #fPlay')) q.disabled = on; $('#fSave').textContent = on ? 'Stop recording' : 'Save video'; };
  if (tall) $('#fSize').value = 'tall'; shape(); film.draw(0); play(true);
  return { film, close };
}
