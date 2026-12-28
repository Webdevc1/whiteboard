import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import http from 'node:http'; import dgram from 'node:dgram';
import { Hub, inside, sendOps } from '../hub.js';
import { Wire } from '../wire.js';
import { Board } from '../ui/model.js';

const wait = ms => new Promise(r => setTimeout(r, ms)), ui = path.resolve('ui');
const make = async dir => { const h = new Hub({ dir: dir || fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), ui, apk: '/none', port: 0, obs: 0, name: 'laptop' }); await h.start(); return h; };
function phone(hub, key = hub.key) {
  const w = new Wire(net.connect(hub.port, '127.0.0.1'), key, true); w.boards = new Map(); w.lives = [];
  const get = id => w.boards.get(id) || w.boards.set(id, new Board(id)).get(id); w.board = get;
  w.hi = () => w.send({ k: 'hi', name: 'Phone', vecs: Object.fromEntries([...w.boards].map(([i, b]) => [i, b.vec])) });
  w.on('ready', w.hi);
  w.on('message', m => { if (m.k === 'ops') m.ops.forEach(o => get(o.b).apply(o)); if (m.k === 'live') w.lives.push(m); if (m.k === 'hi' || m.k === 'again') for (const [id, b] of w.boards) sendOps(w, b.ops.filter(o => o.q > (m.vecs[id]?.[o.s] || 0))); if (m.k === 'done') w.done = true; });
  return w;
}
const state = b => JSON.stringify(b.list().map(e => Object.fromEntries(Object.entries(e).sort())));
const loaded = (hub, id) => { const b = new Board(id); hub.load(id).forEach(o => b.apply(o)); return b; };

test('laptop and phone draw apart, meet, and have the same boards', async () => {
  const hub = await make(), L = new Board('b1');
  hub.add([L.change('l', 'board', { name: 'Trees' }), L.change('l', 'a', { t: 'note', x: 1, text: 'from the laptop' })]);
  const p = phone(hub);
  const mine = p.board('b1'); mine.change('p', 'z', { t: 'note', x: 5, text: 'from the phone' }); p.board('b2').change('p', 'k', { t: 'text', text: 'only on the phone' });
  for (let i = 0; i < 1500; i++) mine.change('p', 's' + i, { t: 'stroke', x: i, y: 1, w: 2, p: [0, 0, .5, 1, 1, .5] });
  await wait(400);
  assert.equal(state(loaded(hub, 'b1')), state(mine)); assert.equal(mine.alive('a').text, 'from the laptop'); assert.equal(loaded(hub, 'b2').list().length, 1);
  const got = []; hub.on('ops', o => got.push(...o));
  p.send({ k: 'ops', ops: [mine.change('p', 'z', { x: 7 })] }); hub.loadL = loaded(hub, 'b1'); hub.add([hub.loadL.change('l', 'a', { x: 9 })]); await wait(100);
  assert.equal(got.length, 1); assert.equal(mine.alive('a').x, 9);
  // restart: everything is still there, with and without the index
  p.close(); hub.stop(); const again = await make(hub.dir); assert.equal(state(loaded(again, 'b1')), state(mine)); assert.equal(again.list().find(b => b.id === 'b1').name, 'Trees'); again.stop();
  fs.rmSync(path.join(hub.dir, 'index.json')); fs.appendFileSync(again.file('b1'), '{"b":"b1","s":"l","q":99'); const third = await make(hub.dir);
  assert.deepEqual(third.boards.get('b1').vec, mine.vec);
  const M = loaded(third, 'b1'); third.add([M.change('l', 'a', { x: 10 })]); assert.equal(loaded(third, 'b1').alive('a').x, 10, 'a line that was cut off does not eat the next one'); third.stop();
});
test('a hole in the phone\'s changes is noticed and filled', async () => {
  const hub = await make(), p = phone(hub); await wait(80); const b = p.board('c1');
  b.change('p', 'x', { t: 'note', x: 1 }); const two = b.change('p', 'x', { x: 2 });       // the first one got lost
  p.send({ k: 'ops', ops: [two] }); await wait(150);
  assert.equal(loaded(hub, 'c1').alive('x').x, 2); p.close(); hub.stop();
});
test('without the key you get nothing', async () => {
  const hub = await make(); hub.add([new Board('b1').change('l', 'a', { t: 'note' })]);
  const p = phone(hub, Buffer.alloc(32, 7)); let closed = false; p.on('close', () => closed = true); await wait(200);
  assert.ok(closed); assert.equal(p.boards.size, 0); assert.equal(hub.phones.size, 0);
  const junk = net.connect(hub.port, '127.0.0.1'); junk.on('error', () => { }); junk.resume(); junk.write('WB1\n' + 'x'.repeat(16) + '\xff\xff\xff\xff' + 'y'.repeat(5000)); await wait(100); assert.ok(junk.destroyed || junk.readableEnded);
  const q = phone(hub); await wait(100); assert.equal(hub.phones.size, 1); hub.forgetPhones(); await wait(50); assert.equal(hub.phones.size, 0); assert.ok(q.gone); hub.stop();
});
test('bad board names can\'t become file names', async () => {
  const hub = await make(), p = phone(hub); await wait(80);
  p.send({ k: 'ops', ops: [{ b: '../../evil', s: 'p', q: 1, v: 1, t: 1, i: 'x', c: {} }, { b: 'ok1', s: '__proto__', q: 1, v: 1, t: 1, i: 'x', c: {} }] }); await wait(80);
  assert.equal(hub.boards.size, 0); assert.equal(inside('/a/ui', '/../secret'), '/a/ui/secret'); assert.equal(inside('/a/ui', '/%2e%2e/%2e%2e/x'), '/a/ui/x'); assert.equal(inside('/a/ui', '/..%5c..%5cx'), '/a/ui/x'); p.close(); hub.stop();
});
const get = (port, p, headers = {}) => new Promise(ok => http.get({ host: '127.0.0.1', port, path: p, headers }, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => ok({ code: r.statusCode, s })); }).on('error', () => ok({ code: 0 })));
test('the phone page is only there while pairing, the OBS page only for this computer', async () => {
  const hub = await make(); assert.equal((await get(hub.port, '/info')).code, 0);
  hub.pairing = true; const i = await get(hub.port, '/info'); assert.equal(i.code, 200); assert.ok(!i.s.includes(hub.settings.key)); assert.equal((await get(hub.port, '/settings.json')).code, 404);
  assert.equal((await get(hub.obs, '/model.js')).code, 200); assert.equal((await get(hub.obs, '/model.js', { Host: 'evil.example' })).code, 403); hub.stop();
});
test('the phone finds the laptop on the Wi-Fi by its badge', async () => {
  const hub = await make(); const s = dgram.createSocket('udp4'); let a = null; s.on('message', m => a = m.toString()); s.send('WB?' + hub.badge, 8791, '127.0.0.1'); s.send('WB?wrong', 8791, '127.0.0.1'); await wait(100);
  assert.equal(a, `WB!${hub.badge} ${hub.port}`); s.close(); hub.stop();
});
