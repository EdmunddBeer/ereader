'use strict';
/* ---------- sync through a private GitHub repo ----------
   In the repo:  reader-sync.json      positions, marks, notes, folders, stats and goals of every book (the "doc")
                 books/<id>.<epub|pdf>  the book files          info/<id>.json  word counts, page index and cover
                 backups/*.json         each device's progress from just before it was connected
   Every sync is a three-way merge: base = the doc this device last took in, local = this device, remote = the doc now.
   Comparing with the base shows WHO moved, so an old position on one device never overwrites reading done on another,
   whatever the clocks say. If both moved, the furthest position wins and the other one is kept under "Earlier positions".
   The first half of this file is pure (tested by test/sync.test.js); the second half uses the app's globals. */
const SyncCore = (() => {
  const isO = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const num = (v, a, b) => typeof v === 'number' && isFinite(v) ? Math.max(a, Math.min(b, v)) : undefined;
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  const okId = s => typeof s === 'string' && /^[a-z0-9][\w-]{7,63}$/i.test(s);
  const okDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const okDue = s => typeof s === 'string' && /^2[01]\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);
  const T = 8.64e15, r2 = v => Math.round(v * 100) / 100;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  /* JSON with sorted keys, to compare two values */
  const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']' : isO(v) ? '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v);
  const same = (a, b) => stable(a) === stable(b);

  /* ----- positions ----- */
  function pos(e) {
    const p = { pct: num(e.pct, 0, 1) || 0 }, frac = num(e.frac, 0, 1), pg = num(e.pg, 0, 1e7);
    if (typeof e.cfi === 'string' && e.cfi && e.cfi.length < 2000) p.cfi = e.cfi;
    if (frac !== undefined) p.frac = frac;
    if (pg !== undefined) { p.pg = Math.round(pg); if (e.pv === 2) p.pv = 2; }
    return p;
  }
  function moved(a, b) {
    if (Math.abs((a.pct || 0) - (b.pct || 0)) > 0.0005) return true;
    if (a.pg !== undefined || b.pg !== undefined) return (a.pg || 0) !== (b.pg || 0);
    if (a.frac !== undefined && b.frac !== undefined) return Math.abs(a.frac - b.frac) > 0.0005;
    return (a.cfi || '') !== (b.cfi || '');
  }
  /* the page counts first: after a jump to a page the percentage is only updated at the next scroll */
  const begun = p => p.pct > 0 || p.pg > 0;
  const further = (a, b) => a.pg !== undefined && b.pg !== undefined && a.pg !== b.pg ? a.pg > b.pg : (a.pct || 0) > (b.pct || 0);
  function setPos(o, p) { ['pct', 'cfi', 'frac', 'pg', 'pv'].forEach(k => { delete o[k]; if (p[k] !== undefined) o[k] = p[k]; }); return o; }
  /* earlier positions: newest first, each place once, at most ten */
  function histo(list) {
    const out = [];
    list.slice().sort((a, b) => (b.t || 0) - (a.t || 0)).forEach(x => { if (begun(x) && out.length < 10 && !out.some(y => !moved(x, y))) out.push(x); });
    return out;
  }
  const keep = (list, e, t, dev) => { const x = Object.assign(pos(e), { t: e.last || t }); if (e.dev || dev) x.dev = e.dev || dev; return histo((list || []).concat(x)); };

  /* ----- everything that comes out of the repo is checked before use ----- */
  function mark(x) {
    const o = {}; if (typeof x.id === 'string') o.id = x.id.slice(0, 64);
    if (typeof x.cfi === 'string' && x.cfi.length < 2000) o.cfi = x.cfi;
    o.text = str(x.text, 300); if (x.note) o.note = str(x.note, 500);
    const p = num(x.pct, 0, 1), t = num(x.t, 0, T), g = num(x.page, 0, 1e6); if (p !== undefined) o.pct = p; if (t !== undefined) o.t = t; if (g !== undefined) o.page = g;
    return o;
  }
  const marks = a => (Array.isArray(a) ? a : []).filter(isO).slice(0, 20000).map(mark);
  function entry(e) {
    const o = Object.assign(pos(e), { format: e.format === 'pdf' ? 'pdf' : 'epub', title: str(e.title, 300).trim() || 'Untitled', author: str(e.author, 300), folder: str(e.folder, 99), added: num(e.added, 0, T) || 0, words: num(e.words, 0, 1e9) || 0, last: num(e.last, 0, T) || 0, marks: marks(e.marks), hl: marks(e.hl) });
    const done = num(e.done, 1, T), del = num(e.del, 1, T), size = num(e.size, 0, 1e12);
    if (e.done && done) o.done = done; if (e.del && del) o.del = del; if (okDue(e.due)) o.due = e.due;
    if (typeof e.h === 'string' && /^[0-9a-f]{40}$/.test(e.h)) { o.h = e.h; if (size) o.size = size; }
    if (e.up === true) o.up = true; if (e.dev) o.dev = str(e.dev, 40);
    const old = histo((Array.isArray(e.old) ? e.old : []).filter(isO).map(x => { const q = Object.assign(pos(x), { t: num(x.t, 0, T) || 0 }); if (x.dev) q.dev = str(x.dev, 40); return q; }));
    if (old.length) o.old = old;
    return o;
  }
  const FIG = ['words', 'secs', 'pw', 'ps'];
  function figs(r) {
    const o = {}; FIG.forEach(k => { const v = num(r[k], 0, 1e9); if (v) o[k] = r2(v); });
    if (isO(r.b)) { const b = {}; Object.keys(r.b).slice(0, 1000).forEach(id => { const q = r.b[id]; if (okId(id) && isO(q)) { const w = r2(num(q.w, 0, 1e9) || 0), s = r2(num(q.s, 0, 1e9) || 0); if (w || s) b[id] = { w, s }; } }); if (Object.keys(b).length) o.b = b; }
    return o;
  }
  const names = a => (Array.isArray(a) ? a : []).filter(x => typeof x === 'string' && x && x.length < 100).slice(0, 1000);
  const gones = a => (Array.isArray(a) ? a : []).filter(g => isO(g) && /^[\w-]{8,64}$/.test(g.id) && num(g.t, 1, T)).map(g => ({ id: g.id, title: str(g.title, 300) || 'Untitled', t: num(g.t, 1, T) }));
  function clean(d) {
    if (!isO(d) || d.app !== 'reader-sync' || !okId(d.uid) || !isO(d.books) || !isO(d.stats)) throw new Error('reader-sync.json in the repo is damaged, so nothing was changed');
    if (d.v !== 1) throw new Error('the repo was written by a newer version of Reader: reload the app on this device');
    const o = { v: 1, app: 'reader-sync', uid: d.uid, books: {}, stats: {}, folders: names(d.folders), gone: gones(d.gone), goals: {} };
    if (okId(d.main)) o.main = d.main;
    if (isO(d.goals)) ['day', 'year'].forEach(k => { const v = num(d.goals[k], 0, 200000); if (v) o.goals[k] = v; });
    Object.keys(d.books).forEach(id => { if (okId(id) && isO(d.books[id])) o.books[id] = entry(d.books[id]); });
    Object.keys(d.stats).forEach(day => { if (okDay(day) && isO(d.stats[day])) { const q = {}; Object.keys(d.stats[day]).forEach(v => { if (okId(v) && isO(d.stats[day][v])) q[v] = figs(d.stats[day][v]); }); o.stats[day] = q; } });
    return o;
  }

  /* ----- merging ----- */
  /* one value: whoever changed it since the base wins; if both did, `win` decides */
  function pick(b, l, r, win) {
    if (same(l, r)) return r;
    if (b !== undefined) { if (same(l, b.v)) return r; if (same(r, b.v)) return l; }
    if (!l) return r; if (!r) return l;
    return win === 'local' ? l : r;
  }
  const mkey = x => x.id || (x.cfi || x.page || '') + '@' + (x.t || 0);
  function mergeMarks(b, l, r) {   // b: null when there is no base, then nothing counts as deleted
    const idx = a => { const m = new Map(); (a || []).forEach(x => m.set(mkey(x), x)); return m; }, B = idx(b), L = idx(l), R = idx(r), out = [];
    R.forEach((x, k) => {
      const y = L.get(k), z = B.get(k);
      if (!y) { if (!z || !same(x, z)) out.push(x); return; }
      out.push(same(x, y) || (z && same(y, z)) ? x : z && same(x, z) ? y : y.note ? y : x);
    });
    L.forEach((y, k) => { if (R.has(k)) return; const z = B.get(k); if (!z || !same(y, z)) out.push(y); });
    return out;
  }
  function mergeBook(b, l, r, o) {   // l and r both there; b only if this device had the book at the last sync
    const m = Object.assign({}, r), B = k => b ? { v: b[k] } : undefined, win = b ? 'far' : o.win;
    ['title', 'author', 'folder', 'due', 'done'].forEach(k => { const v = pick(B(k), l[k], r[k], win === 'local' ? 'local' : 'remote'); if (v === undefined) delete m[k]; else m[k] = v; });
    m.marks = mergeMarks(b && b.marks, l.marks, r.marks); m.hl = mergeMarks(b && b.hl, l.hl, r.hl);
    m.last = Math.max(l.last, r.last); m.words = r.words || l.words; if (!m.h && l.h) m.h = l.h; if (!m.size && l.size) m.size = l.size;
    let old = histo((l.old || []).concat(r.old || []));
    if (moved(l, r)) {
      const lc = !b || moved(l, b), rc = !b || moved(r, b); let mine;
      if (b && !rc) mine = true; else if (b && !lc) mine = false;
      else {
        mine = !begun(l) ? false : !begun(r) ? true : win === 'local' ? true : win === 'remote' ? false : further(l, r);
        old = keep(old, mine ? r : l, o.now, mine ? undefined : o.name);
      }
      if (mine) { if (b && l.pct < b.pct - 0.03) old = keep(old, b, o.now); setPos(m, l); m.dev = o.name; }
    }
    old = old.filter(x => moved(x, m)); if (old.length) m.old = old; else delete m.old;
    return m;
  }
  /* stats: every device has its own row per day, so days add up and sending the same row twice is harmless */
  function others(doc, day, dev) {
    const o = { words: 0, secs: 0, pw: 0, ps: 0, b: {} }, q = doc && doc.stats[day] || {};
    Object.keys(q).forEach(v => { if (v === dev) return; FIG.forEach(k => { o[k] += q[v][k] || 0; }); const b = q[v].b || {}; Object.keys(b).forEach(id => { const z = o.b[id] = o.b[id] || { w: 0, s: 0 }; z.w += b[id].w; z.s += b[id].s; }); });
    return o;
  }
  function mergeStats(base, local, rem, dev) {
    const doc = {}, total = {}, days = new Set(Object.keys(local).concat(Object.keys(rem.stats)));
    days.forEach(day => {
      const L = local[day] || {}, was = others(base || rem, day, dev), now = others(rem, day, dev), mine = (rem.stats[day] || {})[dev] || {}, own = { b: {} };
      // without a base both sides may hold the same history (an imported backup): the larger figure counts, not the sum
      FIG.forEach(k => { own[k] = Math.max(r2((L[k] || 0) - was[k]), mine[k] || 0, 0); });
      const lb = L.b || {}, mb = mine.b || {};
      new Set(Object.keys(lb).concat(Object.keys(mb))).forEach(id => { const z = lb[id] || { w: 0, s: 0 }, y = was.b[id] || { w: 0, s: 0 }, x = mb[id] || { w: 0, s: 0 }; own.b[id] = { w: Math.max(z.w - y.w, x.w, 0), s: Math.max(z.s - y.s, x.s, 0) }; });
      const row = figs(own), q = Object.assign({}, rem.stats[day]); if (Object.keys(row).length) q[dev] = row; else delete q[dev];
      if (Object.keys(q).length) doc[day] = q;
      const t = { date: day }; FIG.forEach(k => { t[k] = r2(now[k] + (row[k] || 0)); });
      const rb = row.b || {}, tb = {}; new Set(Object.keys(now.b).concat(Object.keys(rb))).forEach(id => { const a = now.b[id] || { w: 0, s: 0 }, c = rb[id] || { w: 0, s: 0 }; tb[id] = { w: r2(a.w + c.w), s: r2(a.s + c.s) }; });
      if (Object.keys(tb).length) t.b = tb; total[day] = t;
    });
    return { doc, total };
  }
  function mergeSet(b, l, r) {   // folder names
    const low = a => new Set((a || []).map(x => x.toLowerCase())), B = low(b), L = low(l), R = low(r), out = [], seen = new Set();
    r.concat(l).forEach(x => { const k = x.toLowerCase(); if (seen.has(k)) return; seen.add(k); if ((L.has(k) && R.has(k)) || !b || !B.has(k)) out.push(x); });
    return out;
  }
  /* local: { books: {id: entry}, held: Set of ids this device had at the last sync, stats: {day: row}, folders, gone, goals, del: {id: time}, open: id }
     o:     { dev, name, main, uid, now, up: ids just uploaded }
     gives  { doc, drop: ids deleted elsewhere, stats: {day: row} } */
  function merge(base, local, rem, o) {
    if (base && (!rem || base.uid !== rem.uid)) base = null;   // another or a new repo: start as if connecting for the first time
    const join = !base, R = rem || { v: 1, app: 'reader-sync', uid: o.uid, books: {}, stats: {}, folders: [], gone: [], goals: {} };
    const doc = { v: 1, app: 'reader-sync', uid: R.uid, books: {} }, drop = [];
    const win = !join ? 'far' : o.main ? 'local' : R.main && R.main !== o.dev ? 'remote' : 'far';
    if (join && o.main) doc.main = o.dev; else if (R.main) doc.main = R.main;
    new Set(Object.keys(R.books).concat(Object.keys(local.books))).forEach(id => {
      const l = local.books[id], r = R.books[id], b = base && local.held.has(id) ? base.books[id] : null; let m;
      if (!l) {
        m = Object.assign({}, r); const z = base && base.books[id];
        if (local.del[id] && !r.del && z && !moved(z, r)) m.del = local.del[id];   // deleted here, unless it was read elsewhere in the meantime
      } else if (!r) { m = Object.assign({}, l, { dev: o.name }); delete m.del; delete m.up; }
      else {
        // deleted on another device: only follow if the repo has the file and nothing happened to the book here since
        if (r.del && b && !b.del && r.up && local.open !== id && !moved(l, b) && same(l.marks, b.marks) && same(l.hl, b.hl)) { drop.push(id); m = Object.assign({}, r); }
        else { m = mergeBook(b, l, r, { win, now: o.now, name: o.name }); delete m.del; }
      }
      if (o.up && o.up.has(id)) m.up = true;
      doc.books[id] = m;
    });
    const st = mergeStats(base, local.stats, R, o.dev); doc.stats = st.doc;
    doc.folders = mergeSet(base && base.folders, local.folders, R.folders);
    Object.keys(doc.books).forEach(id => { const m = doc.books[id]; if (!m.folder || m.del) return; const f = doc.folders.find(x => x.toLowerCase() === m.folder.toLowerCase()); if (f) m.folder = f; else doc.folders.push(m.folder); });
    doc.folders.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const gm = new Map(); R.gone.concat(local.gone).forEach(g => { if (!gm.has(g.id)) gm.set(g.id, g); }); doc.gone = Array.from(gm.values());
    doc.goals = {}; ['day', 'year'].forEach(k => { const v = pick(base ? { v: base.goals[k] || 0 } : undefined, local.goals[k] || 0, R.goals[k] || 0, win === 'local' ? 'local' : 'remote'); if (v) doc.goals[k] = v; });
    return { doc, drop, stats: st.total };
  }
  /* a book added separately on two devices has two ids: find the repo's id for it. ents: {id: entry}. Gives {local id: repo id} */
  function pair(ents, rem) {
    const out = {}, used = new Set(Object.keys(ents));
    if (rem) [(a, b) => a.h && a.h === b.h, (a, b) => a.words > 0 && a.words === b.words && a.title === b.title && a.author === b.author].forEach(eq => Object.keys(ents).forEach(id => {
      if (rem.books[id] || out[id]) return;
      const t = Object.keys(rem.books).find(k => !used.has(k) && rem.books[k].format === ents[id].format && eq(ents[id], rem.books[k]));
      if (t) { out[id] = t; used.add(t); }
    }));
    return out;
  }
  return { merge, pair, clean, entry, figs, pos, moved, further, setPos, keep, same, stable, okId, num, str, isO };
})();
if (typeof module !== 'undefined') module.exports = SyncCore;

/* ---------- the app side ---------- */
const GH = 'https://api.github.com', DOCF = 'reader-sync.json', MAXF = 100 * 1048576;   // GitHub gives no file over 100 MB back
const SY = { c: null, run: null, chain: Promise.resolve(), again: false, up: new Set(), skip: {}, st: '', err: '', pause: 0, timer: 0, at: 0 };   // c: settings { token, repo, dev, name, main, at }
const syncOn = () => !!SY.c;
const nap = ms => new Promise(r => setTimeout(r, ms));
function ghErr(status, msg) { const e = new Error(msg); e.status = status; return e; }
async function gh(method, path, body, raw) {
  const url = GH + '/repos/' + SY.c.repo + path + (method === 'GET' ? (path.includes('?') ? '&' : '?') + 't=' + Date.now() : '');   // t: never an old copy from a cache
  const h = { Authorization: 'Bearer ' + SY.c.token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (body) h['Content-Type'] = 'application/json';
  let r; try { r = await fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); } catch (e) { throw ghErr(0, 'no connection to GitHub'); }
  if (r.ok) return raw ? r.arrayBuffer() : r.json();
  let m = ''; try { m = (await r.json()).message || ''; } catch (e) {}
  if (r.status === 401) throw ghErr(401, 'GitHub did not accept the token. It may have expired: make a new one and paste it under More, Sync');
  if (r.status === 429 || (r.status === 403 && /rate limit/i.test(m))) throw ghErr(429, 'GitHub asks to slow down. Sync tries again later');
  if (r.status === 403) throw ghErr(403, 'the token may not write to ' + SY.c.repo + '. It needs the permission Contents: Read and write');
  throw ghErr(r.status, 'GitHub answered ' + r.status + (m ? ' (' + m.slice(0, 120) + ')' : ''));
}
const toB64 = blob => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = () => rej(f.error); f.readAsDataURL(blob); });
async function gitSha(buf) {   // the id GitHub gives a file with this content
  const h = new TextEncoder().encode('blob ' + buf.byteLength + '\0'), a = new Uint8Array(h.length + buf.byteLength); a.set(h); a.set(new Uint8Array(buf), h.length);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', a))).map(x => x.toString(16).padStart(2, '0')).join('');
}
async function putFile(path, blob, sha) {
  const body = { message: 'Reader sync', content: await toB64(blob) }; if (sha) body.sha = sha;
  return gh('PUT', '/contents/' + path, body);
}
async function putNew(path, blob) {   // a file only ever written once; two devices writing at the same moment gives a 409, so try again
  for (let i = 0; ; i++) try { return await putFile(path, blob); } catch (e) { if (e.status !== 409 || i > 4) throw e; await nap(400 * (i + 1) + Math.random() * 400); }
}
async function pullDoc() {
  let buf; try { buf = await gh('GET', '/contents/' + DOCF, null, true); }
  catch (e) { if (e.status !== 404) throw e; await checkRepo(); return { doc: null }; }   // no doc yet, or no access to the repo at all?
  let d; try { d = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { d = null; }
  return { doc: SyncCore.clean(d), sha: await gitSha(buf) };
}
async function checkRepo() {
  let r; try { r = await gh('GET', ''); } catch (e) { throw e.status === 404 ? ghErr(404, 'the repo ' + SY.c.repo + ' was not found. Check the name, and that the token is for this repo') : e; }
  if (r.private !== true) throw ghErr(403, 'this repo is public, so anyone could download your books. Make it private first');
}

/* what this device has to say about a book. hold: a position from another device that is waiting for an answer in the open book */
const isOpen = id => !!cur && cur.meta.id === id;
function syncEntry(b) { const e = Object.assign({}, b); if (b.hold && isOpen(b.id)) SyncCore.setPos(e, b.hold); return SyncCore.entry(e); }
function settleHold(b) {   // the question was never answered: the furthest position wins, the other is kept
  if (!b.hold) return b;
  const h = b.hold; delete b.hold;
  if (SyncCore.further(h, b)) { b.old = SyncCore.keep(b.old, b, Date.now(), SY.c && SY.c.name); SyncCore.setPos(b, h); } else b.old = SyncCore.keep(b.old, h, Date.now());
  return b;
}
/* hash the files once, so the same book is recognised on another device */
async function hashBooks() {
  for (const b of await DB.all('books')) {
    if (b.h) continue; const f = await DB.get('files', b.id); if (!f || !f.blob) continue;
    const h = await gitSha(await f.blob.arrayBuffer()), size = f.blob.size;
    if (isOpen(b.id)) Object.assign(cur.meta, { h, size }); await patchBook(b.id, { h, size });
  }
}
/* read, merge and write this device's data in ONE database transaction, so nothing read in the meantime can get lost */
async function takeIn(rem) {
  const d = await DB.open(), c = SY.c;
  return new Promise((res, rej) => {
    const t = d.transaction(['books', 'files', 'stats', 'kv'], 'readwrite'), B = t.objectStore('books'), F = t.objectStore('files'), Z = t.objectStore('stats'), K = t.objectStore('kv');
    let out, fail; t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(fail || t.error || new Error('database error'));
    const q = [B.getAll(), Z.getAll(), K.get('syncBase'), K.get('syncDel')]; let n = q.length;
    q.forEach(x => { x.onsuccess = () => { if (--n) return; try { work(q[0].result, q[1].result, q[2].result, q[3].result || {}); } catch (e) { fail = e; t.abort(); } }; });
    function work(books, stats, base, del) {
      if (base && base.repo !== c.repo) base = null; if (base) base = base.doc;
      if (cur && !cur.closing) stampPage();
      let changed = false; const settled = new Set(); books = books.map(b => { if (isOpen(b.id)) return cur.meta; if (b.hold) settled.add(b.id); return settleHold(b); });
      const ents = {}; books.forEach(b => { ents[b.id] = syncEntry(b); });
      const twins = SyncCore.pair(ents, rem), wait = new Set(), stDirty = new Set();
      books.forEach(b => {
        const to = twins[b.id], from = b.id; if (!to) return;
        if (isOpen(from)) { wait.add(from); return; }   // has to wait until the book is closed
        const g = F.get(from); g.onsuccess = () => { if (g.result) { F.put({ id: to, blob: g.result.blob }); F.delete(from); } };
        B.delete(from); b.id = to; delete b.sy; ents[to] = ents[from]; delete ents[from]; changed = true;
        stats.forEach(r => { if (r.b && r.b[from]) { const y = r.b[to] || { w: 0, s: 0 }; r.b[to] = { w: y.w + r.b[from].w, s: y.s + r.b[from].s }; delete r.b[from]; stDirty.add(r.date); } });
      });
      wait.forEach(id => { delete ents[id]; });
      const uid = rem ? rem.uid : crypto.randomUUID(), held = new Set(books.filter(b => b.sy === uid).map(b => b.id)), rows = {}, was = {};
      stats.forEach(r => { was[r.date] = r; rows[r.date] = SyncCore.figs(r); });
      Object.keys(ents).forEach(id => { delete del[id]; });
      const m = SyncCore.merge(base, { books: ents, held, stats: rows, folders: FOLDERS, gone: GONE, goals: { day: S.gWords || 0, year: S.gYear || 0 }, del, open: cur && cur.meta.id }, rem, { dev: c.dev, name: c.name, main: c.main, uid, now: Date.now(), up: SY.up });
      const doc = m.doc, gone = new Set(m.drop);
      books.forEach(b => {
        if (wait.has(b.id)) return;
        if (gone.has(b.id)) { B.delete(b.id); F.delete(b.id); changed = true; return; }
        const e = doc.books[b.id], was0 = syncEntry(b), before = JSON.stringify([was0, b.hold]);
        ['title', 'author', 'folder', 'last'].forEach(k => { b[k] = e[k]; });
        ['due', 'done', 'old'].forEach(k => { if (e[k] === undefined) delete b[k]; else b[k] = e[k]; });
        // open highlights are linked to these very objects: keep the ones that did not change
        ['marks', 'hl'].forEach(k => { const have = new Map(); (b[k] || []).filter(SyncCore.isO).forEach((y, i) => have.set(SyncCore.stable(was0[k][i]), y)); b[k] = e[k].map(x => have.get(SyncCore.stable(x)) || x); });
        if (isOpen(b.id)) { if (SyncCore.moved(e, SyncCore.pos(b))) b.hold = Object.assign(SyncCore.pos(e), { dev: e.dev || '', t: e.last }); else delete b.hold; }
        else if (SyncCore.moved(e, SyncCore.pos(b))) SyncCore.setPos(b, e);
        const diff = JSON.stringify([syncEntry(b), b.hold]) !== before; if (diff) changed = true;
        if (diff || b.sy !== uid || settled.has(b.id)) { b.sy = uid; B.put(b); }
      });
      Object.keys(m.stats).forEach(day => { const x = m.stats[day], y = was[day]; if (stDirty.has(day) || !y || !SyncCore.same(SyncCore.figs(x), SyncCore.figs(y))) { Z.put(x); changed = true; } });
      if (!SyncCore.same(FOLDERS, doc.folders)) { FOLDERS = doc.folders.slice().sort((a, b) => a.localeCompare(b)); changed = true; } K.put(FOLDERS, 'folders');
      if (!SyncCore.same(GONE, doc.gone)) { GONE = doc.gone; changed = true; } K.put(GONE, 'gone');
      if ((S.gWords || 0) !== (doc.goals.day || 0) || (S.gYear || 0) !== (doc.goals.year || 0)) { S.gWords = doc.goals.day || 0; S.gYear = doc.goals.year || 0; changed = true; K.put(S, 'settings'); }
      Object.keys(del).forEach(id => { if (!doc.books[id] || !doc.books[id].del) delete del[id]; }); K.put(del, 'syncDel');
      K.put({ repo: c.repo, doc: rem }, 'syncBase');
      out = { doc, changed, del: Object.keys(del) };
    }
  });
}
async function setBase(doc, del) {   // the repo now holds exactly this
  await DB.put('kv', { repo: SY.c.repo, doc }, 'syncBase');
  if (del.length) await DB.update('kv', 'syncDel', o => { o = o || {}; del.forEach(id => { delete o[id]; }); return o; });
}
/* positions, notes and stats. One at a time; gives the doc as it is in the repo afterwards */
function syncState() { const p = SY.chain.then(syncState1); SY.chain = p.catch(() => {}); return p; }
async function syncState1() {
  if (!SY.c) return null;
  const c = SY.c; let ch = false; if (c.join) await joinCopy();
  for (let i = 0; ; i++) {
    const R = await pullDoc(); if (SY.c !== c) return null;
    const m = await takeIn(R.doc); ch = ch || m.changed; if (m.changed) syncShow();
    if (!R.doc || !SyncCore.same(R.doc, SyncCore.clean(m.doc))) {
      // the sha makes GitHub refuse the save if another device was first: then take in its changes and try again
      try { await putFile(DOCF, new Blob([JSON.stringify(m.doc)]), R.sha); } catch (e) { if ((e.status !== 409 && e.status !== 422) || i > 5) throw e; await nap(300 * (i + 1) + Math.random() * 500); continue; }
    }
    await setBase(SyncCore.clean(m.doc), m.del); SY.up.forEach(id => { if (m.doc.books[id] && m.doc.books[id].up) SY.up.delete(id); });
    if (SY.c === c) { c.at = Date.now(); await DB.put('kv', c, 'sync'); }
    return m.doc;
  }
}
/* before the first merge: keep a copy of this device's progress, here and in the repo */
async function joinCopy() {
  const c = SY.c, txt = await progressJson();
  await DB.put('kv', { t: Date.now(), txt }, 'presync');
  await putNew('backups/' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + c.dev.slice(0, 8) + '.json', new Blob([txt]));
  delete c.join; await DB.put('kv', c, 'sync');
}
async function listNames(dir) { try { const a = await gh('GET', '/contents/' + dir); return new Map((Array.isArray(a) ? a : []).map(x => [x.name, x.sha])); } catch (e) { if (e.status === 404) return new Map(); throw e; } }
/* book files: up and down, one by one, only while no book is open */
async function syncFiles(doc) {
  const c = SY.c, stop = () => cur || SY.c !== c || SY.pause, books = await DB.all('books'), here = new Set(books.map(b => b.id)); let sent = 0;
  const up = books.filter(b => doc.books[b.id] && !doc.books[b.id].up && b.h && !SY.skip[b.id]);
  if (up.length) {
    const have = await listNames('books'), info = await listNames('info');
    for (let i = 0; i < up.length; i++) {
      if (stop()) break; const b = up[i], name = b.id + '.' + b.format; syncSay('Uploading book ' + (i + 1) + ' of ' + up.length + '…');
      if (b.size > MAXF) { SY.skip[b.id] = b.title + ': over 100 MB'; continue; }
      try {
        const f = await DB.get('files', b.id); if (!f) continue;
        if (!info.has(b.id + '.json')) {
          const o = { words: b.words, chapterWords: b.chapterWords, pageWords: b.pageWords, pages: b.pages, locations: b.locations };
          if (b.cover) { o.cover = await toB64(b.cover); o.coverType = b.cover.type; }
          await putNew('info/' + b.id + '.json', new Blob([JSON.stringify(o)]));
        }
        if (!have.has(name)) await putNew('books/' + name, f.blob);
        SY.up.add(b.id); if (++sent % 5 === 0) await syncState();
      } catch (e) { if (e.status === 413 || e.status === 422 || e.status >= 500) SY.skip[b.id] = b.title + ': GitHub refused the file (' + fmtMB(b.size || 0) + ')'; else throw e; }
    }
    if (sent % 5) await syncState();
  }
  const down = Object.keys(doc.books).filter(id => { const e = doc.books[id]; return e.up && !e.del && !here.has(id) && !SY.skip[id]; });
  let names = down.length ? await listNames('books') : null, got = 0;
  for (let i = 0; i < down.length; i++) {
    if (stop()) break; const id = down[i], e = doc.books[id], sha = names.get(id + '.' + e.format); syncSay('Downloading book ' + (i + 1) + ' of ' + down.length + '…');
    if (!sha) { SY.skip[id] = e.title + ': the file is missing in the repo'; continue; }
    const buf = await gh('GET', '/git/blobs/' + sha, null, true); if (await gitSha(buf) !== sha) throw new Error('a book arrived damaged, it is tried again at the next sync');
    let o = {}; try { o = JSON.parse(new TextDecoder().decode(await gh('GET', '/contents/info/' + id + '.json', null, true))) || {}; } catch (x) { if (x.status !== 404 && !(x instanceof SyntaxError)) throw x; }
    const b = { id, format: e.format, title: e.title, author: e.author, added: e.added || Date.now(), words: rNum(o.words, 0, 1e9) || e.words, pct: 0, last: 0, folder: '', h: sha, size: buf.byteLength };
    if (e.format === 'epub') { b.chapterWords = rNums(o.chapterWords) || []; if (typeof o.locations === 'string' && o.locations.length < 2e7) b.locations = o.locations; }
    else { b.pageWords = rNums(o.pageWords) || []; b.pages = rNum(o.pages, 0, 1e6) || b.pageWords.length; }
    if (typeof o.cover === 'string' && /^image\/[\w.+-]+$/.test(o.coverType || '')) try { b.cover = await (await fetch('data:' + o.coverType + ';base64,' + o.cover)).blob(); } catch (x) {}
    const old = await DB.get('kv', 'syncDel'); if (old && old[id]) continue;   // deleted here while it was coming in
    await DB.put('files', { id, blob: new Blob([buf], { type: e.format === 'pdf' ? 'application/pdf' : 'application/epub+zip' }) });
    await DB.put('books', b); got++;   // starts at 0%: the merge right below fills in position, notes and folder
    await syncState(); syncShow();
  }
}
function syncAll() {
  if (!SY.c || SY.pause) return Promise.resolve(false);
  if (SY.run) { SY.again = true; return SY.run; }
  SY.run = (async () => {
    let ok = false;
    try {
      SY.err = ''; syncSay('Syncing…');
      do { SY.again = false; await hashBooks(); const doc = await syncState(); if (doc && !cur) await syncFiles(doc); } while (SY.again && SY.c);
      ok = true;
    } catch (e) { SY.err = (e && e.message) || String(e); SY.off = e && e.status === 0; if (!SY.off) console.error(e); }
    SY.run = null; syncSay(''); return ok;
  })();
  return SY.run;
}
const syncSoon = (ms) => { if (!SY.c) return; clearTimeout(SY.timer); SY.timer = setTimeout(syncAll, ms === undefined ? 4000 : ms); };
/* opening a book: first fetch where the other devices are, but never wait long for it */
async function syncBeforeOpen() { if (SY.c && !SY.pause && navigator.onLine !== false) await Promise.race([syncState().catch(() => {}), nap(5000)]); }
async function syncDeleted(id) { if (SY.c) { await DB.update('kv', 'syncDel', o => Object.assign(o || {}, { [id]: Date.now() })); syncSoon(); } }

/* ----- on screen ----- */
function syncShow() {   // show what came in
  if (!cur && $('#lib').classList.contains('on') && !addingF) renderLib();
  if (!cur) return;
  $('#rtitle').textContent = cur.meta.title;
  if (cur.rend) {
    const d = cur.drawn || new Map(), now = new Set(cur.meta.hl.map(h => h.cfi));
    d.forEach((h, cfi) => { if (!now.has(cfi)) { try { cur.rend.annotations.remove(cfi, 'highlight'); } catch (e) {} d.delete(cfi); } });
    cur.meta.hl.forEach(h => { if (d.get(h.cfi) === h) return; if (d.has(h.cfi)) try { cur.rend.annotations.remove(h.cfi, 'highlight'); } catch (e) {} drawHl(h); });
  }
  if ($('#toc').classList.contains('on')) renderMarks();
  askHold();
}
const posTxt = p => (p.pg !== undefined ? 'page ' + (p.pg + 1) + ', ' : '') + Math.round((p.pct || 0) * 100) + '%';
function askHold() {
  const box = $('#syAsk'), h = cur && cur.meta.hold; box.hidden = !h; if (!h) return;
  $('#syAskT').textContent = (h.dev ? 'On ' + h.dev : 'On another device') + ' you got to ' + posTxt(h) + '.';
}
function gotoPos(p) {   // in the open book
  cur.restoring = false; paceStop(); lastAct = Date.now(); if (typeof toggleAuto === 'function' && auto.on) toggleAuto(false);
  if (cur.pdf) { if (p.pg !== undefined) scrollToPage(p.pg); else if (p.frac !== undefined) cur.scroller.scrollTop = p.frac * cur.scroller.scrollHeight; }
  else if (p.pg !== undefined && cur.book.locations.length()) goPage(clamp(p.pg, 0, cur.book.locations.length() - 1));
  else if (p.cfi) cur.rend.display(p.cfi);
}
function answerHold(go) {
  if (!cur || !cur.meta.hold) return; const m = cur.meta, h = m.hold; delete m.hold; askHold();
  const mine = Object.assign(SyncCore.pos(m), { last: m.last });
  if (go) { m.old = SyncCore.keep(m.old, mine, Date.now(), SY.c && SY.c.name); SyncCore.setPos(m, h); cur.pct = m.pct; gotoPos(h); } else m.old = SyncCore.keep(m.old, h, Date.now());
  DB.put('books', m).catch(() => {}); syncSoon();
}
function syncSay(t) {
  SY.st = t; const el = $('#syLine'), on = !!SY.c, n = Object.keys(SY.skip).length;
  const s = !on ? '' : t || (SY.err ? (SY.off ? 'Offline. Syncs when there is a connection' : 'Sync problem: ' + SY.err) : SY.c.at ? 'Synced ' + new Date(SY.c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + (n ? ', ' + n + ' book' + (n === 1 ? '' : 's') + ' not synced' : '') : '');
  el.textContent = s; el.hidden = !s; el.classList.toggle('bad', on && !t && !!SY.err && !SY.off);
  $('#bSync').textContent = on ? 'Sync: on' : 'Set up sync'; const q = $('#syBox'); if (q) q.textContent = s;
}
const cleanRepo = v => { const m = String(v).trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '').match(/^([\w-]+)\/([\w.-]+)$/); return m ? m[1] + '/' + m[2] : ''; };
function openSync() {
  const m = $('#mv'), el = (t, o) => Object.assign(document.createElement(t), o), box = el('div', { className: 'mvbox' }), close = () => m.classList.remove('on');
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Sync'); m.innerHTML = ''; m.classList.add('on'); m.appendChild(box); m.onclick = e => { if (e.target === m && !SY.setup) close(); };
  const add = (t, o) => { const x = el(t, o); box.appendChild(x); return x; }, field = (t, i) => { const l = el('label', { textContent: t }); l.appendChild(i); box.appendChild(l); return i; };
  const link = (t, u) => { const a = el('a', { textContent: t, href: u, target: '_blank', rel: 'noopener noreferrer' }); a.style.color = 'var(--acc)'; return a; };
  const h = add('b', { textContent: SY.c ? 'Sync' : 'Set up sync' }); h.style.fontSize = '19px';
  if (SY.c) {
    const c = SY.c; add('div', { textContent: c.name + ' is connected to ' + c.repo + '.' });
    const st = add('div', { className: 'mut', id: 'syBox' }); st.setAttribute('aria-live', 'polite');
    Object.keys(SY.skip).forEach(id => add('div', { className: 'mut', textContent: SY.skip[id] }));
    add('button', { className: 'pri', textContent: 'Sync now', onclick: () => { SY.skip = {}; syncAll(); } });
    const tk = field('New token (only when the old one expired)', el('input', { type: 'password', autocomplete: 'off', placeholder: 'github_pat_…' }));
    add('button', { textContent: 'Save new token', onclick: async () => { const v = tk.value.trim(); if (!v) return; c.token = v; tk.value = ''; await DB.put('kv', c, 'sync'); syncAll(); } });
    add('button', { textContent: 'Save my progress from before sync', onclick: async () => { const p = await DB.get('kv', 'presync'); if (p) saveBlob(new Blob([p.txt], { type: 'application/json' }), 'reader-progress-before-sync-' + new Date(p.t).toLocaleDateString('en-CA') + '.json'); else toast('No copy on this device'); } });
    let arm = false; const off = add('button', { textContent: 'Turn off sync on this device' });
    off.onclick = async () => { if (!arm) { arm = true; off.textContent = 'Tap again. Books and progress stay here'; off.className = 'danger'; return; } SY.c = null; SY.err = ''; clearTimeout(SY.timer); await DB.del('kv', 'sync'); syncSay(''); close(); };
    add('button', { textContent: 'Close', onclick: close }); syncSay(SY.st); return;
  }
  add('div', { className: 'mut', textContent: 'Your books and progress go to a private repo in your own GitHub account. Start with the device that has your progress, usually the tablet.' });
  const ol = add('ol', { className: 'systeps' }), li = (...p) => { const x = el('li', {}); x.append(...p); ol.appendChild(x); };
  li(link('Create the repo', 'https://github.com/new?name=reader-data&visibility=private'), '. Keep it on Private, tick “Add a README” and press Create. Only needed once.');
  li(link('Create a token', 'https://github.com/settings/personal-access-tokens/new?name=Reader&description=Reader+sync&expires_in=366&contents=write'), '. Under Repository access choose “Only select repositories” and pick reader-data. Contents must say Read and write. Press Generate and copy the token.');
  li('Paste both below. Repeat on your other devices with the same repo.');
  const repo = field('Repo', el('input', { placeholder: 'your-name/reader-data', autocomplete: 'off', spellcheck: false })); repo.setAttribute('autocapitalize', 'none');
  const tok = field('Token', el('input', { type: 'password', autocomplete: 'off', placeholder: 'github_pat_…' }));
  const ua = navigator.userAgent, name = field('Name of this device', el('input', { maxLength: 40, value: /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'Tablet' : /Mobi|iPhone/.test(ua) ? 'Phone' : 'PC' }));
  const main = field('Reading progress', el('select', {}));
  main.append(el('option', { value: '', textContent: 'Choose…' }), el('option', { value: '1', textContent: 'This device has my progress: use it everywhere' }), el('option', { value: '0', textContent: 'Another device has my progress' }));
  const msg = add('div', { className: 'mut' }); msg.setAttribute('aria-live', 'polite');
  const go = add('button', { className: 'pri', textContent: 'Connect' }), no = add('button', { textContent: 'Cancel', onclick: close });
  go.onclick = async () => {
    const r = cleanRepo(repo.value), t = tok.value.trim(), say = s => { msg.textContent = s; };
    if (!r) return say('Type the repo as your-name/reader-data.'); if (!/^[\w-]{20,}$/.test(t)) return say('Paste the whole token. It starts with github_pat_.'); if (!main.value) return say('Choose which device has your progress.');
    SY.setup = true; go.disabled = no.disabled = true; say('Checking the repo…');
    const known = await DB.get('kv', 'syncDev'), dev = known || crypto.randomUUID(); if (!known) await DB.put('kv', dev, 'syncDev');
    SY.c = { token: t, repo: r, dev, name: name.value.trim() || 'Device', main: main.value === '1', join: true };
    try {
      await checkRepo(); say('Saving a copy of your progress…'); SY.skip = {}; SY.up.clear(); if (SY.c.main) await DB.del('kv', 'syncBase');   // this device leads: compare as if for the first time
       await hashBooks(); await syncState();
      SY.setup = false; close(); syncAll();   // connected; the book files follow in the background
      showMsg('Sync is on. ' + (main.value === '1' ? 'The progress on this device is now used everywhere.' : 'Your progress has been brought in.') + ' Books are copied in the background: keep Reader open until the library says “Synced”. A copy of this device’s old progress is under More, Sync.');
    } catch (e) {
      SY.c = null; SY.setup = false; await DB.del('kv', 'sync'); syncSay(''); go.disabled = no.disabled = false; say('Not connected: ' + ((e && e.message) || e) + '.');
    }
  };
}
/* "Earlier positions" in a book's menu */
function oldList(b, box, done) {
  if (!b.old || !b.old.length) return;
  const h = document.createElement('b'); h.textContent = 'Earlier positions'; h.style.marginTop = '8px'; box.appendChild(h);
  b.old.slice(0, 5).forEach(p => {
    const x = document.createElement('button'); x.textContent = 'Go back to ' + posTxt(p) + ' (' + (p.dev ? p.dev + ', ' : '') + new Date(p.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ')';
    x.onclick = async () => { await DB.update('books', b.id, r => { if (!r) return r; r.old = SyncCore.keep(r.old, r, Date.now(), SY.c && SY.c.name).filter(y => SyncCore.moved(y, p)); SyncCore.setPos(r, SyncCore.pos(p)); return r; }); syncSoon(); done(); };
    box.appendChild(x);
  });
}
async function syncStart() {
  try { const c = await DB.get('kv', 'sync'); if (c && c.token && c.repo && c.dev) SY.c = c; } catch (e) {}
  syncSay('');
  $('#bSync').onclick = openSync; $('#syLine').onclick = openSync; $('#syGo').onclick = () => answerHold(true); $('#syStay').onclick = () => answerHold(false);
  addEventListener('online', () => syncSoon(500));
  document.addEventListener('visibilitychange', () => syncSoon(document.hidden ? 0 : 300));
  setInterval(() => { if (!document.hidden) syncAll(); }, 5 * 60000);
  syncAll();
}
