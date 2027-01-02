// Library: every saved game, with filters, batch analysis and backup to a JSON file.
import { $, $$, esc, bus, toast, plural, niceDate, download, throttle, fmtDur, gameTime, dayKey, dayName, clock } from './util.js';
import { S, setS, meColor } from './settings.js';
import { db, unpack } from './store.js';
import { parseGame, meta, tcLabel, libraryPgn } from './pgn.js';
import { analyzer, isDone } from './analyzer.js';
import { reviewGame, summary, SUMMARY_VERSION, CL, ORD } from './classify.js';
import { PRESETS, perPos } from './engine.js';
import { pieceUrl, THEMES } from './board.js';
import { sync } from './sync.js';
import { watch, manualSync } from './watch.js';
import { task } from './load.js';

let all = [], shown = 200, onOpen = null, delta = new Map(), localLoaded = false, hydrationTimedOut = false, waitingForHydration = false;
const libraryTime = r => Number.isFinite(r.ended) && r.ended > 0 ? r.ended : gameTime(r);
const gone = new Map();   // id -> timer: games deleted a moment ago, which Undo can still bring back
const fens = new Map();   // game id -> final position, worked out when its row first scrolls into view
const thumbQ = [];
let thumbRaf = 0;
function pumpThumbs() {
  thumbRaf = 0;
  let n = 0;
  while (thumbQ.length && n < 4) {
    const el = thumbQ.shift();
    if (!el.isConnected) continue;
    fillThumb(el);
    n++;
  }
  if (thumbQ.length) thumbRaf = requestAnimationFrame(pumpThumbs);
}
const seeThumbs = new IntersectionObserver(es => {
  for (const e of es) if (e.isIntersecting) { seeThumbs.unobserve(e.target); thumbQ.push(e.target); }
  if (thumbQ.length && !thumbRaf) thumbRaf = requestAnimationFrame(pumpThumbs);
}, { rootMargin: '300px' });
const batch = new Set();
const fields = { q: '#libQ', color: '#libColor', result: '#libResult', speed: '#libSpeed', an: '#libAn' };
const F = {};
export const outcome = (r, c) => { if (!c) return null; if (r.result === '1/2-1/2') return 'd'; if (r.result === '1-0') return c === 'w' ? 'w' : 'l'; if (r.result === '0-1') return c === 'b' ? 'w' : 'l'; return null; };

// Refresh old totals in small time-sliced batches outside the startup path. No
// engine work or sync notifications are needed for a local recalculation.
const pending = new Map();
let updating = false, currentId = null, refreshTotal = 0, refreshDone = 0, refreshUpdated = 0, refreshForce = false;
export const refreshStatus = () => ({ running: updating, done: refreshDone, total: refreshTotal });
function refreshSummaries(records, force = false) {
  let queued = 0;
  for (const r of records) {
    if (r.sum && (force || (r.sum.v || 0) < SUMMARY_VERSION) && r.an) {
      if (!pending.has(r.id) && r.id !== currentId) queued++;
      if (r.id !== currentId) pending.set(r.id, r);
    }
  }
  if (force) refreshForce = true;
  if (!pending.size) {
    if (force) toast('No analysed games to recalculate.');
    return;
  }
  refreshTotal += queued;
  if (updating) return;
  updating = true;
  const bar = task('Updating move ratings');
  const emitProgress = () => {
    bar.set(refreshDone / Math.max(1, refreshTotal));
    bus.emit('summary-refresh', refreshStatus());
  };
  emitProgress();
  // Give input, imports and their IndexedDB transactions a turn between slices.
  // An individual game's review is synchronous, so check again after each write.
  const busy = () => watch.busy || manualSync.busy;
  function scheduleStep() {
    if (busy()) return setTimeout(scheduleStep, 150);
    if (globalThis.requestIdleCallback) requestIdleCallback(step, { timeout: 250 });
    else setTimeout(step, 32);
  }
  async function step(deadline) {
    if (busy()) return scheduleStep();
    const t0 = performance.now();
    const forceNow = refreshForce;
    while (pending.size && !busy()) {
      const [id, r] = pending.entries().next().value;
      pending.delete(id);
      currentId = id;
      try {
        const g = parseGame(r.pgn);
        g.an = unpack(r.an, g.fens.length);
        if (isDone(g)) {
          reviewGame(g);
          if (await db.updateSummary(r, summary(g), g.open, g.eco, forceNow)) refreshUpdated++;
        }
      } catch (e) { console.warn('Could not refresh summary for', id, e); }
      currentId = null;
      refreshDone++;
      if (performance.now() - t0 >= 6 || deadline?.timeRemaining() < 2) break;
    }
    emitProgress();
    if (pending.size || busy()) scheduleStep();
    else {
      const updated = refreshUpdated, forced = refreshForce;
      updating = false; currentId = null; refreshTotal = 0; refreshDone = 0; refreshUpdated = 0; refreshForce = false;
      bar.done();
      bus.emit('summary-refresh', refreshStatus());
      // Reload and redraw once, even for a large migration.
      if (updated) bus.emit('library');
      if (updated || forced) toast('Updated move ratings for ' + plural(updated, 'game') + '.');
    }
  }
  scheduleStep();
}

export const library = {
  init(open) {
    onOpen = open;
    for (const selector of Object.values(fields)) $(selector).addEventListener('input', updateFilters);
    $('#libActive').onclick = e => {
      const b = e.target.closest('button');
      if (b) clearFilters(b.dataset.filter);
    };
    $('#libPgn').onclick = exportPgn;
    updateFilters();
    $('#libList').addEventListener('click', onClick);
    $('#libBatchGo').onclick = startBatch;
    for (const id of ['libBatchN', 'libBatchP']) $('#' + id).addEventListener('input', drawBatch);
    // on phones the filters fold behind one button
    $('#libFBtn').onclick = () => { const t = $('#libTools'), on = !t.classList.contains('open'); t.classList.toggle('open', on); $('#libFBtn').setAttribute('aria-expanded', on); };
    document.addEventListener('click', e => { if (!e.target.closest('.dx')) closeMenus(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });
    $('#libBatchStop').onclick = () => { analyzer.clear(j => batch.has(j.g.id)); batch.clear(); drawBatch(); };
    $('#libExport').onclick = exportJson;
    $('#libImportFile').onchange = e => { const f = e.target.files[0]; if (f) importJson(f); e.target.value = ''; };
    $('#libClear').onclick = async () => { if (!all.length || !confirm('Delete all ' + all.length + ' saved games and their analysis from this browser? This cannot be undone. Export the library first if you want a backup.')) return; analyzer.clear(); await db.clear(); toast('Library cleared'); };
    bus.on('library', throttle(() => this.load(), 400));
    bus.on('sync-ready', h => { if (h.state !== 'waiting') hydrationTimedOut = false; if (!$('#vLibrary').hidden) draw(); });
    // A completed save already emits 'library'. Progress only needs the queue UI.
    bus.on('analysis', throttle(drawBatch, 300));
    bus.on('settings', k => { if (k === 'me' || k === 'theme' || k === 'pieces') { if (k === 'me') delta = ratingDeltas(all); if (!$('#vLibrary').hidden) draw(); } });
  },
  async load() {
    all = (await db.all()).filter(r => !gone.has(r.id));
    localLoaded = true;
    if (!all.length && sync.available && S.syncOn && sync.hydration.state === 'waiting' && !waitingForHydration) {
      waitingForHydration = true;
      sync.ready().then(h => { waitingForHydration = false; hydrationTimedOut = h.state === 'timeout'; if (!$('#vLibrary').hidden) draw(); });
    }
    all.sort((a, b) => libraryTime(b) - libraryTime(a) || (b.added || 0) - (a.added || 0));
    refreshSummaries(all);
    delta = ratingDeltas(all);
    for (const e of $$('.libN')) e.textContent = all.length || '';
    if (!$('#vLibrary').hidden) draw(); else drawBatch();
    bus.emit('library-loaded');
    return all;
  },
  show() { draw(); },
  recalculate() { refreshSummaries(all, true); },
  get games() { return all; },
  latestFrom(source, username) {
    if (!source || !username) return null;
    const name = username.toLowerCase();
    return all.find(r => {
      const site = ['chess.com', 'lichess'].includes(r.src) ? r.src
        : /^https:\/\/(www\.)?chess\.com\//.test(r.url || '') ? 'chess.com'
        : /^https:\/\/lichess\.org\//.test(r.url || '') ? 'lichess' : '';
      return site === source && [r.white, r.black].some(n => (n || '').toLowerCase() === name);
    }) || null;
  },
  timeOf: libraryTime,
  get filtersActive() { return Object.values(F).some(Boolean); },
  clearAllFilters() { clearFilters(); },
};
function updateFilters() {
  const buttons = [];
  for (const [key, selector] of Object.entries(fields)) {
    const el = $(selector);
    F[key] = el.value.trim();
    if (!F[key]) continue;
    const label = esc(key === 'q' ? '“' + F.q + '”' : el.selectedOptions[0].textContent);
    buttons.push('<button type="button" class="sm" data-filter="' + key + '" aria-label="Remove ' + label + '"><span>' + label + '</span><span aria-hidden="true">×</span></button>');
  }
  const active = $('#libActive');
  active.hidden = !buttons.length;
  if (buttons.length > 1) buttons.push('<button type="button" class="sm ghost">Clear all</button>');
  active.innerHTML = buttons.join('');
  shown = 200;
  bus.emit('library-filter');
  if (all.length) draw();
}
function clearFilters(key) {
  for (const [k, selector] of Object.entries(fields)) if (!key || k === key) $(selector).value = '';
  updateFilters();
  ($('#libActive button') || $('#libQ')).focus();
}
function filtered() {
  const q = F.q.toLowerCase();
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
  const box = $('#libList');
  if (!localLoaded) return;
  const list = filtered();
  // nothing to filter, analyse, export or delete in an empty library
  for (const el of [$('#libTools'), $('.lib-batch'), $('#libExport'), $('#libPgn'), $('#libClear')]) el.hidden = !all.length;
  $('#libPgn').disabled = !list.length;
  $('#libPgn').setAttribute('aria-label', 'Export PGN for ' + plural(list.length, 'matching game'));
  const nf = ['color', 'result', 'speed', 'an'].filter(k => F[k]).length;
  $('#libFBtn').textContent = 'Filters' + (nf ? ' (' + nf + ')' : '');
  $('#libCount').textContent = all.length ? (list.length === all.length ? plural(all.length, 'game') : list.length + ' of ' + plural(all.length, 'game')) : '';
  if (!all.length && sync.available && sync.hydration.state === 'waiting' && !hydrationTimedOut) { box.innerHTML = '<div class="empty" role="status"><p><b>Checking your library…</b></p><p class="mu">Looking for saved games in your account.</p></div>'; drawBatch(); return; }
  if (!all.length && sync.available && (hydrationTimedOut || ['error', 'verify', 'signed-out'].includes(sync.hydration.state))) {
    const msg = sync.hydration.state === 'verify' ? 'Confirm your email to sync your saved games.' : sync.hydration.state === 'signed-out' ? 'Sign in again to check your saved games.' : !navigator.onLine ? 'You are offline. Reconnect to check your saved games.' : 'Cloud sync could not finish. Your saved games may appear when it reconnects.';
    box.innerHTML = '<div class="empty" role="status"><p><b>Could not check your account yet.</b></p><p class="mu">' + msg + '</p><p><a class="btn" href="#account">Open account</a> <button type="button" data-act="import">Import games</button></p></div>'; drawBatch(); return;
  }
  if (!all.length) { box.innerHTML = '<div class="empty"><p><b>No saved games yet.</b></p><p class="mu">Import your games from chess.com or lichess, or paste a PGN. Every game you import is kept in this browser, so you can review it again and see stats across all of them.</p><p><button type="button" class="pri" data-act="import">Import games</button> <button type="button" data-act="sample">Open the sample game</button></p></div>'; drawBatch(); return; }
  if (!list.length) { box.innerHTML = '<div class="empty"><p class="mu">No games match these filters.</p><p><button type="button" data-act="clearf">Clear filters</button></p></div>'; drawBatch(); return; }
  const cur = analyzer.current();
  // a heading for each day, with how the day went
  const days = new Map();
  for (const r of list) { const k = dayKey(libraryTime(r)), d = days.get(k) || { n: 0, w: 0, d: 0, l: 0 }; d.n++; const o = outcome(r, meColor(r.white, r.black)); if (o) d[o]++; days.set(k, d); }
  let day = '';
  let h = '';
  for (const r of list.slice(0, shown)) {
    const c = meColor(r.white, r.black), o = outcome(r, c), s = r.sum;
    // each player's accuracy sits beside their score; until then the meta line says where analysis is up to
    const ac = side => s && s.acc && s.acc[side] != null ? '<span class="ac' + (c === side ? ' me' : '') + '" title="' + (side === 'w' ? 'White' : 'Black') + '’s accuracy"><i class="pcol acd ' + side + '"></i><small>Acc</small> ' + fx(s.acc[side]) + '</span>' : '<span></span>';
    const acc = s && s.acc ? '' : analyzer.has(r.id) ? '<span>' + (cur && cur.g.id === r.id ? 'Analysing…' : 'Queued for analysis') + '</span>' : '';
    const dl = delta.get(r.id);
    const nm = (side, n, e) => '<span class="pl' + (c === side ? ' me' : '') + '"><i class="pcol ' + side + '"></i><b>' + esc(n) + '</b>' + (e ? ' <span class="mu">(' + e + ')</span>' : '') +
      (c === side && dl ? ' <span class="rchg ' + (dl > 0 ? 'pos' : 'neg') + '" title="Your rating change from this game">' + (dl > 0 ? '+' : '') + dl + '</span>' : '') + '</span>';
    const sc = r.result === '1-0' ? ['1', '0'] : r.result === '0-1' ? ['0', '1'] : r.result === '1/2-1/2' ? ['½', '½'] : ['', ''];
    const moves = Math.ceil((r.plies || 0) / 2), how = ending(r);
    const t = libraryTime(r), k = dayKey(t);
    if (k !== day) {
      day = k; const d = days.get(k);
      h += '<div class="lday" role="row"><h3>' + esc(dayName(k)) + '</h3><span class="mu">' + plural(d.n, 'game') + '</span>' +
        (d.w + d.d + d.l ? '<span class="dwdl">' + [['w', 'won'], ['d', 'drawn'], ['l', 'lost']].map(([o, n]) => '<b class="' + o + (d[o] ? '' : ' z') + '">' + d[o] + ' ' + n + '</b>').join('') + '</span>' : '') + '</div>';
    }
    h += '<div class="gr" role="row" data-id="' + esc(r.id) + '">' +
      '<button type="button" class="th" data-act="open" aria-label="Review this game"><span class="mb" data-fen-of="' + esc(r.id) + '" data-or="' + (c || 'w') + '"></span></button>' +
      '<span class="tc" title="' + esc(cap(r.speed)) + '">' + (r.speed === 'other' && !r.tc ? '' : (SPEED_ICON[r.speed] || SPEED_ICON.rapid) + '<span>' + esc(tcLabel(r.tc) || cap(r.speed)) + '</span>') + '</span>' +
      '<span class="pp">' + nm('w', r.white, r.welo) + nm('b', r.black, r.belo) + '</span>' +
      '<span class="sc"><span class="scg">' + ac('w') + '<b>' + sc[0] + '</b>' + ac('b') + '<b>' + sc[1] + '</b></span>' + (o ? '<i class="ri ' + o + '" title="' + { w: 'You won', l: 'You lost', d: 'Draw' }[o] + '">' + { w: '+', l: '−', d: '=' }[o] + '</i>' : '') + '</span>' +
      '<span class="gopen"><button type="button" data-act="open" class="sm' + (s ? '' : ' pri') + '" title="' + (s ? 'Analysed: open the review' : 'Not analysed yet: open it and analyse') + '">' + (s ? 'Review' : 'Analyse') + '</button></span>' +
      '<span class="tm mu" title="' + esc(niceDate(r.date)) + '">' + (r.date ? (/^\d\d:\d\d/.test(r.time || '') ? clock(t) : '') : '–') + '</span>' +
      '<span class="dx"><button type="button" data-act="menu" class="sm ghost" aria-label="More for this game" aria-haspopup="menu" aria-expanded="false">' + DOTS + '</button></span>' +
      '<span class="mt">' + [r.opening ? '<span class="op" title="' + esc((r.eco ? r.eco + ' ' : '') + r.opening) + '">' + BOOK + '<span>' + esc(r.opening) + '</span></span>' : '', moves ? plural(moves, 'move') : '', how, acc].filter(Boolean).join('<i class="dot">·</i>') + '</span>' +
      (s?.cnt ? '<details class="lib-grades"><summary>Move grades' +
        ['brilliant','great','tricky','blunder','miss','mistake'].filter(k => (s.cnt.w?.[k] || 0) + (s.cnt.b?.[k] || 0) > 0).map(k =>
          '<span class="grade-count" style="--grade:' + CL[k].c + '"><i></i>' + esc(CL[k].n) + ' <b>' + ((s.cnt.w?.[k] || 0) + (s.cnt.b?.[k] || 0)) + '</b></span>').join('') +
        '</summary>' + ['w','b'].map(side =>
        '<div><span class="grade-side">' + (side === 'w' ? 'White' : 'Black') + '</span>' +
        ORD.filter(k => s.cnt[side]?.[k] > 0).map(k => '<span class="grade-count" style="--grade:' + CL[k].c + '"><i></i>' + esc(CL[k].n) + ' <b>' + s.cnt[side][k] + '</b></span>').join('') + '</div>').join('') + '</details>' : '') + '</div>';
  }
  if (list.length > shown) h += '<p class="more"><button type="button" data-act="more">Show ' + Math.min(200, list.length - shown) + ' more</button></p>';
  box.innerHTML = h;
  thumbQ.length = 0;
  seeThumbs.disconnect();
  for (const el of $$('[data-fen-of]', box)) seeThumbs.observe(el);
  drawBatch();
}
// how the game ended, in a word or two
function ending(r) {
  const t = String(r.term || '').toLowerCase();
  if (/checkmate/.test(t)) return 'Checkmate';
  if (/resign/.test(t)) return 'Resignation';
  if (/timeout vs insufficient/.test(t)) return 'Draw on time';
  if (/on time|time forfeit|timeout/.test(t)) return 'Time';
  if (/abandon/.test(t)) return 'Abandoned';
  if (/stalemate/.test(t)) return 'Stalemate';
  if (/insufficient/.test(t)) return 'Insufficient material';
  if (/repetition/.test(t)) return 'Repetition';
  if (/agreement/.test(t)) return 'Draw agreed';
  if (/50|fifty/.test(t)) return '50-move rule';
  if (/#\s*(1-0|0-1)?\s*$/.test(r.pgn || '')) return 'Checkmate';
  return r.result === '1/2-1/2' ? 'Draw' : r.result === '1-0' || r.result === '0-1' ? 'Resignation' : '';
}
// your rating change from each game: the rating you start your next game of the same kind with
function ratingDeltas(list) {
  const seq = new Map(), out = new Map();
  for (const r of list) { const c = meColor(r.white, r.black); if (!c) continue; const me = c === 'w' ? r.welo : r.belo; if (!me) continue;
    const k = (c === 'w' ? r.white : r.black).toLowerCase() + '|' + r.src + '|' + r.speed; if (!seq.has(k)) seq.set(k, []); seq.get(k).push([libraryTime(r), +me, r.id]); }
  for (const s of seq.values()) { s.sort((a, b) => a[0] - b[0]); for (let i = 0; i + 1 < s.length; i++) { const d = s[i + 1][1] - s[i][1]; if (Math.abs(d) < 100) out.set(s[i][2], d); } }
  return out;
}
function fillThumb(el) {
  const id = el.dataset.fenOf; let fen = fens.get(id);
  if (!fen) { const r = all.find(x => x.id === id); if (!r) return; try { const g = parseGame(r.pgn); fen = g.fens[g.fens.length - 1]; } catch (e) { return; } fens.set(id, fen); }
  const set = S.pieces === 'symbols' ? 'cburnett' : S.pieces, T = THEMES[S.theme] || THEMES.green, flip = el.dataset.or === 'b';
  el.style.setProperty('--lt', T.lt); el.style.setProperty('--dk', T.dk);
  let h = '';
  fen.split(' ')[0].split('/').forEach((row, ri) => { let fi = 0; for (const ch of row) { if (/\d/.test(ch)) { fi += +ch; continue; }
    const x = flip ? 7 - fi : fi, y = flip ? 7 - ri : ri, w = ch === ch.toUpperCase();
    h += '<img alt="" decoding="async" src="' + pieceUrl(set, (w ? 'w' : 'b') + ch.toLowerCase()) + '" style="left:' + x * 12.5 + '%;top:' + y * 12.5 + '%">'; fi++; } });
  el.innerHTML = h;
}
const ic = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
const SPEED_ICON = {
  bullet: ic('<path d="M5 19l3-7 7-7 4 4-7 7z" fill="currentColor"/><path d="M4 20l3-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  blitz: ic('<path d="M13 2L5 14h6l-1 8 8-12h-6z" fill="currentColor"/>'),
  rapid: ic('<circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 13V9M9 2h6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'),
  classical: ic('<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  daily: ic('<rect x="4" y="5" width="16" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 10h16M9 3v4M15 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
};
const BOOK = ic('<path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 20a3 3 0 0 1 0-6h9" fill="none" stroke="currentColor" stroke-width="2"/>');
const fx = v => v == null ? '–' : v.toFixed(1);
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
async function onClick(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, row = b.closest('[data-id]'), id = row && row.dataset.id;
  if (a === 'more') { shown += 200; draw(); return; }
  if (a === 'clearf') { clearFilters(); return; }
  if (a === 'import' || a === 'sample') { onOpen({ act: a }); return; }
  const r = all.find(x => x.id === id); if (!r) return;
  if (a === 'open') onOpen({ rec: r });
  else if (a === 'menu') {
    const open = b.getAttribute('aria-expanded') === 'true'; closeMenus(); if (open) return;
    b.setAttribute('aria-expanded', 'true');
    b.insertAdjacentHTML('afterend', '<div class="rmenu card" role="menu"><button type="button" role="menuitem" data-act="pgn">Copy PGN</button><button type="button" role="menuitem" data-act="del" class="dangert">Delete game</button></div>');
    b.nextElementSibling.querySelector('button').focus();
  }
  else if (a === 'pgn') { closeMenus(); try { await navigator.clipboard.writeText(r.pgn); toast('PGN copied'); } catch (err) { toast('Could not copy here.'); } }
  else if (a === 'del') {
    // gone from the list at once; really deleted a few seconds later, unless you undo it
    closeMenus(); analyzer.remove(r.id);
    all = all.filter(x => x.id !== r.id); for (const e2 of $$('.libN')) e2.textContent = all.length || ''; draw();
    gone.set(r.id, setTimeout(() => { gone.delete(r.id); db.del(r.id).catch(() => {}); }, 7000));
    toast('Deleted ' + r.white + ' vs ' + r.black + '.', 7000, { label: 'Undo', fn: () => { clearTimeout(gone.get(r.id)); gone.delete(r.id); library.load(); } });
  }
}
function closeMenus() { for (const m of $$('.rmenu')) { const b = m.previousElementSibling; if (b) b.setAttribute('aria-expanded', 'false'); m.remove(); } }
const DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>';
// the games Start would analyse, and roughly how long that takes on this computer
function batchTodo() { const n = +$('#libBatchN').value; return filtered().filter(r => !r.sum && !analyzer.has(r.id)).slice(0, n || 99999); }
function batchEst(todo, preset) { const sec = perPos(S.engine, preset) ?? PRESETS[preset].est; return todo.reduce((s, r) => s + (r.plies || 80) + 1, 0) * sec; }
function startBatch() {
  const preset = $('#libBatchP').value, todo = batchTodo();
  if (!todo.length) { toast('Every game in this list is already analysed.'); return; }
  for (const r of todo) {
    try { const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, preset, 0); batch.add(r.id); } catch (e) { /* unreadable game */ }
  }
  setS('preset', preset);
  toast('Analysing ' + plural(todo.length, 'game') + ' in the background. You can keep using the app.');
  draw();
}
function drawBatch() {
  const q = analyzer.list().filter(j => batch.has(j.g.id)), cur = analyzer.current();
  for (const id of [...batch]) if (!analyzer.has(id)) batch.delete(id);
  const box = $('#libBatchSt'), list = filtered(), un = list.filter(r => !r.sum).length, sb = $('#sBatch');
  // the card only shows when there is something to analyse in this list, or a batch is running
  $('.lib-batch').hidden = !all.length || (!q.length && !un);
  sb.hidden = !q.length;
  if (q.length) {
    const g = cur && batch.has(cur.g.id) ? cur.g : null, d = g ? g.an.filter(a => a !== undefined).length : 0;
    const sec = perPos(S.engine, q[0].preset) ?? PRESETS[q[0].preset].est, left = q.reduce((s, j) => s + j.g.an.filter(a => a === undefined).length, 0) * sec;
    box.innerHTML = '<b>' + plural(q.length, 'game') + ' left</b>' + (g ? ' · now ' + esc(g.H.White + ' vs ' + g.H.Black) + ' (' + Math.round(d / g.an.length * 100) + '%)' : '') + ' · about ' + fmtDur(left) + ' to go';
    sb.innerHTML = '<i class="spin" aria-hidden="true"></i><span>Analysing · ' + plural(q.length, 'game') + ' left · ' + fmtDur(left) + '</span>';
    $('#libBatchGo').hidden = true; $('#libBatchStop').hidden = false; $('#libBatchEst').textContent = '';
  } else {
    box.textContent = un ? plural(un, 'game') + (list.length === all.length ? '' : ' in this list') + ' not analysed yet.' : '';
    const todo = batchTodo();
    $('#libBatchEst').textContent = todo.length ? 'About ' + fmtDur(batchEst(todo, $('#libBatchP').value)) + ' for ' + plural(todo.length, 'game') + ' on this computer' : '';
    $('#libBatchGo').hidden = false; $('#libBatchStop').hidden = true;
  }
}
function exportPgn() {
  const list = filtered();
  if (!list.length) return;
  download('openshark-' + dayKey(Date.now()) + '.pgn', libraryPgn(list), 'application/x-chess-pgn');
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
    if (!isDone(g) && Object.hasOwn(PRESETS, r.targetDepth)) out.targetDepth = r.targetDepth;
    if (isDone(g)) { reviewGame(g); out.sum = summary(g); out.analysedAt = Number.isFinite(r.analysedAt) ? r.analysedAt : Date.now(); }
  }
  return out;
}
