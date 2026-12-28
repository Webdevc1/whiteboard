import test from 'node:test';
import assert from 'node:assert/strict';
import { Board, History, byTime, newId } from '../ui/model.js';
import { recognise, cut, route, tidy, hit, outline } from '../ui/geom.js';

const plain = b => JSON.stringify(b.list().map(e => Object.fromEntries(Object.entries(e).sort())));

test('two devices that worked apart end up with the same board, whatever order the changes arrive in', () => {
  for (let round = 0; round < 60; round++) {
    const L = new Board('b'), P = new Board('b'), ids = ['e1', 'e2', 'e3', 'e4'];
    const act = (b, s) => { const i = ids[Math.random() * 4 | 0]; b.change(s, i, Math.random() < .2 ? { del: Math.random() < .5 } : { t: 'note', z: Math.random() * 9 | 0, [['x', 'y', 'text'][Math.random() * 3 | 0]]: Math.random() }); };
    let sentL = 0, sentP = 0;
    for (let n = 0; n < 60; n++) {
      Math.random() < .5 ? act(L, 'l') : act(P, 'p');
      if (Math.random() < .1) { const a = L.ops.slice(sentL), c = P.ops.slice(sentP); a.forEach(o => P.apply(o)); c.forEach(o => L.apply(o)); sentL = L.ops.length; sentP = P.ops.length; }
    }
    L.ops.forEach(o => P.apply(o)); P.ops.forEach(o => L.apply(o));
    assert.equal(plain(L), plain(P));
    const R = new Board('b'); byTime(L.ops).forEach(({ op }) => assert.equal(R.apply(op), 'new'));
    assert.equal(plain(R), plain(L), 'the timelapse ends with the real board');
  }
});
test('repeats are ignored and holes are noticed', () => {
  const a = new Board('b'), b = new Board('b');
  const x = a.change('l', 'e1', { t: 'note' }), y = a.change('l', 'e1', { x: 2 }), z = a.change('l', 'e1', { x: 3 });
  assert.equal(b.apply(x), 'new'); assert.equal(b.apply(x), 'old'); assert.equal(b.apply(z), 'gap'); assert.equal(b.apply(y), 'new'); assert.equal(b.apply(z), 'new');
  assert.equal(b.els.get('e1').x, 3);
});
test('undo and redo, and undo leaves alone what the other device changed', () => {
  const b = new Board('b'), h = new History();
  const go = ch => { h.add(History.inverse(b, ch)); ch.forEach(({ i, c }) => b.change('l', i, c)); };
  const back = ch => ch && ch.forEach(({ i, c }) => b.change('l', i, c));
  go([{ i: 'n', c: { t: 'note', x: 1, text: 'a' } }]); go([{ i: 'n', c: { x: 5 } }]);
  back(h.undo(b)); assert.equal(b.els.get('n').x, 1);
  back(h.redo(b)); assert.equal(b.els.get('n').x, 5);
  back(h.undo(b)); back(h.undo(b)); assert.equal(b.alive('n'), null);
  back(h.redo(b)); assert.equal(b.alive('n').text, 'a');
  back(h.redo(b)); assert.equal(b.els.get('n').x, 5);
  b.change('p', 'n', { x: 99 });
  back(h.undo(b)); assert.equal(b.els.get('n').x, 99, 'the phone moved it since, so it stays');
});

// ---------- rough drawings ----------
const wob = (p, a) => [p[0] + (Math.random() - .5) * a, p[1] + (Math.random() - .5) * a];
function trace(poly, { jitter = 5, overshoot = .03, closed = true, start = 0 } = {}) {
  const ring = closed ? [...poly.slice(start), ...poly.slice(0, start), poly[start]] : poly, o = [];
  for (let i = 1; i < ring.length; i++) for (let k = 0; k < 14; k++) { const t = k / 14; o.push(wob([ring[i - 1][0] + (ring[i][0] - ring[i - 1][0]) * t, ring[i - 1][1] + (ring[i][1] - ring[i - 1][1]) * t], jitter)); }
  o.push(wob(ring[ring.length - 1], jitter)); return o;
}
test('rough shapes turn into the right clean ones', () => {
  const score = {};
  for (const kind of ['rect', 'ellipse', 'diamond', 'tri']) {
    let ok = 0; const N = 200;
    for (let n = 0; n < N; n++) {
      const w = 90 + Math.random() * 260, h = 80 + Math.random() * 200, poly = outline(kind, 50, 50, w, h).map(p => kind === 'ellipse' ? p : wob(p, 14));
      if (recognise(trace(poly, { start: Math.random() * poly.length | 0 }))?.kind === kind) ok++;
    }
    score[kind] = ok / N; assert.ok(ok / N > .9, `${kind} ${ok / N}`);
  }
  let line = 0, arrow = 0;
  for (let n = 0; n < 200; n++) {
    const a = Math.random() * 6.28, l = 120 + Math.random() * 300, tip = [300 + Math.cos(a) * l, 300 + Math.sin(a) * l], wing = s => [tip[0] - Math.cos(a + s) * 28, tip[1] - Math.sin(a + s) * 28];
    const r = recognise(trace([[300, 300], tip], { closed: false, jitter: 4 })); if (r?.t === 'line' && !r.arrow) line++;
    const s = recognise(trace([[300, 300], tip, wing(.5), tip, wing(-.5)], { closed: false, jitter: 2 })); if (s?.arrow && Math.hypot(s.b[0] - tip[0], s.b[1] - tip[1]) < 25) arrow++;
  }
  console.log(score, { line: line / 200, arrow: arrow / 200 });
  assert.ok(line > 190); assert.ok(arrow > 170);
});
test('handwriting is not turned into shapes', () => {
  const zig = Array.from({ length: 60 }, (_, i) => [i * 4, 50 + Math.sin(i / 2) * 30]);
  assert.equal(recognise(zig, true), null);
  const spiral = Array.from({ length: 90 }, (_, i) => [100 + Math.cos(i / 6) * i, 100 + Math.sin(i / 6) * i]);
  assert.equal(recognise(spiral, true), null);
});
test('the eraser cuts a stroke in two, also when the pen was fast', () => {
  const s = { t: 'stroke', x: 0, y: 0, w: 4, p: [0, 0, .5, 200, 0, .5] };
  const r = cut(s, 100, 0, 10);
  assert.equal(r.length, 2); assert.ok(r[0].at(-3) <= 90 && r[1][0] >= 110);
  assert.equal(cut(s, 100, 80, 10), null);
});
test('connectors end at the edge of the shape and follow it', () => {
  const els = { a: { id: 'a', t: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60 }, b: { id: 'b', t: 'shape', kind: 'ellipse', x: 300, y: 0, w: 100, h: 60 } }, get = i => els[i];
  const e = { t: 'line', a: { id: 'a', x: 0, y: 0 }, b: { id: 'b', x: 0, y: 0 } };
  let r = route(e, get); assert.ok(Math.abs(r[0][0] - 105) < 1 && Math.abs(r[1][0] - 295) < 1);
  els.b.y = 400; r = route({ ...e, route: 'elbow' }, get); assert.ok(Math.abs(r.at(-1)[1] - 395) < 1.5);
  assert.equal(hit(e, 200, 230, 4, get), 2);
});
test('tidy makes a grid without losing one', () => {
  const g = tidy(Array.from({ length: 7 }, (_, i) => ({ x: Math.random() * 500, y: Math.random() * 400, w: 160, h: 160 })));
  assert.equal(new Set(g.map(p => `${p.x},${p.y}`)).size, 7);
});
