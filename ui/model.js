// A board is a list of small changes ("ops"). Both devices keep the whole list, so they can work apart and still end up with the same board.
//
//   op = { b: board, s: who made it, q: that device's own count 1,2,3..., v: logical clock, t: time in ms, i: element, c: { field: new value } }
//
// Merging: for every single field, the op with the highest (v, s) wins. The order in which ops arrive doesn't matter, so nothing has to be locked.
// The same list, played back by time, is the timelapse.

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newId(n = 10) {
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(n))) s += ABC[b % 36];
  return s;
}
export const META = 'board';                       // the element that holds the board's own name and background
export const okId = x => typeof x === 'string' && /^[a-z0-9]{1,24}$/.test(x);
export const okOp = o => !!o && okId(o.b) && okId(o.s) && okId(o.i) && Number.isSafeInteger(o.q) && o.q > 0 && Number.isSafeInteger(o.v) && Number.isFinite(o.t) && !!o.c && typeof o.c === 'object' && !Array.isArray(o.c);

export class Board {
  constructor(id) {
    this.id = id;
    this.els = new Map();
    this.clocks = new Map();
    this.ops = [];
    this.vec = {};                                 // device -> how many of its ops we have
    this.v = 0;
    this.top = 0;
  }
  /** Returns 'new', 'old' (we had it) or 'gap' (ops before it are missing). */
  apply(op) {
    const have = this.vec[op.s] || 0;
    if (op.q <= have) return 'old';
    if (op.q > have + 1) return 'gap';
    this.vec[op.s] = op.q;
    this.v = Math.max(this.v, op.v);
    this.ops.push(op);
    let el = this.els.get(op.i), ck = this.clocks.get(op.i);
    if (!el) this.els.set(op.i, el = { id: op.i });
    if (!ck) this.clocks.set(op.i, ck = {});
    for (const k in op.c) {
      if (k === 'id' || k === '__proto__') continue;
      const old = ck[k];
      if (old && (old[0] > op.v || (old[0] === op.v && old[1] > op.s))) continue;
      ck[k] = [op.v, op.s];
      if (op.c[k] === null) delete el[k]; else el[k] = op.c[k];
    }
    if (el.z > this.top) this.top = el.z;
    this.sorted = null;
    return 'new';
  }
  /** Makes an op here. */
  change(site, i, c, t = Date.now()) {
    const op = { b: this.id, s: site, q: (this.vec[site] || 0) + 1, v: this.v + 1, t, i, c };
    this.apply(op);
    return op;
  }
  get meta() { return this.els.get(META) || {}; }
  alive(id) { const e = this.els.get(id); return e && e.t && !e.del ? e : null; }
  /** Everything on the board, bottom first. */
  list() {
    if (!this.sorted) {
      this.sorted = [...this.els.values()].filter(e => e.t && !e.del);
      this.sorted.sort((a, b) => (a.t === 'frame' ? 0 : 1) - (b.t === 'frame' ? 0 : 1) || (a.z || 0) - (b.z || 0) || (a.id < b.id ? -1 : 1));
    }
    return this.sorted;
  }
}

/** The ops in the order they were made. A device's own ops stay in their own order, even if its clock jumped back. */
export function byTime(ops) {
  const last = {};
  return ops.map((op, n) => ({ op, n, at: last[op.s] = Math.max(last[op.s] || 0, op.t) }))
    .sort((a, b) => a.at - b.at || a.op.v - b.op.v || a.n - b.n);
}

/** One person's undo. It only takes back your own changes, and leaves a field alone when the other device changed it since. */
export class History {
  constructor() { this.back = []; this.forth = []; }
  /** changes: [{ i, c }], before they are applied. */
  static inverse(board, changes) {
    return changes.map(({ i, c }) => {
      const el = board.els.get(i), old = {};
      if (!el || !el.t) return { i, c: { del: true }, was: { del: null } };
      for (const k in c) old[k] = el[k] === undefined ? null : el[k];
      return { i, c: old, was: c };
    });
  }
  add(step) { this.back.push(step); if (this.back.length > 300) this.back.shift(); this.forth = []; }
  take(board, from, to) {
    while (from.length) {
      const step = from.pop();
      const now = [];
      for (const { i, c, was } of step) {
        const el = board.els.get(i), keep = {};
        for (const k in c) if (JSON.stringify(el?.[k] ?? null) === JSON.stringify(was[k] ?? null)) keep[k] = c[k];
        if (Object.keys(keep).length) now.push({ i, c: keep });
      }
      if (!now.length) continue;
      to.push(now.map(({ i, c }) => {
        const el = board.els.get(i) || {}, old = {};
        for (const k in c) old[k] = el[k] === undefined ? null : el[k];
        return { i, c: old, was: c };
      }));
      return now;
    }
    return null;
  }
  undo(board) { return this.take(board, this.back, this.forth); }
  redo(board) { return this.take(board, this.forth, this.back); }
}

/** The short facts about a board: how far each device's changes are known, its name, when it was last touched. Returns false when an op doesn't follow on. */
export const noFacts = () => ({ vec: {}, meta: {}, ck: {}, edited: 0 });
export function noteOp(b, o) {
  if (o.q !== (b.vec[o.s] || 0) + 1) return false;
  b.vec[o.s] = o.q; b.edited = Math.max(b.edited, o.t);
  if (o.i === META) for (const k in o.c) { if (k === 'id') continue; const c = b.ck[k]; if (!c || c[0] < o.v || (c[0] === o.v && c[1] <= o.s)) { b.ck[k] = [o.v, o.s]; b.meta[k] = o.c[k]; } }
  return true;
}
