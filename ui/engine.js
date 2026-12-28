// The board you touch: camera, pen, tools, selection. Two canvases: `base` holds everything finished, `top` what is moving right now, so a long board doesn't slow the pen down.
import { newId, History } from './model.js';
import { drawEl, drawPaper, themeOf, colour, camFor, sizeText, loadCode } from './draw.js';
import { bounds, hit, inside, touches, join, clamp, round, dist, recognise, cut, inPoly, hasBox, strokePts, tidy, route } from './geom.js';

const HOLD = 480;
export class Engine {
  constructor(base, top, on, { clear = false } = {}) {
    Object.assign(this, { base, top, on, board: null, cam: { x: 0, y: 0, z: 1 }, tool: 'pen', sel: new Set(), patch: new Map(), ghosts: new Map(), live: new Map(), lasers: new Map(), pens: new Map(), cuts: new Map(), fingers: 'draw', penSeen: false, W: 1, H: 1, act: null, guides: [], hover: null, readOnly: false, clear });
    this.style = {
      pen: { col: 'ink', w: 3, tidy: false }, hl: { col: 'yellow', w: 20 }, eraser: { cut: false, w: 12 },
      shape: { kind: 'rect', col: 'teal', fill: true, dash: '', sw: 2.5 }, line: { route: 'straight', col: 'ink', dash: '', sw: 2.5, h1: true, h0: false },
      note: { col: 'yellow' }, text: { col: 'ink', fs: 24 },
    };
    this.b = base.getContext('2d', { alpha: clear }); this.t = top.getContext('2d');
    this.ptrs = new Map(); this.held = {};
    this.get = id => this.view(this.board.alive(id));
    new ResizeObserver(() => this.resize()).observe(top.parentElement);
    top.addEventListener('pointerdown', e => this.down(e)); top.addEventListener('pointermove', e => this.move(e));
    for (const n of ['pointerup', 'pointercancel']) top.addEventListener(n, e => this.up(e));
    top.addEventListener('pointerleave', () => { this.mouse = null; this.ask(); });
    top.addEventListener('wheel', e => this.wheel(e), { passive: false });
    top.addEventListener('contextmenu', e => e.preventDefault());
    top.addEventListener('dblclick', e => this.dbl(e));
    this.resize();
  }

  // ---------- board and changes ----------
  open(board, cam) {
    this.cancel(); this.board = board; this.hist = new History(); this.sel.clear();
    for (const m of [this.patch, this.ghosts, this.live, this.cuts]) m.clear();
    if (cam) this.cam = cam; else this.fitAll(false);
    this.refresh(); this.on.select?.();
  }
  /** changes: [{ i, c }]. Everything you do on the board goes through here. */
  commit(changes, { undo = true } = {}) {
    if (!changes.length || this.readOnly) return;
    if (undo) this.hist.add(History.inverse(this.board, changes));
    this.send(changes);
  }
  send(changes) {
    const now = Date.now(), ops = changes.map(({ i, c }) => this.board.change(this.site, i, c, now));
    this.on.ops(ops); this.trimSel(); if (!this.onTop(ops)) this.refresh();
  }
  /** One new stroke on top of everything needs no new picture of the whole board. */
  onTop(ops) {
    const e = ops.length === 1 && ops[0].c.t === 'stroke' && this.board.alive(ops[0].i); if (!e || this.dirty || e.z !== this.board.top || this.clear) return false;
    this.world(this.b); drawEl(this.b, e, this.env()); this.ask(); return true;
  }
  add(els) { const top = this.board.top; this.commit(els.map(({ id, ...c }, n) => ({ i: id || newId(), c: { ...c, z: c.z ?? top + n + 1 } }))); }
  undo() { this.cancel(); const c = this.hist.undo(this.board); if (c) this.send(c); return !!c; }
  redo() { this.cancel(); const c = this.hist.redo(this.board); if (c) this.send(c); return !!c; }
  /** Changes from the other device. */
  received(ops) {
    let r = true;
    for (const o of ops) { if (this.board.apply(o) === 'gap') r = false; this.live.delete(o.i); this.ghosts.delete(o.i); }
    this.trimSel(); if (!this.onTop(ops)) this.refresh(); return r;
  }
  trimSel() { for (const id of this.sel) if (!this.board.alive(id)) this.sel.delete(id); this.on.select?.(); }
  heard(m) {                                          // something live from the other device
    const now = performance.now();
    if (m.a === 'draw') { let e = this.live.get(m.id); if (m.el) this.live.set(m.id, e = { id: m.id, ...m.el, p: [] }); if (e?.p && m.p && m.n === e.p.length) e.p.push(...m.p); this.pens.set(m.s, { x: m.x, y: m.y, at: now, name: m.name }); }
    else if (m.a === 'shape') this.live.set(m.id, { id: m.id, ...m.el });
    else if (m.a === 'end') { this.live.delete(m.id); }
    else if (m.a === 'move') { for (const i in m.c) this.ghosts.set(i, m.c[i]); this.refresh(); }
    else if (m.a === 'still') { this.ghosts.clear(); this.refresh(); }
    else if (m.a === 'laser') this.laserPoint(m.s, m.x, m.y, m.up);
    else if (m.a === 'pen') this.pens.set(m.s, { x: m.x, y: m.y, at: now, name: m.name });
    this.ask();
  }
  tell(m, every = 0) {                                // at most once every so many ms
    const now = performance.now(), key = m.a;
    if (every && now - (this.held[key] || 0) < every) return false;
    this.held[key] = now; this.on.live?.(m); return true;
  }
  view(e) { if (!e) return null; const p = this.patch.get(e.id) || this.ghosts.get(e.id); return p ? { ...e, ...p } : e; }
  selected() { return [...this.sel].map(i => this.get(i)).filter(Boolean); }
  box(els = this.selected()) { return join(els.map(e => bounds(e, this.get))); }

  // ---------- camera ----------
  resize() {
    const p = this.top.parentElement; this.dpr = Math.min(3, window.devicePixelRatio || 1); this.W = p.clientWidth || 1; this.H = p.clientHeight || 1;
    for (const c of [this.base, this.top]) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr); }
    if (this.board) { this.refresh(); this.moved(); }
  }
  at(e) { return [this.cam.x + e.offsetX / this.cam.z, this.cam.y + e.offsetY / this.cam.z]; }
  screen(x, y) { return [(x - this.cam.x) * this.cam.z, (y - this.cam.y) * this.cam.z]; }
  zoom(z, sx = this.W / 2, sy = this.H / 2) { z = clamp(z, .03, 12); const c = this.cam; c.x += sx / c.z - sx / z; c.y += sy / c.z - sy / z; c.z = z; this.moved(true); }
  pan(dx, dy) { this.cam.x -= dx / this.cam.z; this.cam.y -= dy / this.cam.z; this.moved(true); }
  moved(mine) { this.refresh(); this.on.cam?.(mine); }
  rect() { return [this.cam.x, this.cam.y, this.W / this.cam.z, this.H / this.cam.z]; }
  fly(cam, ms = 420) {
    cancelAnimationFrame(this.flying);
    if (ms <= 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.cam = { ...cam }; return this.moved(true); }
    const a = { ...this.cam }, t0 = performance.now(), mid = c => [c.x + this.W / 2 / c.z, c.y + this.H / 2 / c.z], [ax, ay] = mid(a), [bx, by] = mid(cam);
    const step = t => {
      const k = clamp((t - t0) / ms, 0, 1), s = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2, z = a.z * (cam.z / a.z) ** s;
      this.cam = { z, x: ax + (bx - ax) * s - this.W / 2 / z, y: ay + (by - ay) * s - this.H / 2 / z }; this.moved(true);
      if (k < 1) this.flying = requestAnimationFrame(step);
    };
    this.flying = requestAnimationFrame(step);
  }
  fitAll(anim = true) {
    const b = this.board && join(this.board.list().map(e => bounds(e, this.get)));
    this.fly(b ? camFor(b, this.W, this.H, this.W < 700 ? 24 : 90, 1) : { x: -this.W / 2, y: -this.H / 2, z: 1 }, anim ? 420 : 0);
  }
  /** Show what the other device sees. */
  showRect([x, y, w, h]) { cancelAnimationFrame(this.flying); this.cam = camFor({ x, y, w, h }, this.W, this.H, 0, 12); this.moved(false); }

  // ---------- drawing ----------
  refresh() { this.dirty = true; this.ask(); }
  ask() { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.paint(); }); }
  world(c) { const k = this.cam.z * this.dpr; c.setTransform(k, 0, 0, k, -this.cam.x * k, -this.cam.y * k); }
  env() { return { th: themeOf(this.board.meta), get: this.get, zoom: this.cam.z, bare: this.bare, clear: this.clear }; }
  paint() {
    if (!this.board) return;
    if (this.dirty) {
      this.dirty = false;
      const c = this.b, seen = { x: this.cam.x, y: this.cam.y, w: this.W / this.cam.z, h: this.H / this.cam.z }, env = this.env();
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); if (this.clear) c.clearRect(0, 0, this.W, this.H); else drawPaper(c, this.board.meta, this.cam, this.W, this.H); this.world(c);
      for (const raw of this.board.list()) {
        if (raw.id === this.editing) { if (raw.t === 'text' || raw.t === 'code' || raw.t === 'math') continue; }
        const parts = this.cuts.get(raw.id);
        if (parts) { parts.forEach(q => drawEl(c, q, env)); continue; }
        const e = raw.id === this.editing ? { ...this.view(raw), text: '' } : this.view(raw), b = bounds(e, this.get);
        if (e.t !== 'frame' && !touches(b, seen)) continue;
        drawEl(c, e, env);
      }
    }
    this.paintTop();
  }
  paintTop() {
    const c = this.t, env = this.env(), z = this.cam.z, now = performance.now(), th = env.th, cy = th.dark ? '#2aeefb' : '#00899a';
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.top.width, this.top.height); this.world(c);
    let more = false;
    for (const e of this.live.values()) if (e.t !== 'stroke' || e.p.length) drawEl(c, e, env);
    const a = this.act;
    if (a?.draft) {
      const d = a.draft;
      if (d.t === 'stroke' && a.guess?.length) drawEl(c, { ...d, p: [...d.p, ...a.guess] }, env); else drawEl(c, d, env);
    }
    if (a?.target) { const e = this.get(a.target); if (e) { c.strokeStyle = cy; c.lineWidth = 3 / z; c.strokeRect(e.x - 5 / z, e.y - 5 / z, e.w + 10 / z, e.h + 10 / z); } }
    c.strokeStyle = cy; c.lineWidth = 1.4 / z;
    if (this.sel.size && !this.editing) {
      const els = this.selected();
      if (els.length > 1) for (const e of els) { const b = bounds(e, this.get); c.globalAlpha = .45; c.strokeRect(b.x, b.y, b.w, b.h); c.globalAlpha = 1; }
      const b = this.box(els);
      if (b) {
        if (!(els.length === 1 && els[0].t === 'line')) c.strokeRect(b.x - 4 / z, b.y - 4 / z, b.w + 8 / z, b.h + 8 / z);
        for (const h of this.handles()) {
          c.beginPath(); const r = (h.k === 'dot' ? 4.5 : 5.5) / z;
          if (h.k === 'dot') { c.arc(h.x, h.y, r, 0, 7); c.fillStyle = cy; c.fill(); } else { c.roundRect(h.x - r, h.y - r, 2 * r, 2 * r, 2 / z); c.fillStyle = th.bg; c.fill(); c.stroke(); }
        }
      }
    }
    if (a?.kind === 'marquee' && a.box) { c.fillStyle = cy + '1c'; c.fillRect(a.box.x, a.box.y, a.box.w, a.box.h); c.strokeRect(a.box.x, a.box.y, a.box.w, a.box.h); }
    if (a?.kind === 'lasso' && a.pts.length > 1) { c.setLineDash([6 / z, 5 / z]); c.fillStyle = cy + '1c'; c.beginPath(); a.pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); c.fill(); c.stroke(); c.setLineDash([]); }
    c.strokeStyle = '#ff5b8a'; c.lineWidth = 1 / z;
    for (const g of this.guides) { c.beginPath(); c.moveTo(g[0], g[1]); c.lineTo(g[2], g[3]); c.stroke(); }
    if (this.nowTool() === 'eraser' && (a?.at || this.mouse)) { const [x, y] = a?.at || this.mouse; c.strokeStyle = th.dark ? '#eaf5f4' : '#10303b'; c.lineWidth = 1.5 / z; c.beginPath(); c.arc(x, y, this.style.eraser.w / z, 0, 7); c.stroke(); }

    c.lineCap = c.lineJoin = 'round';
    for (const [who, L] of this.lasers) {
      const keep = L.filter(p => now - p.at < 900);
      if (!keep.length) { this.lasers.delete(who); continue; }
      this.lasers.set(who, keep); more = true;
      for (const [w, col] of [[9, '#ff2d5570'], [3.5, '#ff2d55'], [1.4, '#ffffff']])
        for (let i = 1; i < keep.length; i++) { if (keep[i].first) continue; const k = 1 - (now - keep[i].at) / 900; c.strokeStyle = col; c.lineWidth = w * k / z; c.beginPath(); c.moveTo(keep[i - 1].x, keep[i - 1].y); c.lineTo(keep[i].x, keep[i].y); c.stroke(); }
      const tip = keep.at(-1); if (now - tip.at < 160) { c.fillStyle = '#ff2d55'; c.beginPath(); c.arc(tip.x, tip.y, 5 / z, 0, 7); c.fill(); }
    }
    for (const [who, p] of this.pens) {
      const age = now - p.at; if (age > 2500) { this.pens.delete(who); continue; }
      more = true; c.globalAlpha = clamp((2500 - age) / 600, 0, 1); c.fillStyle = '#ffbe5c'; c.beginPath(); c.arc(p.x, p.y, 5 / z, 0, 7); c.fill();
      c.font = `600 ${12 / z}px Atkinson, sans-serif`; c.textAlign = 'left'; c.textBaseline = 'middle'; const w = c.measureText(p.name || '').width;
      c.beginPath(); c.roundRect(p.x + 10 / z, p.y - 20 / z, w + 12 / z, 18 / z, 4 / z); c.fill(); c.fillStyle = '#2b1a00'; c.fillText(p.name || '', p.x + 16 / z, p.y - 10.5 / z); c.globalAlpha = 1;
    }
    if (more) this.ask();
  }
  laserPoint(who, x, y, first) { const L = this.lasers.get(who) || []; L.push({ x, y, first, at: performance.now() }); this.lasers.set(who, L); this.ask(); }

  // ---------- selection handles ----------
  handles() {
    const els = this.selected(), z = this.cam.z, m = 4 / z; if (!els.length || this.readOnly) return [];
    const b = this.box(els), one = els.length === 1 ? els[0] : null;
    if (one?.lock) return [];
    if (one?.t === 'line') { const r = route(one, this.get); return [{ k: 'a', x: r[0][0], y: r[0][1] }, { k: 'b', x: r.at(-1)[0], y: r.at(-1)[1] }]; }
    const o = [['nw', b.x - m, b.y - m], ['ne', b.x + b.w + m, b.y - m], ['se', b.x + b.w + m, b.y + b.h + m], ['sw', b.x - m, b.y + b.h + m]].map(([k, x, y]) => ({ k, x, y }));
    if (one?.t === 'text') o.push({ k: 'wrap', x: b.x + b.w + m, y: b.y + b.h / 2 });
    if (one && (one.t === 'shape' || one.t === 'note')) { const d = 20 / z; o.push(...[[b.x + b.w / 2, b.y - d], [b.x + b.w + d, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h + d], [b.x - d, b.y + b.h / 2]].map(([x, y]) => ({ k: 'dot', x, y }))); }
    return o;
  }
  pick(x, y, tol = 7) {
    let soft = null;
    const L = this.board.list();
    for (let i = L.length - 1; i >= 0; i--) {
      const e = this.view(L[i]); if (e.lock && !this.pickLocked) continue;
      const h = hit(e, x, y, tol / this.cam.z, this.get);
      if (h === 2) return e;
      if (h === 1 && (!soft || e.w * e.h < soft.w * soft.h)) soft = e;
    }
    return soft;
  }
  family(e) { return e.g ? this.board.list().filter(q => q.g === e.g).map(q => q.id) : [e.id]; }
  select(ids) { this.sel = new Set(ids); this.on.select?.(); this.ask(); }
  stick(x, y, not) {                                  // what a connector's end would hold on to
    const L = this.board.list();
    for (let i = L.length - 1; i >= 0; i--) { const e = this.view(L[i]); if (hasBox(e) && e.t !== 'frame' && e.id !== not && inside(e, x, y, 10 / this.cam.z)) return e.id; }
    return null;
  }

  // ---------- pointers ----------
  setTool(t) { this.cancel(); this.tool = t; if (t !== 'select') this.select([]); this.on.tool?.(); this.ask(); }
  nowTool() { return this.act?.tool || this.tool; }
  down(e) {
    if (!this.board) return;
    this.on.touch?.(); e.preventDefault();
    cancelAnimationFrame(this.flying);
    const pen = e.pointerType === 'pen', touch = e.pointerType === 'touch';
    if (pen && !this.penSeen) { this.penSeen = true; this.fingers = 'move'; this.on.penFound?.(); }
    if (touch && (this.act?.pen || performance.now() - (this.penUp ?? -1e9) < 250)) return;   // the hand resting on the screen
    try { this.top.setPointerCapture(e.pointerId); } catch { }
    this.ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY, x0: e.offsetX, y0: e.offsetY });
    if (pen && this.act) this.cancel();
    if (touch) {
      const n = this.ptrs.size;
      if (n === 1) this.tap = { t: performance.now(), n: 1, ok: true }; else if (this.tap) this.tap.n = n;
      if (n >= 2) { this.cancel(); this.act = { kind: 'pinch' }; this.pinch = null; return; }
    }
    const [x, y] = this.at(e);
    let tool = this.tool;
    if (e.button === 1 || this.space || (touch && this.fingers === 'move' && !['select', 'laser'].includes(tool)) || this.readOnly && tool !== 'laser') tool = 'hand';
    else if (e.button === 5 || (pen && (e.buttons & 34))) tool = 'eraser';       // the pen's other end, or its button
    else if (e.button === 2) tool = 'hand';
    this.act = { kind: tool, tool, pen, touch, id: e.pointerId, x0: x, y0: y, sx: e.offsetX, sy: e.offsetY, shift: e.shiftKey, t0: performance.now() };
    this['start_' + tool]?.(x, y, e);
    this.ask();
  }
  move(e) {
    const p = this.ptrs.get(e.pointerId);
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') { this.mouse = this.at(e); if (!this.act) { this.hoverAt(...this.mouse); if (this.nowTool() === 'eraser') this.ask(); } }
    if (!p) return;
    p.x = e.offsetX; p.y = e.offsetY;
    if (this.tap && dist(p.x, p.y, p.x0, p.y0) > 12) this.tap.ok = false;
    const a = this.act; if (!a) return;
    if (a.kind === 'pinch') return this.pinching();
    if (a.id !== e.pointerId) return;
    const [x, y] = this.at(e);
    if (!a.far && dist(e.offsetX, e.offsetY, a.sx, a.sy) > 4) a.far = true;
    this['drag_' + a.kind]?.(x, y, e);
    this.ask();
  }
  up(e) {
    if (!this.ptrs.delete(e.pointerId)) return;
    const a = this.act;
    if (e.pointerType === 'pen') this.penUp = performance.now();
    if (a?.kind === 'pinch') {
      this.pinch = null;
      if (!this.ptrs.size) {
        this.act = null; const t = this.tap;
        if (t?.ok && performance.now() - t.t < 350) { if (t.n === 2) { if (this.undo()) this.on.say?.('Undone'); } else if (t.n === 3 && this.redo()) this.on.say?.('Redone'); }
      }
      return;
    }
    if (!a || a.id !== e.pointerId) return;
    if (e.type === 'pointercancel') return this.cancel();
    clearTimeout(a.hold);
    const [x, y] = this.at(e);
    this['end_' + a.kind]?.(x, y, e);
    if (this.act === a) this.act = null;
    this.guides = []; this.ask();
  }
  cancel() {
    const a = this.act; if (!a) return;
    clearTimeout(a.hold); if (a.draft) this.tell({ a: 'end', id: a.draft.id }); if (a.moved) this.tell({ a: 'still' });
    this.patch.clear(); this.cuts.clear(); this.guides = []; this.act = null; this.refresh();
  }
  pinching() {
    const [p, q] = [...this.ptrs.values()]; if (!q) return;
    const d = dist(p.x, p.y, q.x, q.y), mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, was = this.pinch; this.pinch = { d, mx, my };
    if (!was) return;
    if (this.tap?.ok) { this.pinch = was; if (Math.abs(d - was.d) < 8 && dist(mx, my, was.mx, was.my) < 8) return; this.tap.ok = false; this.pinch = { d, mx, my }; return; }
    this.cam.x -= (mx - was.mx) / this.cam.z; this.cam.y -= (my - was.my) / this.cam.z;
    this.zoom(this.cam.z * d / Math.max(1, was.d), mx, my);
  }
  wheel(e) {
    e.preventDefault(); cancelAnimationFrame(this.flying);
    const k = e.deltaMode === 1 ? 30 : 1;
    if (e.ctrlKey || e.metaKey) this.zoom(this.cam.z * Math.exp(-clamp(e.deltaY * k, -120, 120) * (Math.abs(e.deltaY) < 40 ? .01 : .0025)), e.offsetX, e.offsetY);
    else if (e.shiftKey && !e.deltaX) this.pan(-e.deltaY * k, 0); else this.pan(-e.deltaX * k, -e.deltaY * k);
  }
  hoverAt(x, y) {
    let cur = { hand: 'grab', select: 'default', text: 'text', eraser: 'none' }[this.space ? 'hand' : this.tool] || 'crosshair';
    if (this.tool === 'select' && !this.space) { const h = this.handleAt(x, y); if (h) cur = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', wrap: 'ew-resize', dot: 'crosshair', a: 'move', b: 'move' }[h.k]; else if (this.pick(x, y)) cur = 'move'; }
    this.top.style.cursor = cur;
  }
  handleAt(x, y, r = this.act?.touch || this.act?.pen ? 16 : 9) { return this.handles().find(h => dist(x, y, h.x, h.y) <= r / this.cam.z); }

  // ---------- hand and laser ----------
  start_hand(x, y, e) { this.act.lx = e.offsetX; this.act.ly = e.offsetY; this.top.style.cursor = 'grabbing'; }
  drag_hand(x, y, e) { const a = this.act; this.pan(e.offsetX - a.lx, e.offsetY - a.ly); a.lx = e.offsetX; a.ly = e.offsetY; }
  end_hand() { this.top.style.cursor = 'grab'; }
  start_laser(x, y) { this.laserPoint('me', x, y, true); this.tell({ a: 'laser', x, y, up: true }); }
  drag_laser(x, y, e) { for (const q of e.getCoalescedEvents?.() || []) this.laserPoint('me', ...this.at(q)); this.laserPoint('me', x, y); this.tell({ a: 'laser', x: round(x), y: round(y) }, 25); }

  // ---------- pen and highlighter ----------
  start_pen(x, y, e, pen = 'pen') {
    const s = this.style[pen], a = this.act;
    a.n = this.cam.z > 3 ? 100 : 10;
    a.draft = { id: newId(), t: 'stroke', ...(pen === 'hl' ? { pen: 'hl' } : {}), x: round(x, a.n), y: round(y, a.n), p: [0, 0, a.pen ? round(e.pressure, 100) : .5], w: round(s.w / this.cam.z, 100), col: s.col, ...(a.pen ? { pr: 1 } : {}) };
    if (this.style.pen.keep) a.draft.w = s.w;
    a.sent = 0; this.shareDraft(true); this.waitHold(e);
  }
  start_hl(x, y, e) { this.start_pen(x, y, e, 'hl'); }
  drag_pen(x, y, e) {
    const a = this.act, d = a.draft;
    if (a.snapped) return this.stretch(x, y);
    const put = (ev, to) => {
      const [px, py] = this.at(ev), n = to.length, L = n ? to : d.p, m = L.length;
      const dx = round(px - d.x, a.n), dy = round(py - d.y, a.n);
      if (dist(dx, dy, L[m - 3], L[m - 2]) * this.cam.z < .9) return;
      to.push(dx, dy, a.pen ? round(ev.pressure || .02, 100) : .5);
    };
    const all = e.getCoalescedEvents?.() || [];
    for (const ev of all.length ? all : [e]) put(ev, d.p);
    a.guess = []; if (a.pen) for (const ev of (e.getPredictedEvents?.() || []).slice(0, 2)) put(ev, a.guess);
    if (dist(e.offsetX, e.offsetY, a.hx, a.hy) > 5) this.waitHold(e);
    this.shareDraft();
  }
  drag_hl(x, y, e) { this.drag_pen(x, y, e); }
  shareDraft(first) {
    const a = this.act, d = a.draft;
    if (!first && performance.now() - a.last < 33) return;
    a.last = performance.now(); const { p, id, ...el } = d;
    this.on.live?.({ a: 'draw', id, ...(first ? { el } : {}), n: a.sent, p: p.slice(a.sent), x: round(d.x + p.at(-3)), y: round(d.y + p.at(-2)) }); a.sent = p.length;
  }
  waitHold(e) { const a = this.act; a.hx = e.offsetX; a.hy = e.offsetY; clearTimeout(a.hold); if (a.kind === 'pen') a.hold = setTimeout(() => this.act === a && a.far && this.snap(false), HOLD); }
  /** Rough to clean. Holding still at the end of a stroke asks for it; the "clean shapes" switch does it by itself, but only when it's sure. */
  snap(strict) {
    const a = this.act, d = a.draft, r = recognise(strokePts(d).map(([x, y]) => [x * this.cam.z, y * this.cam.z]), strict);
    if (!r) return false;
    const u = v => v / this.cam.z, look = { col: d.col, sw: round(d.w * .9, 100) };
    this.tell({ a: 'end', id: d.id });
    if (r.t === 'line') {
      const end = ([x, y]) => { const id = this.stick(u(x), u(y)); return { x: round(u(x)), y: round(u(y)), ...(id ? { id } : {}) }; };
      const A = end(r.a), B = end(r.b); if (A.id && A.id === B.id) { delete A.id; delete B.id; }
      a.draft = { id: d.id, t: 'line', a: A, b: B, ...look, ...(r.arrow || (A.id && B.id) ? { h1: true } : {}) };
    } else a.draft = { id: d.id, t: 'shape', kind: r.kind, x: round(u(r.x)), y: round(u(r.y)), w: round(u(r.w)), h: round(u(r.h)), ...look };
    a.snapped = true; a.d = performance.now() - a.t0; navigator.vibrate?.(12); this.on.live?.({ a: 'shape', id: d.id, el: a.draft }); this.ask(); return true;
  }
  stretch(x, y) {                                     // keep holding after the snap to set the size
    const a = this.act, d = a.draft; if (!a.from) { a.from = [x, y]; a.was = { ...d }; }
    if (dist(x, y, ...a.from) * this.cam.z < 6) return;
    if (d.t === 'line') { const id = this.stick(x, y); d.b = { x: round(x), y: round(y), ...(id && id !== d.a.id ? { id } : {}) }; }
    else { const cx = a.was.x + a.was.w / 2, cy = a.was.y + a.was.h / 2, k = clamp(dist(x, y, cx, cy) / Math.max(1, dist(...a.from, cx, cy)), .2, 6); d.w = round(a.was.w * k); d.h = round(a.was.h * k); d.x = round(cx - d.w / 2); d.y = round(cy - d.h / 2); }
    if (this.tell({ a: 'shape', id: d.id, el: d }, 40)) this.ask();
  }
  end_pen() {
    const a = this.act; a.guess = null;
    if (!a.snapped && a.kind === 'pen' && this.style.pen.tidy && a.far) this.snap(true);
    const d = a.draft; if (!d) return;
    this.add([{ ...d, d: Math.round(a.d || performance.now() - a.t0) }]);
  }
  end_hl() { this.end_pen(); }

  // ---------- eraser ----------
  start_eraser(x, y) { this.act.gone = new Set(); this.drag_eraser(x, y); }
  drag_eraser(x, y, e) {
    const a = this.act, r = this.style.eraser.w / this.cam.z, pts = (e?.getCoalescedEvents?.() || []).map(q => this.at(q)); if (!pts.length) pts.push([x, y]);
    const from = a.at || pts[0], path = [];
    for (const q of pts) { const p = path.at(-1) || from, n = Math.max(1, Math.ceil(dist(...p, ...q) / r)); for (let i = 1; i <= n; i++) path.push([p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n]); }
    a.at = pts.at(-1); let any = false;
    for (const el of this.board.list()) {
      if (el.lock || !['stroke', 'line', 'shape', 'text', 'math'].includes(el.t)) continue;
      if (el.t === 'stroke' && this.style.eraser.cut) {
        for (const q of path) {
          const parts = this.cuts.get(el.id) || [el], out = []; let ch = false;
          for (const s of parts) { const c = cut(s, ...q, r); if (!c) { out.push(s); continue; } ch = true; for (const run of c) { const [X, Y] = run, p = run.map((v, i) => i % 3 === 0 ? round(v - X, 100) : i % 3 === 1 ? round(v - Y, 100) : v); const { kx, ky, ...rest } = s; out.push({ ...rest, id: newId(), x: round(X, 100), y: round(Y, 100), p }); } }
          if (ch) { this.cuts.set(el.id, out); any = true; }
        }
      } else if (!this.cuts.has(el.id) && path.some(q => hit(el, ...q, r, this.get) === 2)) { this.cuts.set(el.id, []); any = true; }
    }
    if (any) this.refresh();
  }
  end_eraser() {
    const ch = []; for (const [i, parts] of this.cuts) { ch.push({ i, c: { del: true } }); for (const { id, ...c } of parts) ch.push({ i: id, c: { ...c, d: 0 } }); }
    this.cuts.clear(); this.commit(ch);
  }

  // ---------- shapes, lines, notes, frames ----------
  start_shape(x, y) { const s = this.style.shape; this.act.draft = { id: newId(), t: 'shape', kind: s.kind, x, y, w: 0, h: 0, col: s.col, sw: s.sw, ...(s.fill ? { fill: true } : {}), ...(s.dash ? { dash: s.dash } : {}) }; }
  drag_shape(x, y, e) {
    const a = this.act, d = a.draft; let w = x - a.x0, h = y - a.y0;
    if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
    Object.assign(d, { x: round(Math.min(a.x0, a.x0 + w)), y: round(Math.min(a.y0, a.y0 + h)), w: round(Math.abs(w)), h: round(Math.abs(h)) });
    this.tell({ a: 'shape', id: d.id, el: d }, 40);
  }
  end_shape() {
    const a = this.act, d = a.draft;
    if (d.w * this.cam.z < 8 && d.h * this.cam.z < 8) { const sq = ['ellipse', 'diamond', 'person'].includes(d.kind); d.w = sq ? 130 : 170; d.h = d.t === 'frame' ? 100 : sq ? 130 : 100; if (d.t === 'frame') { d.w = 960; d.h = 540; } d.x = round(a.x0 - d.w / 2); d.y = round(a.y0 - d.h / 2); }
    this.act = null; this.add([d]); this.setTool('select'); this.select([d.id]);
  }
  start_frame(x, y) { this.act.draft = { id: newId(), t: 'frame', x, y, w: 0, h: 0, name: `Frame ${this.frames().length + 1}` }; }
  drag_frame(x, y, e) { this.drag_shape(x, y, e); }
  end_frame() { this.end_shape(); }
  start_line(x, y) { const s = this.style.line, id = this.stick(x, y); this.act.draft = { id: newId(), t: 'line', a: { x: round(x), y: round(y), ...(id ? { id } : {}) }, b: { x, y }, col: s.col, sw: s.sw, route: s.route, ...(s.h1 ? { h1: true } : {}), ...(s.h0 ? { h0: true } : {}), ...(s.dash ? { dash: s.dash } : {}) }; }
  drag_line(x, y, e) {
    const a = this.act, d = a.draft, end = a.end || 'b', other = end === 'b' ? d.a : d.b, id = this.stick(x, y, other.id);
    if (e.shiftKey && !id) { const g = Math.round(Math.atan2(y - other.y, x - other.x) / (Math.PI / 12)) * Math.PI / 12, l = dist(x, y, other.x, other.y); x = other.x + Math.cos(g) * l; y = other.y + Math.sin(g) * l; }
    a.target = id; d[end] = { x: round(x), y: round(y), ...(id ? { id } : {}) };
    this.tell({ a: 'shape', id: d.id, el: d }, 40);
  }
  end_line() {
    const a = this.act, d = a.draft; if (!a.far) return this.cancel();
    this.act = null;
    if (a.end) { this.patch.clear(); this.commit([{ i: d.id, c: { [a.end]: d[a.end] } }]); } else { this.add([d]); if (a.quick) this.setTool('select'); this.setTool('select'); this.select([d.id]); }
  }
  start_note() { }
  end_note(x, y) { const s = 168, d = { id: newId(), t: 'note', x: round(x - s / 2), y: round(y - s / 2), w: s, h: s, col: this.style.note.col, text: '' }; this.act = null; this.add([d]); this.setTool('select'); this.select([d.id]); this.on.edit(this.get(d.id)); }
  end_text(x, y) {
    this.act = null; const had = this.pick(x, y); if (had && (had.t === 'text' || (had.t === 'shape' && !had.text))) { this.setTool('select'); this.select([had.id]); return this.on.edit(had); }
    const fs = round(this.style.text.fs / Math.min(1.5, Math.max(.4, this.cam.z)));
    this.setTool('select'); this.on.edit({ id: newId(), t: 'text', x: round(x), y: round(y - fs * .6), w: 12, h: fs * 1.25, fs, col: this.style.text.col, text: '', fresh: true });
  }

  // ---------- select, move, resize ----------
  start_select(x, y) {
    const a = this.act, h = this.handleAt(x, y);
    if (h?.k === 'dot') { const e = this.selected()[0], s = this.style.line; a.kind = 'line'; a.quick = true; a.draft = { id: newId(), t: 'line', a: { id: e.id, x: h.x, y: h.y }, b: { x, y }, col: s.col, sw: s.sw, route: s.route, h1: true }; return; }
    if (h && (h.k === 'a' || h.k === 'b')) { a.kind = 'line'; a.end = h.k; a.draft = structuredClone(this.selected()[0]); this.patch.set(a.draft.id, { sw: .001, h1: false, h0: false, text: '' }); this.refresh(); return; }
    if (h) { a.kind = 'size'; a.h = h.k; a.box = this.box(); a.els = this.selected().map(e => structuredClone(e)); return; }
    const e = this.pick(x, y, a.touch || a.pen ? 12 : 7);
    if (!e) {
      const b = this.sel.size && this.box();
      if (b && this.sel.size > 1 && inside(b, x, y)) { a.kind = 'shift'; return; }
      if (!a.shift) this.select([]);
      if (a.touch) { a.kind = 'hand'; a.lx = a.sx; a.ly = a.sy; return; }
      a.kind = a.pen ? 'lasso' : 'marquee'; a.pts = [[x, y]]; a.old = [...this.sel]; return;
    }
    const ids = this.family(e);
    if (a.shift) { const on = this.sel.has(e.id); ids.forEach(i => on ? this.sel.delete(i) : this.sel.add(i)); this.select(this.sel); }
    else if (!this.sel.has(e.id)) this.select(ids); else a.again = e.id;
    a.kind = 'shift';
  }
  drag_shift(x, y) {
    const a = this.act; if (!a.far || !this.sel.size) return;
    if (!a.els) {
      const ids = new Set(this.sel);
      for (const f of this.selected()) if (f.t === 'frame') for (const q of this.board.list()) { const b = bounds(q, this.get); if (q.id !== f.id && inside(f, b.x + b.w / 2, b.y + b.h / 2)) ids.add(q.id); }
      a.els = [...ids].map(i => this.board.alive(i)).filter(q => q && !q.lock); a.box = join(a.els.map(q => bounds(q, this.get)));
      const seen = { x: this.cam.x, y: this.cam.y, w: this.W / this.cam.z, h: this.H / this.cam.z };
      a.near = this.board.list().filter(q => hasBox(q) && !ids.has(q.id) && touches(q, seen)).slice(-150);
      if (!a.box) return;
    }
    let dx = x - a.x0, dy = y - a.y0; this.guides = [];
    const tol = 6 / this.cam.z, b = a.box;
    for (const [ax, size, d] of [['x', 'w', dx], ['y', 'h', dy]]) {      // line up with the others
      let best = null;
      for (const q of a.near) for (const m of [0, .5, 1]) for (const n of [0, .5, 1]) { const off = q[ax] + q[size] * n - (b[ax] + d + b[size] * m); if (Math.abs(off) < (best ? Math.abs(best.off) : tol)) best = { off, at: q[ax] + q[size] * n, q }; }
      if (best) { if (ax === 'x') { dx += best.off; const y0 = Math.min(best.q.y, b.y + dy), y1 = Math.max(best.q.y + best.q.h, b.y + dy + b.h); this.guides.push([best.at, y0, best.at, y1]); } else { dy += best.off; const x0 = Math.min(best.q.x, b.x + dx), x1 = Math.max(best.q.x + best.q.w, b.x + dx + b.w); this.guides.push([x0, best.at, x1, best.at]); } }
    }
    this.shiftBy(a.els, dx, dy); a.moved = true;
  }
  shiftBy(els, dx, dy) {
    this.patch.clear();
    for (const e of els) this.patch.set(e.id, e.t === 'line' ? { a: { ...e.a, x: round(e.a.x + dx), y: round(e.a.y + dy) }, b: { ...e.b, x: round(e.b.x + dx), y: round(e.b.y + dy) } } : { x: round(e.x + dx, 100), y: round(e.y + dy, 100) });
    this.tell({ a: 'move', c: Object.fromEntries(this.patch) }, 40); this.refresh();
  }
  keepPatch() { const ch = [...this.patch].map(([i, c]) => ({ i, c })); this.patch.clear(); this.commit(ch); }
  end_shift() { const a = this.act; if (a.moved) this.keepPatch(); else if (a.again && !a.shift) { const e = this.board.alive(a.again); if (e) this.select(this.family(e)); } }
  drag_size(x, y, ev) {
    const a = this.act, b = a.box, W = a.h.includes('w') && a.h !== 'wrap', N = a.h.includes('n');
    this.patch.clear(); a.moved = true;
    if (a.h === 'wrap') { const e = a.els[0], w = Math.max(e.fs * 2, x - e.x); this.patch.set(e.id, { wrap: true, ...sizeText(e.text, e.fs, round(w)) }); return this.refresh(); }
    const ox = W ? b.x + b.w : b.x, oy = N ? b.y + b.h : b.y, min = 12 / this.cam.z;
    let kx = Math.max(min, W ? ox - x : x - ox) / Math.max(1, b.w), ky = Math.max(min, N ? oy - y : y - oy) / Math.max(1, b.h);
    const free = a.els.length === 1 && ['shape', 'note', 'frame'].includes(a.els[0].t) !== ev.shiftKey;
    if (!free) kx = ky = Math.max(kx, ky);
    const X = v => round(ox + (v - ox) * kx, 100), Y = v => round(oy + (v - oy) * ky, 100);
    for (const e of a.els) {
      if (e.t === 'line') this.patch.set(e.id, { a: { ...e.a, x: X(e.a.x), y: Y(e.a.y) }, b: { ...e.b, x: X(e.b.x), y: Y(e.b.y) } });
      else if (e.t === 'stroke') this.patch.set(e.id, { x: X(e.x), y: Y(e.y), kx: round((e.kx || 1) * kx, 1000), ky: round((e.ky || 1) * ky, 1000), w: round(e.w * Math.sqrt(kx * ky), 100) });
      else this.patch.set(e.id, { x: X(e.x), y: Y(e.y), w: round(e.w * kx, 100), h: round(e.h * ky, 100), ...(e.t === 'text' ? { fs: round(e.fs * kx, 100) } : {}) });
    }
    this.tell({ a: 'move', c: Object.fromEntries(this.patch) }, 40); this.refresh();
  }
  end_size() { if (this.act.moved) this.keepPatch(); }
  drag_marquee(x, y) {
    const a = this.act, b = a.box = { x: Math.min(x, a.x0), y: Math.min(y, a.y0), w: Math.abs(x - a.x0), h: Math.abs(y - a.y0) };
    this.catchAll(q => { const c = bounds(q, this.get); return q.t === 'frame' ? inside(b, c.x, c.y) && inside(b, c.x + c.w, c.y + c.h) : touches(b, c) && (q.t !== 'stroke' || strokePts(q).some(p => inside(b, ...p))); });
  }
  drag_lasso(x, y) { this.act.pts.push([x, y]); }
  end_lasso() { const p = this.act.pts; if (p.length > 5) this.catchAll(q => { if (q.t === 'stroke') { const s = strokePts(q); return s.filter(v => inPoly(p, ...v)).length > s.length * .5; } const b = bounds(q, this.get); return inPoly(p, b.x + b.w / 2, b.y + b.h / 2) && q.t !== 'frame'; }); }
  catchAll(f) { const ids = new Set(this.act.old); for (const q of this.board.list()) if (!q.lock && f(this.view(q))) this.family(q).forEach(i => ids.add(i)); this.select(ids); }
  dbl(e) {
    if (this.tool !== 'select' || this.readOnly) return;
    const [x, y] = this.at(e), q = this.pick(x, y);
    if (!q) { this.act = null; return this.end_text(x, y); }
    this.select([q.id]); if (q.t !== 'stroke' && q.t !== 'img') this.on.edit(q);
  }

  // ---------- commands ----------
  set(c, only) { this.commit(this.selected().filter(e => !only || only(e)).map(e => ({ i: e.id, c }))); }
  remove() { this.commit(this.selected().map(e => ({ i: e.id, c: { del: true } }))); }
  copyOf(els, dx, dy) {
    const ids = new Map(els.map(e => [e.id, newId()])), gs = new Map(), z = this.board.top;
    return [...els].sort((a, b) => a.z - b.z).map((e, n) => {
      const c = structuredClone(e); c.id = ids.get(e.id); c.z = z + n + 1; delete c.d;
      if (c.g) { if (!gs.has(c.g)) gs.set(c.g, newId(6)); c.g = gs.get(c.g); }
      if (c.t === 'line') for (const k of ['a', 'b']) { c[k] = { ...c[k], x: c[k].x + dx, y: c[k].y + dy }; if (c[k].id) { if (ids.has(c[k].id)) c[k].id = ids.get(c[k].id); else delete c[k].id; } }
      else { c.x += dx; c.y += dy; }
      return c;
    });
  }
  put(els) { if (!els.length) return; this.add(els); if (this.tool !== 'select') this.setTool('select'); this.select(els.map(e => e.id)); }
  duplicate() { this.put(this.copyOf(this.selected(), 24, 24)); }
  middle() { return [this.cam.x + this.W / 2 / this.cam.z, this.cam.y + this.H / 2 / this.cam.z]; }
  pasteEls(els) { const b = join(els.map(e => bounds(e, i => els.find(q => q.id === i)))), [mx, my] = this.mouse || this.middle(); this.put(this.copyOf(els, round(mx - b.x - b.w / 2), round(my - b.y - b.h / 2))); }
  order(front) { const els = this.selected().sort((a, b) => a.z - b.z), L = this.board.list(), lo = Math.min(...L.map(e => e.z || 0)); this.commit(els.map((e, n) => ({ i: e.id, c: { z: front ? this.board.top + n + 1 : lo - els.length + n } }))); }
  group() { const els = this.selected(), all = els[0]?.g && els.every(e => e.g === els[0].g); this.set({ g: all ? null : newId(6) }); return !all; }
  align(how) {
    const els = this.selected().filter(e => e.t !== 'line'), b = join(els.map(e => bounds(e, this.get))); if (els.length < 2) return;
    this.commit(els.map(e => { const q = bounds(e, this.get), dx = { left: b.x - q.x, centre: b.x + b.w / 2 - q.x - q.w / 2, right: b.x + b.w - q.x - q.w }[how] || 0, dy = { top: b.y - q.y, middle: b.y + b.h / 2 - q.y - q.h / 2, bottom: b.y + b.h - q.y - q.h }[how] || 0; return { i: e.id, c: { x: round(e.x + dx, 100), y: round(e.y + dy, 100) } }; }));
  }
  tidyUp() { const els = this.selected().filter(e => e.t !== 'line'); if (els.length < 2) return; const bs = els.map(e => bounds(e, this.get)), to = tidy(bs); this.commit(els.map((e, i) => ({ i: e.id, c: { x: round(e.x + to[i].x - bs[i].x, 100), y: round(e.y + to[i].y - bs[i].y, 100) } }))); }
  nudge(dx, dy) { const els = this.selected().filter(e => !e.lock); this.shiftBy(els, dx, dy); this.keepPatch(); }
  frames() { return this.board.list().filter(e => e.t === 'frame').sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.h, b.h) / 2 ? a.y - b.y : a.x - b.x)); }
}
export { camFor, colour, loadCode };
