/* node test/sync.test.js */
const C = require('../sync.js'), assert = require('assert');
const A = 'aaaaaaaa-1', B = 'bbbbbbbb-1', X = 'xxxxxxxx-1', now = 1.79e12;
const copy = x => JSON.parse(JSON.stringify(x)), E = o => C.entry(Object.assign({ format: 'epub', title: 'T', words: 100, last: 5 }, o));
/* a device: like takeIn + the save in the app */
function dev(id, name, main) { return { id, name, main, base: null, held: new Set(), books: {}, stats: {}, folders: [], gone: [], goals: {}, del: {}, open: '' }; }
function sync(d, repo, fail) {
  const rem = repo.doc && C.clean(copy(repo.doc)), m = C.merge(d.base, d, rem, { dev: d.id, name: d.name, main: d.main, uid: 'uiduiduid', now });
  d.base = rem; m.drop.forEach(k => { delete d.books[k]; }); const doc = C.clean(copy(m.doc));
  Object.keys(d.books).forEach(k => { d.books[k] = copy(doc.books[k]); d.held.add(k); }); d.stats = m.stats; d.folders = doc.folders; d.goals = doc.goals; d.gone = doc.gone;
  if (fail === 'before') return m; repo.doc = doc; if (fail === 'after') return m; d.base = copy(doc); d.del = {}; return m;
}
const day = '2026-12-22', T = {};
const setup = (pa, pb, mainA, mainB) => { const r = {}, a = dev(A, 'Tablet', mainA), b = dev(B, 'PC', mainB); a.books[X] = E(pa); b.books[X] = E(pb); return { r, a, b }; };
T['tablet leads: its progress replaces the PC\'s, whichever connects first'] = () => {
  for (const order of ['ab', 'ba']) for (const pc of [0, .02, .7]) { const { r, a, b } = setup({ pct: .6, pg: 60, last: 1 }, { pct: pc, pg: pc * 100, last: 9e11 }, true, false); for (const x of order + 'ab') sync(x === 'a' ? a : b, r); assert.equal(a.books[X].pct, .6); assert.equal(b.books[X].pct, .6); if (pc) assert(b.books[X].old.some(o => o.pct === pc)); }
};
T['nobody leads: the furthest wins'] = () => { const { r, a, b } = setup({ pct: .6 }, { pct: .1, last: 9e11 }); sync(b, r); sync(a, r); sync(b, r); assert.equal(b.books[X].pct, .6); };
const joined = () => { const z = setup({ pct: .6, pg: 60 }, { pct: 0 }, true); sync(z.a, z.r); sync(z.b, z.r); return z; };
T['reading on moves the other, also backwards on purpose'] = () => { const { r, a, b } = joined(); b.books[X].pct = .7; b.books[X].pg = 70; sync(b, r); sync(a, r); assert.equal(a.books[X].pct, .7); a.books[X].pct = .1; a.books[X].pg = 10; sync(a, r); sync(b, r); assert.equal(b.books[X].pct, .1); assert(b.books[X].old.some(o => o.pct === .7)); };
T['old offline position does not beat newer reading'] = () => { const { r, a, b } = joined(); a.books[X].pct = .9; a.books[X].pg = 90; sync(a, r); b.books[X].pct = .61; b.books[X].pg = 61; b.books[X].last = 9e13; sync(b, r); sync(a, r); assert.equal(a.books[X].pct, .9); assert.equal(b.books[X].pct, .9); assert(a.books[X].old.some(o => o.pct === .61)); };
T['a jump to a page counts before the percentage catches up'] = () => { const { r, a, b } = setup({}, {}); sync(a, r); sync(b, r); b.books[X].pg = 10; sync(b, r); sync(a, r); assert.equal(a.books[X].pg, 10); a.books[X].pg = 20; sync(a, r); b.books[X].pg = 12; b.books[X].pct = .3; sync(b, r); assert.equal(b.books[X].pg, 20); };
T['failed or half-finished saves lose and double nothing'] = () => { for (const f of ['before', 'after']) { const { r, a, b } = joined(); a.stats[day] = { words: 100, secs: 60, b: { [X]: { w: 100, s: 60 } } }; a.books[X].pct = .65; a.books[X].pg = 65; sync(a, r, f); sync(a, r, f); b.stats[day] = { words: 50, secs: 30 }; sync(b, r); sync(a, r); sync(a, r); sync(b, r); for (const d of [a, b]) { assert.equal(d.stats[day].words, 150); assert.equal(d.stats[day].b[X].w, 100); assert.equal(d.books[X].pct, .65); } } };
T['same imported history is not counted twice'] = () => { const { r, a, b } = setup({}, {}); a.stats[day] = { words: 100, secs: 60 }; b.stats[day] = { words: 80, secs: 70 }; sync(a, r); sync(b, r); sync(a, r); assert.equal(a.stats[day].words, 100); assert.equal(a.stats[day].secs, 70); a.stats[day].words += 5; sync(a, r); b.stats[day].words += 5; sync(b, r); assert.equal(b.stats[day].words, 110); };
T['notes: added on both, deleted, edited'] = () => { const { r, a, b } = joined(); a.books[X].hl.push({ id: 'h1', cfi: 'c1', text: 'a' }); b.books[X].hl.push({ id: 'h2', cfi: 'c2', text: 'b' }); sync(a, r); sync(b, r); sync(a, r); assert.equal(a.books[X].hl.length, 2); a.books[X].hl = a.books[X].hl.filter(h => h.id !== 'h1'); b.books[X].hl.find(h => h.id === 'h2').note = 'n'; sync(b, r); sync(a, r); sync(b, r); assert.deepEqual(b.books[X].hl.map(h => h.id + h.note), ['h2n']); };
T['deleted: only if the repo has the file and it was not read since; adding it again brings progress back'] = () => {
  let { r, a, b } = joined(); delete b.books[X]; b.del = { [X]: 7 }; sync(b, r); sync(a, r); assert(a.books[X]);   // never uploaded
  ({ r, a, b } = joined()); r.doc.books[X].up = true; sync(a, r); sync(b, r); delete b.books[X]; b.del = { [X]: 7 }; sync(b, r); a.books[X].pct = .8; a.books[X].pg = 80; sync(a, r); assert(a.books[X]); assert(!r.doc.books[X].del);
  a.books[X].pct = .8; sync(a, r); delete a.books[X]; a.del = { [X]: 7 }; sync(a, r); assert(r.doc.books[X].del); b.books[X] = E({}); b.held.delete(X); sync(b, r); assert.equal(b.books[X].pct, .8); assert(!r.doc.books[X].del);
  a.books[X] = E({}); a.held.delete(X); sync(a, r); delete b.books[X]; b.del = { [X]: 7 }; sync(b, r); const m = sync(a, r); assert.deepEqual(m.drop, [X]);
};
T['a missing book is not a deletion'] = () => { const { r, a, b } = joined(); delete b.books[X]; sync(b, r); assert(!r.doc.books[X].del); assert.equal(r.doc.books[X].pct, .6); };
T['folders, goals, dates'] = () => { const { r, a, b } = joined(); a.folders = ['F']; a.books[X].folder = 'F'; a.goals = { day: 500 }; a.books[X].due = '2027-01-01'; sync(a, r); sync(b, r); assert.deepEqual(b.folders, ['F']); assert.equal(b.books[X].folder, 'F'); assert.equal(b.goals.day, 500); b.folders = []; b.books[X].folder = ''; delete b.books[X].due; b.goals = {}; sync(b, r); sync(a, r); assert.deepEqual(a.folders, []); assert(!a.books[X].due); assert(!a.goals.day); };
T['repo made again: nothing lost or doubled'] = () => { const { r, a, b } = joined(); a.stats[day] = { words: 10, secs: 9 }; sync(a, r); b.stats[day] = { words: 5, secs: 5 }; sync(b, r); sync(a, r); r.doc = null; const m = C.merge(a.base, a, null, { dev: A, name: 'T', uid: 'newnewnew', now }); r.doc = m.doc; sync(b, r); assert.equal(b.stats[day].words, 15); assert.equal(b.books[X].pct, .6); };
T['no change, no save; bad data refused'] = () => { const { r, a } = joined(); const x = copy(r.doc); sync(a, r); sync(a, r); assert(C.same(x, r.doc)); [null, [], {}, { v: 2, app: 'reader-sync', uid: 'uiduiduid', books: {}, stats: {} }].forEach(d => assert.throws(() => C.clean(d))); const c = C.clean({ v: 1, app: 'reader-sync', uid: 'uiduiduid', stats: {}, books: { '"><img src=x>': {}, [X]: { pct: 'x', title: 5 } } }); assert.deepEqual(Object.keys(c.books), [X]); };
T['same book under two ids is paired'] = () => { const h = 'a'.repeat(40); assert.deepEqual(C.pair({ [B]: E({ h, title: 'renamed' }) }, { books: { [X]: E({ h }) } }), { [B]: X }); assert.deepEqual(C.pair({ [B]: E({}) }, { books: { [X]: E({}) } }), { [B]: X }); assert.deepEqual(C.pair({ [B]: E({ words: 9 }) }, { books: { [X]: E({}) } }), {}); };
let bad = 0; for (const k in T) try { T[k](); console.log('ok   ' + k); } catch (e) { bad++; console.log('FAIL ' + k + '\n' + e.stack.split('\n').slice(0, 6).join('\n')); }
process.exit(bad ? 1 : 0);
