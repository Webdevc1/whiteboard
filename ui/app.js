// Everything around the board: tools, options, boards, menus, writing, and the link between laptop and phone.
import { Board, META, newId } from './model.js';
import { Engine } from './engine.js';
import { openStore } from './store.js';
import { COLOURS, NOTES, PAPERS, LANGS, colour, themeOf, fontsReady, onLoaded, drawEl, camFor, fit, font, textBox, sizeText, sizeCode, setMath, loadMath, SANS } from './draw.js';
import { bounds, join, route, middle, round } from './geom.js';
import { icon, PENS } from './icons.js';
import { picture, blobOf, pdf } from './export.js';
import { openFilm } from './replay.js';
import { templates } from './templates.js';

const $ = q => document.querySelector(q), esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const small = () => innerWidth <= 700, writing = $('#writing'), dlg = $('#dlg');
let store, blank = false, follow = false, remote = { linked: false, names: [] }, theirs = null, thumbs = new Map(), film = null;

function say(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => e.classList.remove('on'), Math.max(1800, t.length * 55)); }

// ---------- the engine tells us what happens ----------
const eng = new Engine($('#base'), $('#top'), {
  ops(ops) {
    if (blank) { blank = false; ops = [...ops, eng.board.change(store.site, META, { name: $('#name').value || dated(), bg: eng.board.meta.bg, paper: eng.board.meta.paper, made: Date.now() })]; ops.sort((a, b) => a.q - b.q); $('#name').value = eng.board.meta.name; store.kv.set('last', eng.board.id); }
    store.add(ops).catch?.(() => say('The last change could not be saved.')); look();
  },
  live(m) { if (eng.board && !blank) store?.live({ ...m, b: eng.board.id }); },
  cam(mine) { $('#zNow').textContent = Math.round(eng.cam.z * 100) + '%'; placeWriting(); if (mine && follow) { follow = false; link(); say('No longer following.'); } if (mine !== undefined) tellCam(!mine); saveCam(); },
  select() { strip(); }, tool() { rack(); strip(); }, say, edit: e => edit(e), touch() { hidePop(); if (!writing.hidden) finish(); document.activeElement?.blur?.(); },
  penFound() { store.kv.set('pen', true); say('Pen found. Your fingers now move the board.'); strip(); },
});
eng.style.pen.w = 3;
onLoaded(() => eng.refresh());
let camT = 0, camLater = 0;
function tellCam(echo) {
  if (!store || !eng.board || blank && store.where !== 'laptop') return;
  clearTimeout(camLater); const go = () => { camT = performance.now(); store.live({ a: 'cam', b: eng.board.id, r: eng.rect().map(v => round(v, 100)), ...(echo ? { echo: true } : {}) }); };
  performance.now() - camT > 33 ? go() : camLater = setTimeout(go, 34);
}
let camSave = 0; function saveCam() { clearTimeout(camSave); if (blank || !eng.board) return; const id = eng.board.id; camSave = setTimeout(() => store?.kv.set('cam:' + id, eng.cam), 500); }
const dated = () => 'Board ' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

/** Things that depend on the board: dark or white, its name, the hint on an empty board. */
function look() {
  const b = eng.board; document.body.classList.toggle('dark', themeOf(b.meta).dark);
  if (document.activeElement !== $('#name')) $('#name').value = b.meta.name || '';
  const e = $('#empty'); e.hidden = b.list().length > 0; if (!e.hidden) e.textContent = 'Draw something. Hold still at the end of a stroke and it turns into a clean shape.';
  $('#present').disabled = !b.list().some(q => q.t === 'frame');
}

// ---------- boards ----------
async function openBoard(id, cam) {
  finish(); const ops = await store.load(id), b = new Board(id); ops.forEach(o => b.apply(o)); blank = false;
  eng.open(b, cam || await store.kv.get('cam:' + id)); store.kv.set('last', id); look(); strip(); tellCam(true);
}
async function newBoard(kind) {
  finish(); const b = new Board(newId()); blank = true; const last = await store.kv.get('paper') || {};
  b.els.set(META, { id: META, bg: last.bg || 'white', paper: last.paper || 'dots' }); eng.open(b); $('#name').value = ''; look(); eng.fitAll(false);
  const T = kind && templates[kind]; if (T) { $('#name').value = T.name; eng.add(T.make(newId)); eng.hist.back = []; eng.fitAll(false); }
  closeLib(); eng.setTool(T ? 'select' : 'pen');
}
const LIB = $('#lib');
async function openLib() {
  finish(); hidePop(); LIB.hidden = false;
  LIB.innerHTML = `<div class="bar"><h1>Your boards</h1><input type="search" placeholder="Search names and text" aria-label="Search">${eng.board ? `<button class="icon" title="Back to the board">${icon('close')}</button>` : ''}</div>
    <div class="fresh"><button class="main" data-k="">New board</button>${Object.entries(templates).map(([k, t]) => `<button data-k="${k}">${t.name}</button>`).join('')}</div><ul></ul><p class="none" hidden></p>`;
  LIB.querySelector('.fresh').onclick = e => { const b = e.target.closest('button'); if (b) newBoard(b.dataset.k); };
  LIB.querySelector('.bar .icon')?.addEventListener('click', closeLib); const s = LIB.querySelector('input'); s.oninput = () => { clearTimeout(s.t); s.t = setTimeout(() => fillLib(s.value), 180); };
  await fillLib('');
}
function closeLib() { LIB.hidden = true; LIB.innerHTML = ''; }
const ago = t => { const m = (Date.now() - t) / 6e4; return m < 1 ? 'Just now' : m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: m > 4e5 ? 'numeric' : undefined }); };
const wordsOf = b => b.list().map(e => [e.text, e.name, e.tex].filter(Boolean).join(' ')).join(' ').toLowerCase();
async function loaded(b) { const key = b.id + b.edited; let t = thumbs.get(key); if (!t) { const B = new Board(b.id); (await store.load(b.id)).forEach(o => B.apply(o)); t = { board: B, words: wordsOf(B) }; thumbs.set(key, t); if (thumbs.size > 40) thumbs.delete(thumbs.keys().next().value); } return t; }
let libRun = 0;
async function fillLib(find) {
  const run = ++libRun, ul = LIB.querySelector('ul'), none = LIB.querySelector('.none'); if (!ul) return; find = find.trim().toLowerCase();
  let all = (await store.list()).filter(b => b.name !== undefined).sort((a, b) => b.edited - a.edited); const gone = all.filter(b => b.trash); all = all.filter(b => !b.trash);
  if (find) { const hits = []; for (const b of all) if ((b.name || '').toLowerCase().includes(find) || (await loaded(b)).words.includes(find)) hits.push(b); all = hits; }
  if (run !== libRun || LIB.hidden) return;
  none.hidden = !!all.length; none.textContent = find ? 'No board has that in it.' : 'No boards yet. Start one above.';
  const row = (b, dead) => `<li data-id="${b.id}" class="${b.id === eng.board?.id ? 'here' : ''}"><button class="open"><canvas width="460" height="288"></canvas><b>${esc(b.name || 'No name')}</b><small>${dead ? 'Deleted. Press to bring it back.' : ago(b.edited)}</small></button>${dead ? '' : `<button class="icon" title="Delete this board">${icon('bin')}</button>`}</li>`;
  ul.innerHTML = all.map(b => row(b)).join('') + (LIB.showGone ? gone.map(b => row(b, true)).join('') : '');
  if (gone.length && !find) { const li = document.createElement('li'); li.innerHTML = `<button class="plain">${LIB.showGone ? 'Hide deleted boards' : `Show ${gone.length} deleted`}</button>`; li.firstChild.onclick = () => { LIB.showGone = !LIB.showGone; fillLib(''); }; ul.append(li); }
  ul.onclick = async e => {
    const li = e.target.closest('li[data-id]'); if (!li) return; const id = li.dataset.id, dead = gone.some(b => b.id === id);
    if (dead || e.target.closest('.icon')) { const { board } = await loaded([...all, ...gone].find(b => b.id === id)); await store.add([(id === eng.board?.id ? eng.board : board).change(store.site, META, { trash: dead ? null : true })]); thumbs.clear(); say(dead ? 'It\'s back.' : 'Deleted. You find it at the end of this list.'); return fillLib(find); }
    await openBoard(id); closeLib();
  };
  const seen = new IntersectionObserver(async L => { for (const x of L) if (x.isIntersecting) { seen.unobserve(x.target); const li = x.target, b = [...all, ...gone].find(q => q.id === li.dataset.id); thumb(li.querySelector('canvas'), (await loaded(b)).board); } }, { root: LIB, rootMargin: '200px' });
  ul.querySelectorAll('li[data-id]').forEach(li => seen.observe(li));
}
function thumb(cv, b) {
  const c = cv.getContext('2d'), th = themeOf(b.meta), get = i => b.alive(i), box = join(b.list().map(e => bounds(e, get))) || { x: 0, y: 0, w: 1, h: 1 }, k = camFor(box, cv.width, cv.height, 18, 1);
  const go = () => { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = th.bg; c.fillRect(0, 0, cv.width, cv.height); c.setTransform(k.z, 0, 0, k.z, -k.x * k.z, -k.y * k.z); for (const e of b.list()) drawEl(c, e, { th, get, zoom: k.z }); };
  go(); const off = onLoaded(() => cv.isConnected ? go() : off()); setTimeout(off, 8000);
}
$('#openLib').onclick = openLib;
$('#name').onchange = e => { const v = e.target.value.trim(); if (blank) return; eng.send([{ i: META, c: { name: v || dated() } }]); };
$('#name').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); };

// ---------- the pens and tools at the edge ----------
const TOOLS = [['select', 'Select and move', 'V'], ['hand', 'Move the board', 'H', 1], ['shape', 'Shapes', 'S'], ['line', 'Arrows and lines', 'A'], ['note', 'Sticky note', 'N'], ['text', 'Text', 'T', 1], ['laser', 'Laser pointer', 'K', 1]];
const PLUS = [['code', 'Code', 'C'], ['math', 'Formula', 'X'], ['image', 'Picture', 'I'], ['frame', 'Frame', 'F']];
function rack() {
  const r = $('#rack'), t = eng.tool, onPlus = [...PLUS, ...(small() ? TOOLS.filter(q => q[3]) : [])].find(q => q[0] === t);
  r.innerHTML = [['pen', 'Pen (P)'], ['hl', 'Highlighter (M)'], ['eraser', 'Eraser (E)']].map(([n, l]) => `<button class="pen" data-t="${n}" title="${l}" aria-label="${l}" aria-pressed="${t === n}" style="--c:${n === 'eraser' ? '' : penColour(n)}">${PENS[n]}</button>`).join('')
    + `<div class="tools">${TOOLS.map(([n, l, k, big]) => `<button data-t="${n}" class="${big ? 'big' : ''}" title="${l} (${k})" aria-label="${l}" aria-pressed="${t === n}">${icon(n)}</button>`).join('')}<button data-t="plus" title="More to add" aria-label="More to add" aria-pressed="${!!onPlus}">${icon(onPlus ? onPlus[0] : 'insert')}</button></div>`;
}
const penColour = n => n === 'hl' && eng.style.hl.col === 'yellow' ? '#ffd400' : n === 'pen' && eng.style.pen.col === 'ink' ? '#10303b' : colour(PAPERS.white, eng.style[n].col);
$('#rack').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; finish(); const t = b.dataset.t;
  if (t !== 'plus') { hidePop(); return choose(t); }
  if (!$('#pop').hidden) return hidePop();
  pop(b, [...(small() ? TOOLS.filter(q => q[3]) : []), ...PLUS].map(([n, l, k]) => item(n, l, k)).join(''), q => choose(q.dataset.n));
};
function choose(t) {
  if (t === 'image') return $('#pickImage').click(); if (t === 'code') return codeDialog(); if (t === 'math') return mathDialog(); eng.setTool(t);
}
$('#pickImage').onchange = async e => { for (const f of e.target.files) await addImage(f); e.target.value = ''; };

// ---------- the options strip ----------
const dots = (now, map) => COLOURS.map(c => `<button class="dot" data-set="col" data-v="${c}" title="${c}" aria-label="${c}" aria-pressed="${now === c}" style="--c:${map ? map[c] : colour(themeOf(eng.board?.meta), c)}"></button>`).join('');
const tog = (k, on, ic, title, label) => `<button class="${label ? '' : 'icon'}" data-tog="${k}" aria-pressed="${!!on}" title="${title}" aria-label="${title}">${label || icon(ic)}</button>`;
const act = (k, ic, title, label) => `<button class="${label ? '' : 'icon'}" data-act="${k}" title="${title}" aria-label="${title}">${label || icon(ic)}</button>`;
const sizes = (now, L) => L.map(([v, s]) => `<button class="size" data-set="w" data-v="${v}" aria-pressed="${now === v}" aria-label="Width ${v}" style="--s:${s}px"></button>`).join('');
function strip() {
  const s = $('#strip'); if (!eng.board) return; const t = eng.tool, y = eng.style[t], sel = eng.selected(); let h = '';
  if (t === 'pen') h = dots(y.col) + '<hr>' + sizes(y.w, [[1.8, 5], [3, 8], [5.5, 12], [10, 18]]) + '<hr>' + tog('tidy', y.tidy, 'tidy', 'Turn rough shapes into clean ones by itself') + (eng.penSeen || store?.where !== 'laptop' ? tog('fingers', eng.fingers === 'draw', 'hand', eng.fingers === 'draw' ? 'Fingers draw' : 'Fingers move the board') : '');
  else if (t === 'hl') h = dots(y.col, { ...NOTES, ...Object.fromEntries(COLOURS.map(c => [c, c === 'yellow' ? '#ffd400' : colour(themeOf(eng.board.meta), c)])) }) + '<hr>' + sizes(y.w, [[12, 8], [20, 13], [34, 20]]);
  else if (t === 'eraser') h = tog('whole', !y.cut, '', 'Rub out whole strokes', 'Whole strokes') + tog('cut', y.cut, '', 'Rub out only what you touch', 'Only what I touch') + '<hr>' + sizes(y.w, [[7, 7], [12, 12], [26, 20]]);
  else if (t === 'shape') h = act('kinds', y.kind, 'Which shape') + '<hr>' + dots(y.col) + '<hr>' + tog('fill', y.fill, y.fill ? 'solid' : 'hollow', 'Filled') + tog('dash', y.dash, 'dashed', 'Dashed');
  else if (t === 'line') h = ['straight', 'elbow', 'curve'].map(r => `<button class="icon" data-set="route" data-v="${r}" aria-pressed="${y.route === r}" title="${r}" aria-label="${r}">${icon(r)}</button>`).join('') + '<hr>' + act('heads', y.h0 ? 'both' : y.h1 ? 'one' : 'none', 'Arrow heads') + tog('dash', y.dash, 'dashed', 'Dashed') + '<hr>' + dots(y.col);
  else if (t === 'note') h = dots(y.col, NOTES); else if (t === 'text') h = dots(y.col);
  else if (t === 'select' && sel.length) {
    const one = sel.length === 1 ? sel[0] : null, is = k => sel.every(e => e.t === k), can = one && !['stroke', 'img'].includes(one.t);
    if (!sel.every(e => ['img', 'code', 'frame'].includes(e.t))) h += small() ? `<button class="dot" data-act="colours" title="Colour" aria-label="Colour" style="--c:${(is('note') ? NOTES : null)?.[sel[0].col] || colour(themeOf(eng.board.meta), sel[0].col)}"></button>` : dots(one?.col, is('note') ? NOTES : null) + '<hr>';
    if (is('shape')) h += act('kinds', sel[0].kind, 'Which shape') + tog('fill', sel[0].fill, sel[0].fill ? 'solid' : 'hollow', 'Filled') + tog('dash', sel[0].dash, 'dashed', 'Dashed');
    if (is('line')) h += ['straight', 'elbow', 'curve'].map(r => `<button class="icon" data-set="route" data-v="${r}" aria-pressed="${(sel[0].route || 'straight') === r}" title="${r}" aria-label="${r}">${icon(r)}</button>`).join('') + act('heads', sel[0].h0 ? 'both' : sel[0].h1 ? 'one' : 'none', 'Arrow heads') + tog('dash', sel[0].dash, 'dashed', 'Dashed');
    h += (can ? act('edit', 'edit', 'Edit (Enter)') : '') + act('copy', 'copy', 'Duplicate (Ctrl+D)') + act('bin', 'bin', 'Delete') + act('selMore', 'more', 'More');
  }
  if (s.last !== h) { s.last = h; s.innerHTML = h; }
}
/** An option was pressed: it changes what is selected, or else the tool in your hand. */
function option(k, v) {
  if (eng.tool === 'select') { if (k === 'dash') v ||= null; eng.set({ [k]: v }, e => k === 'col' ? !['img', 'code', 'frame'].includes(e.t) : k === 'route' ? e.t === 'line' : ['shape', 'line'].includes(e.t)); const kinds = new Set(eng.selected().map(e => e.t)); for (const t of kinds) if (k !== 'w' && eng.style[t] && k in eng.style[t]) eng.style[t][k] = v ?? ''; }
  else { eng.style[eng.tool][k] = v; store.kv.set('style', eng.style); }
  rack(); strip(); eng.ask();
}
$('#strip').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, sel = eng.tool === 'select' ? eng.selected() : [], y = sel[0] || eng.style[eng.tool];
  if (d.set) return option(d.set, d.set === 'w' ? +d.v : d.v);
  if (d.tog === 'tidy') { option('tidy', !y.tidy); return say(eng.style.pen.tidy ? 'Rough shapes become clean by themselves.' : 'Hold still at the end of a stroke to clean it up.'); }
  if (d.tog === 'fingers') { eng.fingers = eng.fingers === 'draw' ? 'move' : 'draw'; store.kv.set('fingers', eng.fingers); say(eng.fingers === 'draw' ? 'Fingers draw. Two fingers move the board.' : 'Fingers move the board, only the pen draws.'); return strip(); }
  if (d.tog === 'whole') return option('cut', false); if (d.tog === 'cut') return option('cut', true);
  if (d.tog === 'fill') return option('fill', y.fill ? (sel.length ? null : false) : true); if (d.tog === 'dash') return option('dash', y.dash ? '' : 'dash');
  if (d.act === 'heads') { const [a, c] = y.h0 ? [false, false] : y.h1 ? [true, true] : [false, true]; if (sel.length) eng.set({ h0: a, h1: c }, q => q.t === 'line'); else Object.assign(y, { h0: a, h1: c }); return strip(); }
  if (d.act === 'kinds') return pop(b, `<div class="grid">${Object.entries({ rect: 'Rectangle', round: 'Rounded', ellipse: 'Circle', diamond: 'Decision', tri: 'Triangle', hex: 'Hexagon', cyl: 'Database', queue: 'Queue', cloud: 'Cloud', person: 'Person' }).map(([k, l]) => `<button data-n="${k}" title="${l}" aria-label="${l}" aria-pressed="${y.kind === k}">${icon(k)}</button>`).join('')}</div>`, q => option('kind', q.dataset.n));
  if (d.act === 'colours') return pop(b, `<div class="row" style="flex-wrap:wrap;width:200px">${dots(sel[0]?.col, sel.every(q => q.t === 'note') ? NOTES : null)}</div>`, q => option('col', q.dataset.v));
  if (d.act === 'edit') return edit(sel[0]); if (d.act === 'copy') return eng.duplicate(); if (d.act === 'bin') return eng.remove(); if (d.act === 'selMore') return selMenu(b);
};
function selMenu(b) {
  const sel = eng.selected(), many = sel.length > 1, grouped = sel[0]?.g && sel.every(e => e.g === sel[0].g), lock = sel.every(e => e.lock);
  pop(b, `${many ? item('group', grouped ? 'Ungroup' : 'Group', 'Ctrl+G') + item('tidy', 'Tidy into a grid', '', 'boards') + '<h3>Line up</h3><div class="row"><button data-n="al-left">Left</button><button data-n="al-centre">Centre</button><button data-n="al-right">Right</button></div><div class="row" style="margin-top:3px"><button data-n="al-top">Top</button><button data-n="al-middle">Middle</button><button data-n="al-bottom">Bottom</button></div><hr>' : ''}
    ${item('front', 'Bring to the front', ']')}${item('back', 'Send to the back', '[')}${item('lock', lock ? 'Unlock' : 'Lock in place', 'Ctrl+L')}<hr>${item('png', 'Copy as a picture', '', 'copy')}${item('pngSave', 'Save as a picture', '', 'image')}`, async q => {
    const n = q.dataset.n; if (n === 'group') eng.group(); if (n === 'tidy') eng.tidyUp(); if (n.startsWith('al-')) eng.align(n.slice(3)); if (n === 'front') eng.order(true); if (n === 'back') eng.order(false); if (n === 'lock') toggleLock();
    if (n === 'png') { try { const blob = await blobOf(await picture(eng.board, { only: sel })); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); say('Copied. Paste it anywhere.'); } catch { say('Copying pictures doesn\'t work here. Save it instead.'); } }
    if (n === 'pngSave') saved(await store.save(fileName('part', 'png'), await blobOf(await picture(eng.board, { only: sel }))));
  });
}
function toggleLock() { const on = eng.selected().every(e => e.lock); eng.set({ lock: on ? null : true }); say(on ? 'Unlocked.' : 'Locked. Select it again with Alt and a click, or undo.'); if (!on) eng.select([]); }

// ---------- small menus ----------
const item = (n, l, k = '', i = n) => `<button class="item" data-n="${n}">${icon(i)}<span>${l}</span>${k && !small() ? `<kbd>${k}</kbd>` : ''}</button>`;
function pop(by, html, pick) {
  const p = $('#pop'); p.innerHTML = html; p.hidden = false; p.by = by.dataset.act || by.dataset.t || by.id;
  const r = by.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight, gap = 8; let x = r.left + r.width / 2 - w / 2, y = r.top > innerHeight / 2 ? r.top - h - gap : r.bottom + gap;
  if (by.closest('.tools') && !small()) { x = r.right + 14; y = r.bottom - h; }
  p.style.left = Math.max(12, Math.min(innerWidth - w - 12, x)) + 'px'; p.style.top = Math.max(12, Math.min(innerHeight - h - 12, y)) + 'px';
  p.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (!b.dataset.stay) hidePop(); pick(b); };
}
function hidePop() { $('#pop').hidden = true; }
addEventListener('pointerdown', e => { if (!$('#pop').hidden && !e.target.closest('#pop') && !e.target.closest('button')) hidePop(); }, true);

$('#more').onclick = e => menu(e.currentTarget);
function menu(b) {
  if (!$('#pop').hidden && $('#pop').by === 'more') return hidePop();
  const m = eng.board.meta, seg = (k, now, L) => `<div class="row">${L.map(([v, l]) => `<button data-stay="1" data-k="${k}" data-v="${v}" aria-pressed="${now === v}">${l}</button>`).join('')}</div>`;
  const frames = eng.frames().length;
  pop(b, `<h3>Board</h3>${seg('bg', m.bg || 'white', [['white', 'White'], ['deep', 'Deep sea'], ['black', 'Black']])}<div style="height:3px"></div>${seg('paper', m.paper || 'dots', [['dots', 'Dots'], ['grid', 'Squares'], ['lines', 'Lines'], ['plain', 'Plain']])}<hr>
    ${small() ? item('present', 'Present the frames') + item('film', 'Timelapse') : ''}${item('image', 'Save as a picture')}${item('frame', frames ? `Save ${frames} ${frames === 1 ? 'frame' : 'frames'} as a PDF` : 'Save as a PDF', '', 'page')}<hr>
    ${store.where === 'laptop' ? item('laser', 'Show it in OBS', '', 'obs') : ''}${item('select', 'Show everything', 'Shift+1', 'fit')}${small() ? '' : item('hand', 'Hide all buttons', 'Ctrl+.', 'hide') + item('edit', 'Keyboard shortcuts', '?', 'keys')}`, async q => {
    const { k, v, n } = q.dataset;
    if (k) { const paper = { bg: m.bg || 'white', paper: m.paper || 'dots', [k]: v }; store.kv.set('paper', paper); if (blank) { Object.assign(eng.board.els.get(META), paper); eng.refresh(); } else eng.send([{ i: META, c: { [k]: v } }]); look(); strip(); hidePop(); return menu(b); }
    if (n === 'present') present(0); if (n === 'film') replay(); if (n === 'laser') obs(); if (n === 'select') eng.fitAll(); if (n === 'hand') bare(); if (n === 'edit') keysHelp();
    if (n === 'image') { if (!eng.board.list().length) return say('The board is empty.'); saved(await store.save(fileName('', 'png'), await blobOf(await picture(eng.board, { paper: m.paper || 'dots' })))); }
    if (n === 'frame') { if (!eng.board.list().length) return say('The board is empty.'); say('Making the PDF.'); const F = eng.frames(), pages = []; for (const f of F.length ? F : [null]) pages.push(await picture(eng.board, { ...(f ? { box: f, pad: 0 } : {}), most: 3000 })); saved(await store.save(fileName('', 'pdf'), await pdf(pages))); }
  });
}
const fileName = (extra, ext) => `${(eng.board.meta.name || 'Board').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'Board'}${extra ? ' ' + extra : ''}.${ext}`;
const saved = ok => ok && say(store.where === 'phone' ? 'Saved in Downloads.' : 'Saved.');
const bare = () => { document.body.classList.toggle('bare'); if (document.body.classList.contains('bare')) say('Press Ctrl+. to bring the buttons back.'); };

// ---------- writing on the board ----------
let ed = null;
function edit(e) {
  if (!e || e.lock) return; finish();
  if (e.t === 'code') return codeDialog(e); if (e.t === 'math') return mathDialog(e); if (e.t === 'stroke' || e.t === 'img') return;
  ed = { e, id: e.id, key: e.t === 'frame' ? 'name' : 'text' }; eng.editing = e.t === 'line' || e.t === 'frame' ? null : e.id; eng.refresh();
  writing.value = e[ed.key] || ''; writing.className = e.t === 'note' ? 'note' : e.t === 'line' || e.t === 'frame' ? 'line' : ''; writing.hidden = false; placeWriting(); writing.focus(); writing.select(); strip();
}
function placeWriting() {
  if (!ed) return; const e = ed.e.fresh ? ed.e : { ...eng.get(ed.id) }, z = eng.cam.z, s = writing.style, v = writing.value; if (!e.t) return finish(true);
  const put = (x, y, w, h, fs, weight, align, col) => { const [sx, sy] = eng.screen(x, y); Object.assign(s, { left: sx + 'px', top: sy + 'px', width: w * z + 'px', height: h * z + 'px', fontSize: fs * z + 'px', fontWeight: weight, textAlign: align, color: col, fontFamily: SANS }); };
  if (e.t === 'note') { const m = Math.min(16, e.w * .09), f = fit(v, e.w - 2 * m, e.h - 2 * m, e.fs || 24); put(e.x + m, e.y + m, e.w - 2 * m, e.h - 2 * m, f.fs, 550, 'left', '#10303b'); }
  else if (e.t === 'shape') { const b = textBox(e), f = fit(v, b.w, b.h, e.fs || 20, 7, 600), h = f.lines.length * f.fs * 1.25; put(b.x, b.y + (b.h - h) / 2, b.w, h + f.fs * .2, f.fs, 600, 'center', colour(themeOf(eng.board.meta), 'ink')); }
  else if (e.t === 'text') { const q = sizeText(v || ' ', e.fs, e.wrap ? e.w : 0); put(e.x, e.y, q.w + e.fs, q.h + e.fs * .3, e.fs, 500, 'left', colour(themeOf(eng.board.meta), e.col)); }
  else { const [x, y] = e.t === 'frame' ? [e.x, e.y] : middle(route(e, eng.get)), [sx, sy] = eng.screen(x, y); Object.assign(s, { width: Math.max(140, v.length * 9 + 30) + 'px', height: '30px', fontSize: '16px', fontWeight: 600, left: (e.t === 'frame' ? sx : sx - 70) + 'px', top: (e.t === 'frame' ? sy - 34 : sy - 15) + 'px', color: '', textAlign: '' }); }
}
function finish(drop) {
  if (!ed) return; const { e, id, key } = ed, v = writing.value.replace(/\s+$/, ''); ed = null; eng.editing = null; writing.hidden = true; writing.blur();
  if (!drop) {
    if (e.fresh) { if (v) { const { fresh, ...c } = e; eng.add([{ ...c, text: v, ...sizeText(v, e.fs) }]); eng.select([id]); } }
    else if (e.t === 'text' && !v) eng.commit([{ i: id, c: { del: true } }]);
    else if (v !== (e[key] || '')) eng.commit([{ i: id, c: { [key]: v || null, ...(e.t === 'text' ? sizeText(v, e.fs, e.wrap ? e.w : 0) : {}) } }]);
  }
  eng.refresh(); strip();
}
writing.oninput = () => { if (ed && (ed.e.t === 'line' || ed.e.t === 'frame')) writing.value = writing.value.replace(/\n/g, ' '); placeWriting(); };
writing.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || ['line', 'frame'].includes(ed?.e.t)))) { e.preventDefault(); finish(); } };
new ResizeObserver(() => { if (!ed) return; const r = writing.getBoundingClientRect(), low = eng.H - 24; if (r.bottom > low && r.top > 80) eng.pan(0, Math.max(80 - r.top, low - r.bottom)); }).observe($('#board'));

// ---------- dialogs ----------
function dialog(html, onEnd) { dlg.innerHTML = html; dlg.onclose = () => { onEnd?.(); dlg.innerHTML = ''; eng.ask(); }; dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = () => dlg.close()); if (!dlg.open) dlg.showModal(); return q => dlg.querySelector(q); }
const place = (w, h) => { const [x, y] = eng.middle(); return { x: round(x - w / 2), y: round(y - h / 2) }; };
async function codeDialog(e) {
  const lang = e?.lang || await store.kv.get('lang') || 'python', q = dialog(`<h2>${e ? 'Edit the code' : 'Add code'}</h2><select aria-label="Language">${Object.entries(LANGS).map(([k, l]) => `<option value="${k}" ${k === lang ? 'selected' : ''}>${l}</option>`).join('')}</select><textarea class="code" rows="12" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Code"></textarea><div class="end"><button data-close>Cancel</button><button class="main" id="ok">${e ? 'Save' : 'Add to the board'}</button></div>`);
  const t = q('textarea'); t.value = e?.text || ''; t.focus();
  t.onkeydown = k => {
    if (k.key === 'Tab') { k.preventDefault(); t.setRangeText('    ', t.selectionStart, t.selectionEnd, 'end'); }
    else if (k.key === 'Enter' && k.ctrlKey) q('#ok').click();
    else if (k.key === 'Enter') { const line = t.value.slice(0, t.selectionStart).split('\n').pop(), pad = line.match(/^\s*/)[0] + (/[:{(\[]\s*$/.test(line) ? '    ' : ''); if (pad) { k.preventDefault(); t.setRangeText('\n' + pad, t.selectionStart, t.selectionEnd, 'end'); } }
  };
  q('#ok').onclick = () => { const text = t.value.replace(/\s+$/, ''), l = q('select').value; if (!text) return dlg.close(); store.kv.set('lang', l); const s = sizeCode(text); if (e) { const k = e.w / sizeCode(e.text).w; eng.commit([{ i: e.id, c: { text, lang: l, w: round(s.w * k), h: round(s.h * k) } }]); } else eng.put([{ id: newId(), t: 'code', ...place(s.w, s.h), ...s, text, lang: l }]); dlg.close(); };
}
function mathDialog(e) {
  const q = dialog(`<h2>${e ? 'Edit the formula' : 'Add a formula'}</h2><textarea rows="3" class="code" style="white-space:pre-wrap" spellcheck="false" autocapitalize="off" placeholder="e^{i\\pi} + 1 = 0" aria-label="Formula in LaTeX"></textarea>
    <div class="chips">${[['a/b', '\\frac{a}{b}'], ['x²', '^{2}'], ['xₙ', '_{n}'], ['√', '\\sqrt{x}'], ['Σ', '\\sum_{i=1}^{n}'], ['∫', '\\int_{a}^{b}'], ['lim', '\\lim_{x \\to 0}'], ['θ', '\\theta'], ['≤', '\\le'], ['→', '\\to'], ['log', '\\log_2 n'], ['matrix', '\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}'], ['cases', '\\begin{cases} 1 & x > 0 \\\\ 0 & x \\le 0 \\end{cases}']].map(([l, v]) => `<button data-x="${esc(v)}">${l}</button>`).join('')}</div><div id="preview"></div><div class="end"><button data-close>Cancel</button><button class="main" id="ok">${e ? 'Save' : 'Add to the board'}</button></div>`);
  const t = q('textarea'), pre = q('#preview'); t.value = e?.tex || ''; loadMath(); let good = null, run = 0;
  const show = async () => { const n = ++run, v = t.value.trim(); if (!v) { pre.textContent = ''; good = null; return; } try { const r = await setMath(v, '#10303b'); if (n !== run) return; good = r.error ? null : r; pre.innerHTML = ''; if (r.error) pre.textContent = r.error; else { const i = new Image(); i.src = r.src; i.width = r.w * 1.3; pre.append(i); } } catch { pre.textContent = 'This formula can\'t be shown.'; good = null; } };
  t.oninput = () => { clearTimeout(t.t); t.t = setTimeout(show, 160); }; t.onkeydown = k => { if (k.key === 'Enter' && k.ctrlKey) q('#ok').click(); }; show(); t.focus();
  q('.chips').onclick = b => { const x = b.target.dataset.x; if (x) { t.setRangeText(x, t.selectionStart, t.selectionEnd, 'end'); t.focus(); show(); } };
  q('#ok').onclick = async () => { clearTimeout(t.t); await show(); if (!good) return t.value.trim() ? null : dlg.close(); const tex = t.value.trim(), k = e ? e.h / e.h0 || 1.6 : 1.6, w = round(good.w * k), h = round(good.h * k); if (e) eng.commit([{ i: e.id, c: { tex, w, h, h0: good.h } }]); else eng.put([{ id: newId(), t: 'math', ...place(w, h), w, h, h0: good.h, tex, col: 'ink' }]); dlg.close(); };
}
function keysHelp() {
  const K = [['Pen, highlighter, eraser', 'P M E'], ['Select, move the board', 'V H'], ['Shape, arrow, note', 'S A N'], ['Text, code, formula', 'T C X'], ['Picture, frame, laser', 'I F K'], ['Move the board', 'Space + drag'], ['Zoom', 'Ctrl + wheel'], ['Show everything', 'Shift 1'], ['Undo, redo', 'Ctrl Z, Y'], ['Copy, paste, duplicate', 'Ctrl C, V, D'], ['Select everything', 'Ctrl A'], ['Group, lock', 'Ctrl G, L'], ['Front, back', '] ['], ['Move a little, a lot', 'Arrows, Shift'], ['Colours', '1 to 9'], ['Next, previous frame', 'Page Down, Up'], ['Timelapse', 'Ctrl R'], ['Hide all buttons', 'Ctrl .']];
  dialog(`<h2>Keyboard shortcuts</h2><div class="keys">${K.map(([l, k]) => `<div><span>${l}</span><kbd>${k}</kbd></div>`).join('')}</div><div class="end"><button data-close>Close</button></div>`);
}
async function obs() {
  const i = await store.call('info'), url = c => `http://127.0.0.1:${i.obs}/${c ? '?see-through' : ''}`;
  const q = dialog(`<h2>Show the board in OBS</h2><p>In OBS, add a source of the type <b>Browser</b>, paste this address, and set it to 1920 by 1080. It shows the board you have open here, exactly where you are looking, without any buttons. What you draw on the phone appears too.</p><div class="copy"><input type="text" readonly aria-label="Address"><button class="main" id="cp">Copy</button></div><label class="check"><input type="checkbox"><span>See-through, so only your drawing lies over the game or the code</span></label><div class="end"><button data-close>Close</button></div>`);
  const f = q('input[type=text]'); f.value = url(false); q('input[type=checkbox]').onchange = e => { f.value = url(e.target.checked); }; q('#cp').onclick = async () => { await store.call('copy', f.value); say('Copied.'); };
}

// ---------- laptop and phone ----------
function link() {
  const b = $('#link'), on = remote.linked; b.hidden = store.where === 'browser'; b.className = follow ? 'follow' : on ? 'on' : '';
  b.lastElementChild.textContent = follow ? 'Following ' + (remote.names[0] || '') : on ? remote.names[0] : store.where === 'laptop' ? 'Connect a phone' : 'Not connected'; b.setAttribute('aria-label', b.lastElementChild.textContent);
}
$('#link').onclick = () => linkDialog();
async function linkDialog() {
  const lap = store.where === 'laptop', on = remote.linked, other = remote.names[0] || (lap ? 'phone' : 'laptop');
  const followBox = `<label class="check"><input type="checkbox" id="follow" ${follow ? 'checked' : ''}><span>Follow ${esc(other)}: always show the board and the place that is open there</span></label>`;
  if (!lap) {
    const known = await store.linkInfo?.();
    const q = dialog(on ? `<h2>Connected to ${esc(other)}</h2><p>Whatever you draw appears on both, right away. All your boards are on both devices.</p>${followBox}<div class="end"><button class="left plain" id="forget">Disconnect for good</button><button class="main" data-close>Done</button></div>`
      : `<h2>${known ? `Looking for ${esc(known.n)}` : 'Connect to your laptop'}</h2><p>${known ? 'Open Whiteboard on your laptop, and use the same Wi-Fi on both. You can go on drawing: everything is saved here and goes over by itself when they meet.' : 'On your laptop, open Whiteboard and press <b>Connect a phone</b>. Scan the code there with this phone\'s camera, then press <b>Connect this phone</b> on the page that opens.'}</p><div class="end">${known ? '<button class="left plain" id="forget">Disconnect for good</button>' : ''}<button class="main" data-close>OK</button></div>`);
    q('#forget')?.addEventListener('click', async () => { await store.forget(); follow = false; link(); dlg.close(); say('Disconnected. Your boards stay on this phone.'); }); q('#follow')?.addEventListener('change', e => setFollow(e.target.checked)); return;
  }
  const i = await store.call('pairing', true), s = await store.call('info');
  const q = dialog(`<h2>${on ? `Connected to ${esc(other)}` : 'Connect a phone'}</h2>${on ? `<p>Whatever you draw appears on both, right away.</p>${followBox}` : `<div class="pair"><canvas id="qr" aria-label="QR code"></canvas><ol><li>Put the phone on the same Wi-Fi as this laptop.</li><li>Scan this code with the phone's camera and open the page.</li><li>Download the app there and install it.</li><li>Go back to the page and press <b>Connect this phone</b>.</li></ol></div><p style="margin-top:14px">You only do this once. If Windows asks whether Whiteboard may use the network, press <b>Allow</b>.</p>`}
    <label class="check"><input type="checkbox" id="tray" ${s.tray ? 'checked' : ''}><span>Stay connected when I close this window (it waits next to the clock)</span></label><div class="end">${s.paired ? '<button class="left plain" id="forget">Forget all phones</button>' : ''}<button class="main" data-close>Done</button></div>`, () => store.call('pairing', false));
  if (!on) { if (!i.url) q('.pair').outerHTML = '<p>This laptop isn\'t on any network. Connect it to your Wi-Fi, then open this again.</p>'; else { const { default: make } = await import('./lib/qrcode.js'), c = make(0, 'M'); c.addData(i.url); c.make(); const n = c.getModuleCount(), cv = q('#qr'), k = Math.floor(432 / (n + 6)); if (!cv) return; cv.width = cv.height = k * (n + 6); const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.width); x.fillStyle = '#08262f'; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (c.isDark(a, b)) x.fillRect((b + 3) * k, (a + 3) * k, k, k); } }
  q('#tray').onchange = e => store.call('tray', e.target.checked); q('#follow')?.addEventListener('change', e => setFollow(e.target.checked));
  q('#forget')?.addEventListener('click', async () => { await store.call('forget'); dlg.close(); say('Forgotten. Scan the new code to connect again.'); });
}
function setFollow(on) { follow = on; link(); if (on && theirs) goTheir(); }
let going = false;
async function goTheir() {
  if (going || !theirs) return; going = true;
  try { if (eng.board.id !== theirs.b) { const known = (await store.list()).some(b => b.id === theirs.b && b.name !== undefined); if (!known) return; await openBoard(theirs.b, eng.cam); closeLib(); } eng.showRect(theirs.r); } finally { going = false; }
}
/** What arrives from the other device, or from our own store. */
const heard = {
  ops(ops) { if (!LIB.hidden) { clearTimeout(LIB.t); LIB.t = setTimeout(() => fillLib(LIB.querySelector('input')?.value || ''), 600); } const mine = ops.filter(o => o.b === eng.board?.id); if (!mine.length) return; blank = false; if (!eng.received(mine)) return openBoard(eng.board.id, eng.cam); look(); placeWriting(); },
  live(m) { if (m.a === 'cam') { theirs = m; if (follow && !m.echo) goTheir(); return; } if (m.b === eng.board?.id) eng.heard(m); },
  status(s) { const was = remote.linked; remote = s; if (!s.linked) { follow = false; eng.live.clear(); eng.ghosts.clear(); eng.refresh(); } link(); if (s.linked && !was) { say(`Connected to ${s.names[0]}.`); if (store?.where === 'laptop' && dlg.querySelector('#qr')) { dlg.close(); linkDialog(); } } },
  async done() { if (blank && !eng.board.list().length) { const id = theirs?.b, L = (await store.list()).filter(b => b.name !== undefined && !b.trash).sort((a, b) => b.edited - a.edited), b = L.find(q => q.id === id) || L[0]; if (b) openBoard(b.id); } },
  pair(d) {
    let i; try { i = JSON.parse(d); if (!/^[\w-]{43}$/.test(i.k) || !Array.isArray(i.h) || !(i.p > 0)) throw 0; } catch { return say('That code doesn\'t belong to Whiteboard.'); }
    const q = dialog(`<h2>Connect to ${esc(i.n)}?</h2><p>All boards on this phone and on that laptop will be copied to each other. Only say yes if you just scanned the code on your own laptop.</p><div class="end"><button data-close>No</button><button class="main" id="ok">Connect</button></div>`);
    q('#ok').onclick = async () => { dlg.close(); await store.connect({ h: i.h.map(String), p: i.p, k: i.k, n: String(i.n) }); say('Looking for your laptop.'); };
  },
  back() { if (film && !$('#film').hidden) $('#film').close?.(); else if (dlg.open) dlg.close(); else if (!$('#pop').hidden) hidePop(); else if (ed) finish(); else if (!LIB.hidden && eng.board) closeLib(); else if (!$('#show').hidden) present(-1); else if (eng.sel.size) eng.select([]); else window.Phone?.leave(); },
  trouble: say,
};

// ---------- presenting ----------
let at = -1;
function present(n) {
  const F = eng.frames(), on = n >= 0; if (on && !F.length) return say('Draw frames first. Each frame is one step of your talk.');
  at = on ? Math.max(0, Math.min(F.length - 1, n)) : -1; document.body.classList.toggle('bare', on); $('#show').hidden = !on; eng.bare = on; eng.refresh();
  if (!on) return eng.fitAll(); finish(); eng.select([]); if (eng.tool !== 'laser' && eng.tool !== 'pen') eng.setTool('laser');
  const f = F[at]; $('#show span').textContent = `${at + 1} of ${F.length}: ${f.name || 'Frame'}`; $('#showBack').disabled = at === 0; $('#showNext').disabled = at === F.length - 1; eng.fly(camFor(f, eng.W, eng.H, 0, 6), 650);
}
$('#present').onclick = () => present(0); $('#showBack').onclick = () => present(at - 1); $('#showNext').onclick = () => present(at + 1); $('#showEnd').onclick = () => present(-1);
async function replay() { finish(); eng.select([]); film = await openFilm($('#film'), eng.board, { save: store.save, say, tall: small() }); }
$('#replay').onclick = replay;
$('#undo').onclick = () => { finish(); eng.undo() || say('Nothing to undo.'); }; $('#redo').onclick = () => { eng.redo() || say('Nothing to redo.'); };
$('#zIn').onclick = () => eng.zoom(eng.cam.z * 1.25); $('#zOut').onclick = () => eng.zoom(eng.cam.z / 1.25); $('#zNow').onclick = () => eng.fitAll();

// ---------- copy, paste, drop ----------
const MARK = 'whiteboard-elements:';
async function addImage(file, x, y) {
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), cv = document.createElement('canvas'); cv.width = bmp.width * k; cv.height = bmp.height * k; cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    let src = cv.toDataURL('image/webp', .86); if (src.length > 1.5e6) src = cv.toDataURL('image/webp', .6);
    const s = Math.min(1, 520 / Math.max(cv.width, cv.height)) / Math.min(1.5, eng.cam.z), w = round(cv.width * s), h = round(cv.height * s), at = x === undefined ? place(w, h) : { x: round(x - w / 2), y: round(y - h / 2) }; eng.put([{ id: newId(), t: 'img', ...at, w, h, src }]);
  } catch { say('That file isn\'t a picture this app can open.'); }
}
const typing = e => e.target.closest?.('input, textarea, select') || dlg.open || !LIB.hidden || !$('#film').hidden;
addEventListener('copy', e => { if (typing(e) || !eng.sel.size) return; e.preventDefault(); e.clipboardData.setData('text/plain', MARK + JSON.stringify(eng.selected())); say('Copied.'); });
addEventListener('cut', e => { if (typing(e) || !eng.sel.size) return; e.preventDefault(); e.clipboardData.setData('text/plain', MARK + JSON.stringify(eng.selected())); eng.remove(); });
addEventListener('paste', async e => {
  if (typing(e)) return; e.preventDefault(); const f = [...e.clipboardData.files].filter(q => q.type.startsWith('image/')); if (f.length) { for (const q of f) await addImage(q, ...(eng.mouse || [])); return; }
  const t = e.clipboardData.getData('text/plain'); if (!t.trim()) return;
  if (t.startsWith(MARK)) { try { return eng.pasteEls(JSON.parse(t.slice(MARK.length)).filter(q => q && typeof q.t === 'string')); } catch { return; } }
  const text = t.replace(/\r/g, '').trim().slice(0, 20000), wrap = text.split('\n').some(l => l.length > 60), s = sizeText(text, 20, wrap ? 460 : 0), [x, y] = eng.mouse || eng.middle(); eng.put([{ id: newId(), t: 'text', x: round(x), y: round(y), ...s, ...(wrap ? { wrap: true } : {}), fs: 20, col: 'ink', text }]);
});
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => { e.preventDefault(); if (!LIB.hidden || dlg.open) return; const r = $('#board').getBoundingClientRect(), at = eng.at({ offsetX: e.clientX - r.left, offsetY: e.clientY - r.top }); for (const f of e.dataTransfer.files) if (f.type.startsWith('image/')) await addImage(f, ...at); });

// ---------- keys ----------
const KEY = { p: 'pen', m: 'hl', e: 'eraser', v: 'select', h: 'hand', s: 'shape', a: 'line', n: 'note', t: 'text', k: 'laser', f: 'frame', c: 'code', x: 'math', i: 'image' };
const SHAPE = { r: 'rect', o: 'ellipse', d: 'diamond' };
addEventListener('keydown', e => {
  if (typing(e)) { if (e.key === 'Escape' && !LIB.hidden && eng.board) closeLib(); return; }
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey, go = f => { e.preventDefault(); f(); };
  if (e.key === 'Alt') eng.pickLocked = true;
  if (c) {
    if (k === 'z') return go(() => e.shiftKey ? eng.redo() : eng.undo()); if (k === 'y') return go(() => eng.redo()); if (k === 'd') return go(() => eng.duplicate()); if (k === 'g') return go(() => eng.sel.size && eng.group()); if (k === 'l') return go(() => eng.sel.size && toggleLock());
    if (k === 'a') return go(() => { eng.setTool('select'); eng.select(eng.board.list().filter(q => !q.lock).map(q => q.id)); }); if (k === '.') return go(bare); if (k === 'r') return go(replay); if (k === '=' || k === '+') return go(() => eng.zoom(eng.cam.z * 1.25)); if (k === '-') return go(() => eng.zoom(eng.cam.z / 1.25)); if (k === '0') return go(() => eng.zoom(1)); return;
  }
  if (e.key === ' ') return go(() => { if (!eng.space) { eng.space = true; eng.top.style.cursor = 'grab'; } });
  if (e.key === 'Escape') { if (!$('#pop').hidden) return hidePop(); if (!$('#show').hidden) return present(-1); if (document.body.classList.contains('bare')) return bare(); if (eng.act) return eng.cancel(); if (eng.sel.size) return eng.select([]); return eng.setTool('select'); }
  if (e.key === 'PageDown' || e.key === 'PageUp') return go(() => present(at < 0 ? 0 : at + (e.key === 'PageDown' ? 1 : -1)));
  if (at >= 0 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) return go(() => present(at + (e.key === 'ArrowRight' ? 1 : -1)));
  if (e.key === 'Delete' || e.key === 'Backspace') return go(() => eng.remove()); if (e.key === 'Enter' && eng.sel.size === 1) return go(() => edit(eng.selected()[0]));
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (arrow) return go(() => { const s = e.shiftKey ? 20 : 2; if (eng.sel.size) eng.nudge(arrow[0] * s, arrow[1] * s); else eng.pan(-arrow[0] * 60, -arrow[1] * 60); });
  if (e.shiftKey && (e.key === '!' || e.code === 'Digit1')) return go(() => eng.fitAll()); if (e.key === '?') return go(keysHelp); if (e.key === ']' || e.key === '[') return go(() => eng.sel.size && eng.order(e.key === ']'));
  if (/^[1-9]$/.test(e.key) && !e.shiftKey) { const y = eng.tool === 'select' ? eng.sel.size : eng.style[eng.tool] && 'col' in eng.style[eng.tool]; if (y) return go(() => option('col', COLOURS[e.key - 1])); return; }
  if (e.altKey || e.repeat) return; if (SHAPE[k]) return go(() => { eng.style.shape.kind = SHAPE[k]; eng.setTool('shape'); }); if (KEY[k]) go(() => { hidePop(); choose(KEY[k]); });
});
addEventListener('click', e => { if (e.detail && !dlg.open) e.target.closest?.('button')?.blur(); });      // so that Space moves the board and doesn't press the last button again
addEventListener('keyup', e => { if (e.key === ' ') { eng.space = false; eng.top.style.cursor = ''; } if (e.key === 'Alt') eng.pickLocked = false; });
addEventListener('blur', () => { eng.space = eng.pickLocked = false; }); addEventListener('resize', () => { rack(); strip(); placeWriting(); hidePop(); });

// ---------- start ----------
for (const [i, n] of Object.entries({ openLib: 'boards', undo: 'undo', redo: 'redo', present: 'present', replay: 'film', more: 'more', zIn: 'plus', zOut: 'minus', showBack: 'left', showNext: 'right' })) $('#' + i).innerHTML = icon(n);
for (const b of document.querySelectorAll('[title]')) if (!b.textContent.trim()) b.setAttribute('aria-label', b.title);
await fontsReady();
store = await openStore(new Proxy({}, { get: (_, k) => (...a) => (eng.board || k === 'status') && heard[k]?.(...a) })); eng.site = store.site;
const [style, fingers, pen, last] = await Promise.all(['style', 'fingers', 'pen', 'last'].map(store.kv.get));
for (const k in style || {}) if (eng.style[k]) Object.assign(eng.style[k], style[k]);
if (pen) { eng.penSeen = true; eng.fingers = 'move'; } if (fingers) eng.fingers = fingers;
const have = (await store.list()).find(b => b.id === last && !b.trash); if (have) await openBoard(last); else await newBoard();
rack(); strip(); link(); if (store.where === 'laptop') heard.status(await store.call('status')); window.Phone?.ready?.(); window.wb = { eng, store, heard, openBoard, newBoard };
