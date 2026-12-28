// The laptop's side: keeps every board in a file, talks to the phone, and gives OBS a page. Runs inside the app, but knows nothing about windows, so the tests can run it alone.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import dgram from 'node:dgram';
import os from 'node:os';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Wire, HELLO } from './wire.js';
import { newId, okId, okOp, noteOp, noFacts } from './ui/model.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' };
export const typeOf = f => TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream';
/** A file inside `root`, or null when the address tries to leave it. */
export function inside(root, url) {
  let p; try { p = decodeURIComponent(url.split(/[?#]/)[0]); } catch { return null; }
  const f = path.resolve(root, '.' + path.posix.normalize('/' + p.replace(/\\/g, '/')));
  return f.startsWith(path.resolve(root) + path.sep) ? f : null;
}

export class Hub extends EventEmitter {
  /** dir: where boards and settings live. ui: the app's pages. apk: the Android app. */
  constructor({ dir, ui, apk, port = 8791, obs = 8792, name = os.hostname() }) {
    super(); Object.assign(this, { dir, ui, apk, name, port, obs, boards: new Map(), phones: new Set(), pages: new Set(), pairing: false, last: null, cam: null });
    fs.mkdirSync(path.join(dir, 'boards'), { recursive: true });
    this.settingsFile = path.join(dir, 'settings.json');
    try { this.settings = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')); } catch { this.settings = {}; }
    this.settings.site ||= 'l' + newId(7); this.settings.key ||= crypto.randomBytes(32).toString('base64url');
    this.saveSettings(); this.readIndex();
  }
  get key() { return Buffer.from(this.settings.key, 'base64url'); }
  /** What the phone calls out on the Wi-Fi to find this laptop again after its address changed. Says nothing about the key. */
  get badge() { return crypto.createHash('sha256').update('whiteboard-find').update(this.key).digest('hex').slice(0, 16); }
  saveSettings() { this.write(this.settingsFile, JSON.stringify(this.settings, null, 1)); }
  write(f, s) { fs.writeFileSync(f + '.tmp', s); try { fs.renameSync(f + '.tmp', f); } catch { fs.writeFileSync(f, s); } }      // a virus scanner can hold the old file for a moment

  // ---------- boards: one file each, one change per line, only ever added to ----------
  file(id) { return path.join(this.dir, 'boards', id + '.jsonl'); }
  readIndex() {
    let idx = {}; const f = path.join(this.dir, 'index.json');
    try { idx = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { }
    for (const n of fs.readdirSync(path.join(this.dir, 'boards'))) {
      const id = n.replace(/\.jsonl$/, ''); if (!n.endsWith('.jsonl') || !okId(id)) continue;
      const size = fs.statSync(this.file(id)).size;
      if (idx[id]?.size === size) this.boards.set(id, idx[id]); else { const b = { ...noFacts(), size }; this.boards.set(id, b); this.load(id).forEach(o => noteOp(b, o)); }
    }
  }
  saveIndex() {
    clearTimeout(this.idxTimer);
    this.idxTimer = setTimeout(() => this.saveIndexNow(), 1500);
  }
  saveIndexNow() { clearTimeout(this.idxTimer); try { this.write(path.join(this.dir, 'index.json'), JSON.stringify(Object.fromEntries(this.boards))); } catch { } }
  load(id) {
    if (!okId(id)) return [];
    let s; try { s = fs.readFileSync(this.file(id), 'utf8'); } catch { return []; }
    const r = []; for (const l of s.split('\n')) if (l) try { const o = JSON.parse(l); if (okOp(o)) r.push(o); } catch { }      // a line cut off by a power failure is skipped
    return r;
  }
  list() { return [...this.boards].map(([id, b]) => ({ ...b.meta, id, edited: b.edited })); }
  /** Keeps what is new and passes it on to everyone else. Returns false if something before it is missing. */
  add(ops, from) {
    const by = new Map(); let whole = true;
    for (const o of ops) {
      if (!okOp(o)) continue;
      if (!this.boards.has(o.b)) this.boards.set(o.b, { ...noFacts(), size: 0 });
      if (o.q <= (this.boards.get(o.b).vec[o.s] || 0)) continue;
      if (!noteOp(this.boards.get(o.b), o)) { whole = false; continue; }
      if (!by.has(o.b)) by.set(o.b, []); by.get(o.b).push(o);
    }
    for (const [id, L] of by) {
      const b = this.boards.get(id); let s = L.map(o => JSON.stringify(o) + '\n').join('');
      if (!b.checked) { b.checked = true; try { const n = fs.statSync(this.file(id)).size; if (n) { const h = fs.openSync(this.file(id)), c = Buffer.alloc(1); fs.readSync(h, c, 0, 1, n - 1); fs.closeSync(h); if (c[0] !== 10) s = '\n' + s; } } catch { } }
      fs.appendFileSync(this.file(id), s); b.size = fs.statSync(this.file(id)).size;
      const m = { k: 'ops', ops: L };
      for (const p of this.phones) if (p !== from && p.told) p.send(m);
      this.toPages(m, id);
      if (from) this.emit('ops', L);
    }
    if (by.size) { this.saveIndex(); this.emit('list'); }
    return whole;
  }
  live(m, from) {
    if (!m || typeof m !== 'object') return;
    if (!from && m.a === 'cam') { this.cam = m.r; this.last = m.b; }
    m = { ...m, k: 'live' };
    for (const p of this.phones) if (p !== from) p.send(m);
    if (m.a === 'cam' && from) { } else this.toPages(m, m.b);
    if (from) this.emit('live', m);
  }

  // ---------- phones ----------
  start() {
    return new Promise((ok, no) => {
      this.web = http.createServer((q, r) => this.phonePage(q, r));
      const srv = this.srv = net.createServer(s => {
        s.on('error', () => { }); s.setTimeout(8000, () => s.destroy());
        s.once('data', d => {
          if (d.subarray(0, HELLO.length).equals(HELLO)) { s.setTimeout(0); this.phone(s, d); }
          else if (this.pairing) { s.pause(); s.unshift(d); s.setTimeout(0); this.web.emit('connection', s); s.resume(); }
          else s.destroy();
        });
      });
      const tries = [this.port, this.port ? this.port + 10 : 0, 0];
      const listen = () => { const p = tries.shift(); srv.once('error', e => tries.length ? listen() : no(e)); srv.listen(p, () => { srv.removeAllListeners('error'); srv.on('error', () => { }); this.port = srv.address().port; this.find(); this.obsPage().then(ok, ok); }); };
      listen();
    });
  }
  phone(s, first) {
    const w = new Wire(s, this.key);
    w.on('message', m => {
      if (m.k === 'hi') {
        if (!w.told) { w.name = String(m.name || 'Phone').slice(0, 40); this.phones.add(w); this.settings.paired = true; this.saveSettings(); this.status(); }
        const have = m.vecs && typeof m.vecs === 'object' ? m.vecs : {};
        w.told = true;
        w.send({ k: 'hi', name: this.name, site: this.settings.site, vecs: Object.fromEntries([...this.boards].map(([i, b]) => [i, b.vec])) });
        for (const [id, b] of this.boards) if (Object.keys(b.vec).some(s => b.vec[s] > (have[id]?.[s] || 0))) sendOps(w, this.load(id).filter(o => o.q > (have[id]?.[o.s] || 0)));
        w.send({ k: 'done' });
        if (this.cam) w.send({ k: 'live', a: 'cam', s: this.settings.site, b: this.last, r: this.cam });
      } else if (!w.told) w.close();
      else if (m.k === 'ops' && Array.isArray(m.ops)) { if (!this.add(m.ops, w)) w.send({ k: 'again', vecs: Object.fromEntries([...this.boards].map(([i, b]) => [i, b.vec])) }); }
      else if (m.k === 'live') this.live({ ...m, name: w.name }, w);
    });
    w.on('close', () => { if (this.phones.delete(w)) this.status(); });
    w.data(first);
  }
  status() { this.emit('status', { phones: [...this.phones].map(p => p.name) }); }
  /** The phone asks on the Wi-Fi "is my laptop here?" and gets an answer, so a new address after a restart doesn't matter. */
  find() {
    this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.udp.on('error', () => { }); this.udp.on('message', (d, from) => { if (d.toString() === 'WB?' + this.badge) this.udp.send(`WB!${this.badge} ${this.port}`, from.port, from.address, () => { }); });
    this.udp.bind(8791);
  }
  forgetPhones() { this.settings.key = crypto.randomBytes(32).toString('base64url'); this.settings.paired = false; this.saveSettings(); for (const p of [...this.phones]) p.close(); }
  /** This laptop's addresses, the one that leads to the internet first. */
  async addresses() {
    const main = await new Promise(ok => { const s = dgram.createSocket('udp4'), end = v => { try { s.close(); } catch { } ok(v); }; s.on('error', () => end(null)); setTimeout(() => end(null), 800).unref(); s.connect(53, '192.0.2.1', () => { let a = null; try { a = s.address().address; } catch { } end(a); }); });
    const all = Object.entries(os.networkInterfaces()).flatMap(([n, L]) => L.filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254') && !/virtualbox|vmware|vethernet|wsl|docker/i.test(n)).map(a => a.address));
    return [...new Set([...(all.includes(main) ? [main] : []), ...all])].slice(0, 5);
  }
  async invite() {
    const h = await this.addresses();
    return { hosts: h, port: this.port, url: h.length ? `http://${h[0]}:${this.port}/#${this.settings.key}` : null, link: JSON.stringify({ h, p: this.port, k: this.settings.key, n: this.name }) };
  }
  /** Only while the "connect a phone" panel is open. The key is in the part after #, which a browser never sends. */
  async phonePage(q, r) {
    const p = q.url.split(/[?#]/)[0]; r.setHeader('Cache-Control', 'no-store'); r.setHeader('Connection', 'close');
    if (!this.pairing || q.method !== 'GET') { r.statusCode = 404; return r.end(); }
    if (p === '/Whiteboard.apk' && fs.existsSync(this.apk)) { r.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': fs.statSync(this.apk).size, 'Content-Disposition': 'attachment; filename="Whiteboard.apk"' }); return fs.createReadStream(this.apk).pipe(r); }
    if (p === '/info') { r.setHeader('Content-Type', 'application/json'); return r.end(JSON.stringify({ h: await this.addresses(), p: this.port, n: this.name })); }
    if (p === '/font.woff2') { r.setHeader('Content-Type', 'font/woff2'); return fs.createReadStream(path.join(this.ui, 'lib', 'atkinson.woff2')).pipe(r); }
    if (p === '/') { r.setHeader('Content-Type', TYPES['.html']); return fs.createReadStream(path.join(this.ui, 'get-app.html')).pipe(r); }
    r.statusCode = 404; r.end();
  }

  // ---------- the page for OBS: this computer only ----------
  obsPage() {
    return new Promise((ok, no) => {
      this.obsSrv = http.createServer((q, r) => {
        const host = (q.headers.host || '').replace(/:\d+$/, ''), u = q.url.split('?')[0];
        if (!['127.0.0.1', 'localhost'].includes(host) || q.method !== 'GET') { r.statusCode = 403; return r.end(); }      // a website can't reach in by pointing its own name here
        r.setHeader('Cache-Control', 'no-store');
        if (u === '/live') {
          r.writeHead(200, { 'Content-Type': 'text/event-stream' }); const page = { r, b: null }; this.pages.add(page); r.on('close', () => this.pages.delete(page));
          this.show(page, this.last); if (this.cam) r.write(`data: ${JSON.stringify({ k: 'live', a: 'cam', b: this.last, r: this.cam })}\n\n`); return;
        }
        const f = inside(this.ui, u === '/' ? '/stream.html' : u);
        if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.statusCode = 404; return r.end(); }
        r.setHeader('Content-Type', typeOf(f)); fs.createReadStream(f).pipe(r);
      });
      this.obsSrv.once('error', () => this.obs ? (this.obs = 0, this.obsSrv.listen(0, '127.0.0.1')) : no());
      this.obsSrv.listen(this.obs, '127.0.0.1', () => { this.obs = this.obsSrv.address().port; ok(); });
    });
  }
  show(page, id) { if (!id || page.b === id) return; page.b = id; page.r.write(`data: ${JSON.stringify({ k: 'board', id, ops: this.load(id) })}\n\n`); }
  toPages(m, id) { for (const p of this.pages) { if (m.a === 'cam') this.show(p, id); if (p.b === id) p.r.write(`data: ${JSON.stringify(m)}\n\n`); } }

  stop() { this.saveIndexNow(); for (const p of [...this.phones]) p.close(); for (const p of this.pages) p.r.end(); this.srv?.close(); this.obsSrv?.close(); this.obsSrv?.closeAllConnections?.(); try { this.udp?.close(); } catch { } }
}
/** Big boards go in pieces, so the phone shows progress and no single message gets huge. */
export function sendOps(w, ops) {
  for (let i = 0; i < ops.length;) { let n = 0; const part = []; while (i < ops.length && part.length < 300 && n < 500000) { n += JSON.stringify(ops[i]).length; part.push(ops[i++]); } w.send({ k: 'ops', ops: part }); }
}
