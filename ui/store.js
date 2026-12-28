// Where boards are kept, and the line to the other device. The laptop keeps files (through hub.js), the phone its own database. The app above doesn't need to know which.
import { newId, okOp, noteOp, noFacts } from './model.js';

const ask = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function openDb() {
  const r = indexedDB.open('whiteboard', 1);
  r.onupgradeneeded = () => { for (const n of ['ops', 'boards', 'kv']) r.result.createObjectStore(n); };
  return ask(r);
}
const kvOf = db => ({ get: k => ask(db.transaction('kv').objectStore('kv').get(k)), set: (k, v) => ask(db.transaction('kv', 'readwrite').objectStore('kv').put(v, k)) });
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); return true; }

/** on: { ops(list), live(message), status({ linked, names }), list(), paired(name) } */
export async function openStore(on) {
  const db = await openDb();
  navigator.storage?.persist?.().catch(() => { });
  return window.desk ? laptop(db, on) : phone(db, on);
}

async function laptop(db, on) {
  const d = window.desk, site = await d.call('site');
  d.on((name, data) => on[name]?.(data));
  return {
    where: 'laptop', site, kv: kvOf(db),
    list: () => d.call('list'), load: id => d.call('load', id), add: ops => d.call('add', ops), live: m => d.live({ ...m, s: site }),
    call: d.call, save: async (name, blob) => d.call('save', name, new Uint8Array(await blob.arrayBuffer())),
  };
}

async function phone(db, on) {
  const kv = kvOf(db), app = window.Phone, boards = new Map();
  let site = await kv.get('site'); if (!site) await kv.set('site', site = 'p' + newId(7));
  await new Promise(ok => { const c = db.transaction('boards').objectStore('boards').openCursor(); c.onsuccess = () => { const q = c.result; if (!q) return ok(); boards.set(q.key, q.value); q.continue(); }; c.onerror = ok; });
  let linked = false, name = '', helloed = false;
  const status = () => on.status?.({ linked, names: linked && name ? [name] : [] });
  const tell = m => linked && app.send(JSON.stringify(m));
  const load = id => ask(db.transaction('ops').objectStore('ops').getAll(IDBKeyRange.bound([id], [id, []])));
  const hello = () => tell({ k: 'hi', name: app.model?.() || 'Phone', vecs: Object.fromEntries([...boards].map(([i, b]) => [i, b.vec])) });
  /** Keeps new ops. Returns those, or null when something before them is missing. */
  function keep(ops) {
    const fresh = []; let hole = false;
    for (const o of ops) {
      if (!okOp(o)) continue;
      if (!boards.has(o.b)) boards.set(o.b, noFacts());
      const b = boards.get(o.b); if (o.q <= (b.vec[o.s] || 0)) continue;
      if (noteOp(b, o)) fresh.push(o); else hole = true;
    }
    if (fresh.length) {
      const t = db.transaction(['ops', 'boards'], 'readwrite'), s = t.objectStore('ops');
      for (const o of fresh) s.put(o, [o.b, o.s, o.q]);
      for (const id of new Set(fresh.map(o => o.b))) t.objectStore('boards').put(boards.get(id), id);
      t.onerror = t.onabort = () => on.trouble?.('This phone could not save the last change. Its storage may be full.');
    }
    return { fresh, hole };
  }
  async function giveMissing(vecs) {
    for (const [id, b] of boards) {
      if (!Object.keys(b.vec).some(s => b.vec[s] > (vecs[id]?.[s] || 0))) continue;
      const L = (await load(id)).filter(o => o.q > (vecs[id]?.[o.s] || 0));
      for (let i = 0; i < L.length;) { let n = 0; const part = []; while (i < L.length && part.length < 300 && n < 5e5) { n += JSON.stringify(L[i]).length; part.push(L[i++]); } tell({ k: 'ops', ops: part }); }
    }
  }
  window.fromPhone = (what, data) => {
    if (what === 'open') { linked = true; helloed = false; hello(); }
    else if (what === 'closed') { linked = false; helloed = false; status(); }
    else if (what === 'pair') on.pair?.(data);
    else if (what === 'back') on.back?.();
    else if (what === 'message') {
      const m = JSON.parse(data);
      if (m.k === 'hi') { name = m.name; helloed = true; status(); giveMissing(m.vecs || {}); }
      else if (m.k === 'again') giveMissing(m.vecs || {});
      else if (m.k === 'ops') { const { fresh, hole } = keep(m.ops); if (hole) hello(); if (fresh.length) on.ops(fresh); }
      else if (m.k === 'live') on.live(m);
      else if (m.k === 'done') on.done?.();
    }
  };
  const store = {
    where: app ? 'phone' : 'browser', site, kv, load,
    list: async () => [...boards].map(([id, b]) => ({ ...b.meta, id, edited: b.edited })),
    add: async ops => { keep(ops); if (helloed) tell({ k: 'ops', ops }); },
    live: m => helloed && tell({ ...m, k: 'live', s: site }),
    connect: async link => { await kv.set('link', link); app?.connect(JSON.stringify(link)); },
    forget: async () => { await kv.set('link', null); app?.disconnect(); linked = false; status(); },
    linkInfo: () => kv.get('link'),
    save: async (n, blob) => {
      if (!app) return download(n, blob);
      const id = newId(), size = 600000;                // in pieces, a video is too big for one call
      for (let i = 0; i < blob.size; i += size) { const s = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(blob.slice(i, i + size)); }); if (!app.savePart(id, s)) return false; }
      return app.saveDone(id, n, blob.type.split(';')[0]);
    },
  };
  const link = await kv.get('link'); if (link && app) app.connect(JSON.stringify(link));
  return store;
}
