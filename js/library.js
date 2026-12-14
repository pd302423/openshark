// Library: every saved game, with filters, batch analysis and backup to a JSON file.
import { $, $$, esc, bus, toast, plural, niceDate, download, throttle, fmtDur, gameTime, dayKey, dayName, clock } from './util.js';
import { S, setS, meColor } from './settings.js';
import { db, unpack } from './store.js';
import { parseGame, meta, tcLabel } from './pgn.js';
import { analyzer, isDone } from './analyzer.js';
import { reviewGame, summary } from './classify.js';
import { PRESETS, perPos } from './engine.js';

let all = [], shown = 200, onOpen = null;
const batch = new Set();
const F = { q: '', color: '', result: '', speed: '', an: '' };
export const outcome = (r, c) => { if (!c) return null; if (r.result === '1/2-1/2') return 'd'; if (r.result === '1-0') return c === 'w' ? 'w' : 'l'; if (r.result === '0-1') return c === 'b' ? 'w' : 'l'; return null; };

export const library = {
  init(open) {
    onOpen = open;
    for (const id of ['libQ', 'libColor', 'libResult', 'libSpeed', 'libAn']) $('#' + id).addEventListener('input', e => { F[{ libQ: 'q', libColor: 'color', libResult: 'result', libSpeed: 'speed', libAn: 'an' }[id]] = e.target.value; shown = 200; draw(); });
    $('#libList').addEventListener('click', onClick);
    $('#libBatchGo').onclick = startBatch;
    $('#libBatchStop').onclick = () => { analyzer.clear(j => batch.has(j.g.id)); batch.clear(); drawBatch(); };
    $('#libExport').onclick = exportJson;
    $('#libImportFile').onchange = e => { const f = e.target.files[0]; if (f) importJson(f); e.target.value = ''; };
    $('#libClear').onclick = async () => { if (!all.length || !confirm('Delete all ' + all.length + ' saved games and their analysis from this browser? This cannot be undone. Export the library first if you want a backup.')) return; analyzer.clear(); await db.clear(); toast('Library cleared'); };
    bus.on('library', throttle(() => this.load(), 400));
    bus.on('analysis', throttle(ev => { if (ev.state === 'done' || ev.state === 'idle') this.load(); else drawBatch(); }, 300));
    bus.on('settings', k => { if (k === 'me') draw(); });
  },
  async load() { all = await db.all(); all.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.added - a.added); $('#libN').textContent = all.length || ''; if (!$('#vLibrary').hidden) draw(); return all; },
  show() { draw(); },
  get games() { return all; },
};
function filtered() {
  const q = F.q.trim().toLowerCase();
  return all.filter(r => {
    const c = meColor(r.white, r.black);
    if (q && !(r.white + ' ' + r.black + ' ' + (r.opening || '') + ' ' + (r.eco || '') + ' ' + r.date).toLowerCase().includes(q)) return false;
    if (F.color && c !== F.color) return false;
    if (F.result && outcome(r, c) !== F.result) return false;
    if (F.speed && r.speed !== F.speed) return false;
    if (F.an === 'yes' && !r.sum) return false;
    if (F.an === 'no' && r.sum) return false;
    return true;
  });
}
function draw() {
  const list = filtered(), box = $('#libList');
  $('#libCount').textContent = all.length ? (list.length === all.length ? plural(all.length, 'game') : list.length + ' of ' + plural(all.length, 'game')) : '';
  if (!all.length) { box.innerHTML = '<div class="empty"><p><b>No saved games yet.</b></p><p class="mu">Import your games from chess.com or lichess, or paste a PGN. Every game you import is kept in this browser, so you can review it again and see stats across all of them.</p><p><button type="button" class="pri" data-act="import">Import games</button> <button type="button" data-act="sample">Open the sample game</button></p></div>'; drawBatch(); return; }
  if (!list.length) { box.innerHTML = '<p class="mu empty">No games match these filters.</p>'; drawBatch(); return; }
  const cur = analyzer.current();
  // a heading for each day, with how the day went
  const days = new Map();
  for (const r of list) { const k = dayKey(gameTime(r)), d = days.get(k) || { n: 0, w: 0, d: 0, l: 0 }; d.n++; const o = outcome(r, meColor(r.white, r.black)); if (o) d[o]++; days.set(k, d); }
  let day = '';
  let h = '<div class="lr lh" role="row"><span>Time</span><span>Players</span><span>Result</span><span>Type</span><span>Opening</span><span class="num">Accuracy</span><span></span></div>';
  for (const r of list.slice(0, shown)) {
    const c = meColor(r.white, r.black), o = outcome(r, c), s = r.sum;
    const acc = s && s.acc ? (c ? fx(s.acc[c]) + '<span class="mu"> / ' + fx(s.acc[c === 'w' ? 'b' : 'w']) + '</span>' : fx(s.acc.w) + '<span class="mu"> / ' + fx(s.acc.b) + '</span>') : analyzer.has(r.id) ? '<span class="mu">' + (cur && cur.g.id === r.id ? 'Analysing…' : 'Queued') + '</span>' : '<span class="mu">–</span>';
    const nm = (n, e, mine) => '<span class="' + (mine ? 'me' : '') + '">' + esc(n) + (e ? ' <span class="mu">' + e + '</span>' : '') + '</span>';
    const t = gameTime(r), k = dayKey(t);
    if (k !== day) {
      day = k; const d = days.get(k);
      h += '<div class="lday" role="row"><h3>' + esc(dayName(k)) + '</h3><span class="mu">' + plural(d.n, 'game') + '</span>' +
        (d.w + d.d + d.l ? '<span class="dwdl">' + [['w', 'won'], ['d', 'drawn'], ['l', 'lost']].map(([o, n]) => '<b class="' + o + (d[o] ? '' : ' z') + '">' + d[o] + ' ' + n + '</b>').join('') + '</span>' : '') + '</div>';
    }
    h += '<div class="lr" role="row" data-id="' + esc(r.id) + '"><span class="dt" title="' + esc(niceDate(r.date)) + '">' + (r.date ? (/^\d\d:\d\d/.test(r.time || '') ? clock(t) : '') : '–') + '</span>' +
      '<span class="pp"><span class="av w"></span>' + nm(r.white, r.welo, c === 'w') + '<br><span class="av b"></span>' + nm(r.black, r.belo, c === 'b') + '</span>' +
      '<span>' + (o ? '<span class="res ' + o + '">' + { w: 'Won', l: 'Lost', d: 'Draw' }[o] + '</span>' : '<span class="res">' + esc((r.result || '*').replace('1/2-1/2', '½-½')) + '</span>') + '</span>' +
      '<span class="ty">' + esc(cap(r.speed)) + '<br><span class="mu">' + esc(tcLabel(r.tc)) + '</span></span>' +
      '<span class="opn" title="' + esc(r.opening) + '">' + esc(r.opening || '–') + '</span>' +
      '<span class="num">' + acc + '</span>' +
      '<span class="act"><button type="button" data-act="open" class="pri sm">Review</button><button type="button" data-act="del" class="sm" aria-label="Delete this game">✕</button></span></div>';
  }
  if (list.length > shown) h += '<p class="more"><button type="button" data-act="more">Show ' + Math.min(200, list.length - shown) + ' more</button></p>';
  box.innerHTML = h;
  drawBatch();
}
const fx = v => v == null ? '–' : v.toFixed(1);
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
async function onClick(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, row = b.closest('[data-id]'), id = row && row.dataset.id;
  if (a === 'more') { shown += 200; draw(); return; }
  if (a === 'import' || a === 'sample') { onOpen({ act: a }); return; }
  const r = all.find(x => x.id === id); if (!r) return;
  if (a === 'open') onOpen({ rec: r });
  else if (a === 'del') { if (confirm('Delete ' + r.white + ' vs ' + r.black + ' from your library?')) { analyzer.remove(r.id); await db.del(r.id); } }
}
function startBatch() {
  const n = +$('#libBatchN').value, preset = $('#libBatchP').value;
  const todo = filtered().filter(r => !r.sum && !analyzer.has(r.id)).slice(0, n || 99999);
  if (!todo.length) { toast('Every game in this list is already analysed.'); return; }
  for (const r of todo) {
    try { const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); if (r.depth && r.depth !== preset) g.an = g.an.map(() => undefined); analyzer.add(g, preset, 0); batch.add(r.id); } catch (e) { /* unreadable game */ }
  }
  setS('preset', preset);
  toast('Analysing ' + plural(todo.length, 'game') + ' in the background. You can keep using the app.');
  draw();
}
function drawBatch() {
  const q = analyzer.list().filter(j => batch.has(j.g.id)), cur = analyzer.current();
  for (const id of [...batch]) if (!analyzer.has(id)) batch.delete(id);
  const box = $('#libBatchSt'), un = all.filter(r => !r.sum).length;
  if (q.length) {
    const g = cur && batch.has(cur.g.id) ? cur.g : null, d = g ? g.an.filter(a => a !== undefined).length : 0;
    const sec = perPos(S.engine, q[0].preset) ?? PRESETS[q[0].preset].est, left = q.reduce((s, j) => s + j.g.an.filter(a => a === undefined).length, 0) * sec;
    box.innerHTML = '<b>' + plural(q.length, 'game') + ' left</b>' + (g ? ' · now ' + esc(g.H.White + ' vs ' + g.H.Black) + ' (' + Math.round(d / g.an.length * 100) + '%)' : '') + ' · about ' + fmtDur(left) + ' to go';
    $('#libBatchGo').hidden = true; $('#libBatchStop').hidden = false;
  } else {
    box.textContent = all.length ? (un ? plural(un, 'game') + ' not analysed yet.' : 'Every game is analysed.') : '';
    $('#libBatchGo').hidden = false; $('#libBatchStop').hidden = true;
  }
}
async function exportJson() {
  const games = await db.all();
  download('openshark-library-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({ app: 'openshark', v: 1, exported: new Date().toISOString(), me: S.me, games }), 'application/json');
}
async function importJson(f) {
  try {
    if (f.size > 200e6) throw new Error('That file is too large to be a library backup.');
    let j; try { j = JSON.parse(await f.text()); } catch (e) { throw new Error('That file is not a library backup from this app.'); }
    if (!j || !['openshark', 'chess-game-review'].includes(j.app) || !Array.isArray(j.games)) throw new Error('This is not a library file from this app.');
    const have = new Map((await db.all()).map(r => [r.id, r])), out = [];
    let bad = 0, i = 0;
    for (const r of j.games) {
      if (++i % 25 === 0) { toast('Reading the backup: ' + i + ' of ' + j.games.length + ' games…', 60000); await new Promise(res => setTimeout(res)); }
      let c; try { c = cleanRec(r); } catch (e) { bad++; continue; }
      const old = have.get(c.id);
      if (!old || (!old.sum && c.sum)) { out.push(c); have.set(c.id, c); }
    }
    if (out.length) await db.putMany(out);
    for (const u of Array.isArray(j.me) ? j.me : []) if (typeof u === 'string' && /^[\w-]{1,40}$/.test(u.trim()) && !S.me.includes(u.trim())) S.me.push(u.trim());
    setS('me', S.me);
    toast('Added ' + plural(out.length, 'game') + ' from the backup' + (bad ? ' · ' + plural(bad, 'game') + ' could not be read' : ''));
  } catch (e) { toast(e.message || 'That file could not be read.'); }
}
// One game from a backup, rebuilt from its PGN. Engine results are kept only if every entry is a real
// score and line, and the review numbers are worked out again here.
const okScore = v => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5) || (typeof v === 'string' && /^#-?\d{1,3}$/.test(v));
const okPv = v => typeof v === 'string' && /^(?:[a-h][1-8][a-h][1-8][qrbn]?(?: |$)){0,12}$/.test(v);
const okAn = a => a === null || a === 0 || (Array.isArray(a) && a.length <= 4 && a.length % 2 === 0 && a.every((v, k) => k % 2 ? okPv(v) : okScore(v)));
function cleanRec(r) {
  if (!r || typeof r.pgn !== 'string' || r.pgn.length > 200000) throw new Error('not a game');
  const g = parseGame(r.pgn), out = meta(g, ['chess.com', 'lichess', 'pgn'].includes(r.src) ? r.src : 'pgn');
  if (typeof r.url === 'string' && /^https:\/\/(www\.)?(chess\.com|lichess\.org)\/[\w\/-]+$/.test(r.url)) out.url = r.url;
  if (Number.isFinite(r.added)) out.added = r.added;
  if (Array.isArray(r.an) && r.an.length === g.fens.length && r.an.every(okAn)) {
    g.an = unpack(r.an, g.fens.length);
    Object.assign(out, { an: r.an, depth: PRESETS[r.depth] ? r.depth : 'standard', engine: String(r.engine || '').slice(0, 60) });
    if (isDone(g)) { reviewGame(g); out.sum = summary(g); out.analysedAt = Number.isFinite(r.analysedAt) ? r.analysedAt : Date.now(); }
  }
  return out;
}
