import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync, spawn } from 'node:child_process';
import { Hub } from '../hub.js'; import { Board } from '../ui/model.js';
const wait = ms => new Promise(r => setTimeout(r, ms));
let java = true; try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); } catch { java = false; }

test('the phone app\'s own connection code works with the laptop', { skip: !java && 'needs a Java compiler', timeout: 40000 }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wbj-')); execFileSync('javac', ['-d', out, 'android/src/com/the5seas/whiteboard/Link.java', 'test/java/LinkCheck.java'], { stdio: 'ignore' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), hub = new Hub({ dir, ui: path.resolve('ui'), apk: '', port: 0, obs: 0, name: 'laptop ü' }); await hub.start();
  const L = new Board('b1'); hub.add(Array.from({ length: 900 }, (_, i) => L.change('l', 'n' + i, { t: 'note', x: i, text: 'नमस्ते ' + 'word '.repeat(30) })));
  const run = hosts => { const p = spawn('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', out, 'LinkCheck', hosts, String(hub.port), hub.settings.key]); p.lines = []; let s = ''; p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { s += d; const l = s.split('\n'); s = l.pop(); p.lines.push(...l); }); return p; };
  const p = run('127.0.0.1'); for (let i = 0; i < 80 && !p.lines.includes('OPEN'); i++) await wait(100);
  p.stdin.write(JSON.stringify({ k: 'hi', name: 'Phone é', vecs: {} }) + '\n'); await wait(900);
  const ops = p.lines.filter(l => l.startsWith('MSG ')).map(l => JSON.parse(l.slice(4))).filter(m => m.k === 'ops').flatMap(m => m.ops); assert.equal(ops.length, 900); assert.ok(ops[0].c.text.startsWith('नमस्ते'));
  const P = new Board('b1'); ops.forEach(o => P.apply(o)); p.stdin.write(JSON.stringify({ k: 'ops', ops: Array.from({ length: 200 }, (_, i) => P.change('p', 'q' + i, { t: 'text', text: 'é'.repeat(20) })) }) + '\n'); await wait(500);
  assert.equal(hub.boards.get('b1').vec.p, 200); assert.deepEqual([...hub.phones].map(q => q.name), ['Phone é']);
  for (const q of [...hub.phones]) q.close(); await wait(2500); assert.equal(p.lines.filter(l => l === 'OPEN').length, 2, 'it comes back by itself'); p.kill(); hub.stop();
});
