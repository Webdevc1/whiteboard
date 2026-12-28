// Boards that don't start empty.
const T = (id, x, y, text, fs = 24, w = 300, col = 'ink') => ({ id, t: 'text', x, y, w, h: fs * 1.25, fs, text, col });
const F = (id, x, y, w, h, name) => ({ id, t: 'frame', x, y, w, h, name });
const S = (id, kind, x, y, w, h, text, col) => ({ id, t: 'shape', kind, x, y, w, h, text, col, fill: true, sw: 2.5 });
const L = (id, a, b, text) => ({ id, t: 'line', a: { id: a, x: 0, y: 0 }, b: { id: b, x: 0, y: 0 }, col: 'ink', sw: 2.5, route: 'straight', h1: true, ...(text ? { text } : {}) });
const N = (id, x, y, text, col) => ({ id, t: 'note', x, y, w: 168, h: 168, text, col });
export const templates = {
  design: { name: 'System design', make: id => { const [u, g, s, c, d, q, w] = Array.from({ length: 7 }, () => id()); return [
    F(id(), 0, 0, 760, 480, 'What it must do'), F(id(), 820, 0, 760, 480, 'The numbers'), F(id(), 0, 560, 1580, 760, 'The big picture'), F(id(), 0, 1400, 760, 480, 'One hard part, in detail'), F(id(), 820, 1400, 760, 480, 'What breaks, and what then'),
    N(id(), 40, 60, 'It must be able to', 'teal'), N(id(), 240, 60, 'Fast enough means', 'blue'), N(id(), 440, 60, 'Not now', 'ink'), N(id(), 860, 60, 'Users a day', 'yellow'), N(id(), 1060, 60, 'Requests a second', 'yellow'), N(id(), 1260, 60, 'Storage a year', 'yellow'),
    S(u, 'person', 60, 850, 110, 150, 'User', 'ink'), S(g, 'round', 330, 870, 190, 100, 'Load balancer', 'blue'), S(s, 'rect', 690, 870, 190, 100, 'Service', 'teal'), S(c, 'hex', 1080, 680, 190, 100, 'Cache', 'orange'), S(d, 'cyl', 1100, 870, 150, 130, 'Database', 'violet'), S(q, 'queue', 690, 1120, 190, 90, 'Queue', 'pink'), S(w, 'rect', 1080, 1115, 190, 100, 'Worker', 'green'),
    L(id(), u, g), L(id(), g, s), L(id(), s, c, 'read'), L(id(), s, d, 'write'), L(id(), s, q), L(id(), q, w), L(id(), w, d)]; } },
  ideas: { name: 'Brainstorm', make: id => [T(id(), 0, -90, 'What are we thinking about?', 40, 560), ...['Ideas', 'Worth trying', 'Doing it'].flatMap((n, i) => [F(id(), i * 460, 0, 420, 640, n), N(id(), i * 460 + 30, 40, '', ['yellow', 'teal', 'green'][i])])] },
  lesson: { name: 'Lesson for the stream', make: id => ['Why it matters', 'The idea', 'In code', 'Try it yourself'].flatMap((n, i) => [F(id(), i * 1360, 0, 1280, 720, n), T(id(), i * 1360 + 50, 40, n, 44, 400)]) },
};
