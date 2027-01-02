// Stats across saved games: results, rating, accuracy, move ratings, mistake causes, openings, time trouble.
// Chart colours are the validated dark-mode categorical slots (rapid, blitz, bullet, classical/daily) and
// win / draw / loss as two poles with a neutral middle, always shown with labels.
import { $, $$, esc, bus, plural, niceDate, debounce, MON, clamp, gameTime, dayKey, dayStart, nextDay, dayName, clock } from './util.js';
import { S, addMe, meColor } from './settings.js';
import { CL, ORD, BAD, KEY, reviewGame, SUMMARY_VERSION } from './classify.js';
import { parseGame } from './pgn.js';
import { unpack } from './store.js';
import { TAGS } from './coach.js';
import { numSan, sanOf, FL } from './chessx.js';
import { pieceUrl } from './board.js';
import { outcome, library, refreshStatus } from './library.js';

const SER = { rapid: '#338ced', blitz: '#e76624', bullet: '#00a888', classical: '#d28e05', daily: '#d28e05', other: '#a7a198' };
const YOU = '#338ced', OPP = '#e76624', WDL = { w: '#0aac23', d: '#8f8a82', l: '#dc3c3d' }, WDLN = { w: 'Won', d: 'Drawn', l: 'Lost' };
const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical', 'daily'];
const F = { acct: '', speed: '', period: '0', day: '', month: '', from: '', to: '' };
// One period control: the common ones as buttons, the rest (and custom ranges) in "More"
const QUICK = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['0', 'All time']];
const MORE = [['yest', 'Yesterday'], ['90', 'Last 90 days'], ['365', 'Last 12 months'], ['day', 'A day…'], ['month', 'A month…'], ['range', 'From one date to another…']];
const ymd = /^\d{4}-\d\d-\d\d$/;
const monthName = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };
const nextMonth = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 1).getTime(); };
let getGames = () => [], onOpen = null, data = null;
const MV = { c: null, shown: 24, run: 0 };   // the move-totals list: which rating is open, how many shown
const MK = { type: 'bm', cause: '', shown: 24 };   // the mistakes list: which kind, which cause, how many shown
const MKT = [['bm', 'Blunders and misses'], ['blunder', 'Blunders'], ['miss', 'Misses'], ['mistake', 'Mistakes'], ['all', 'All of these']];
const fx = (v, d = 1) => v == null || isNaN(v) ? '–' : v.toFixed(d);
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
// games whose PGN has no time control are counted apart, under a name that says so
const SPN = s => s === 'other' ? 'Unknown time control' : cap(s);
const speedsIn = G => [...SPEEDS, 'other'].filter(s => G.some(g => g.r.speed === s && g.me)).filter((s, i, a) => !(s === 'daily' && a.includes('classical')));

export const stats = {
  init(o) {
    getGames = o.games; onOpen = o.open;
    $('#vStats').addEventListener('input', e => {
      const m = e.target.dataset.mk; if (m) { MK[m] = e.target.value; MK.shown = 24; drawMk(); return; }
      const k = e.target.dataset.f; if (!k) return;
      F[k] = e.target.value;
      if (k === 'period' && !e.target.value) return;
      if (k === 'period' && F.period === 'day' && !F.day) F.day = dayKey(Date.now());   // a day you pick starts as today
      if (k === 'period' && F.period === 'range' && !F.from) { F.to = dayKey(Date.now()); F.from = dayKey(Date.now() - 29 * 864e5); }
      if ((k === 'day' || k === 'from' || k === 'to') && e.target.value && !ymd.test(e.target.value)) return;   // still typing
      draw();
    });
    $('#vStats').addEventListener('click', onClick);
    $('#stF').addEventListener('click', e => { const b = e.target.closest('[data-per]'); if (b) { F.period = b.dataset.per; draw(); } });
    new ResizeObserver(debounce(() => { if (!$('#vStats').hidden && data) charts(); }, 120)).observe($('#vStats'));
    // a game finishing analysis updates the page in place, once things settle, without moving it
    bus.on('library', debounce(() => { if (!$('#vStats').hidden) draw(true); }, 1500));
    bus.on('library-loaded', () => { if (!$('#vStats').hidden) draw(); });
    bus.on('summary-refresh', st => {
      const el = $('#mvRefresh');
      if (el) el.textContent = st.running ? 'Updating move ratings… ' + st.done + ' of ' + st.total : '';
      const btn = $('[data-act=recalc]');
      if (btn) btn.disabled = st.running;
    });
    bus.on('settings', k => { if (k === 'me' && !$('#vStats').hidden) draw(); });
  },
  show() { draw(); },
};

// the period as [from, to) in ms; one day is a day where you are, midnight to midnight
function span() {
  const today = dayKey(Date.now());
  if (F.period === 'today') return [dayStart(today), Infinity];
  if (F.period === 'yest') return [dayStart(dayKey(dayStart(today) - 1)), dayStart(today)];
  if (F.period === 'day') return ymd.test(F.day) ? [dayStart(F.day), nextDay(F.day)] : [0, Infinity];
  if (F.period === 'month') return /^\d{4}-\d\d$/.test(F.month) ? [dayStart(F.month + '-01'), nextMonth(F.month)] : [0, Infinity];
  if (F.period === 'range') {
    let a = ymd.test(F.from) ? F.from : '', b = ymd.test(F.to) ? F.to : '';
    if (a && b && a > b) [a, b] = [b, a];
    return [a ? dayStart(a) : 0, b ? nextDay(b) : Infinity];
  }
  return +F.period ? [Date.now() - +F.period * 864e5, Infinity] : [-Infinity, Infinity];
}
const oneDay = () => F.period === 'today' || F.period === 'yest' || (F.period === 'day' && /^\d{4}-\d\d-\d\d$/.test(F.day));
function gather() {
  const [from, to] = span();
  const out = [];
  for (const r of getGames()) {
    const c = meColor(r.white, r.black); if (!c) continue;
    const myName = c === 'w' ? r.white : r.black;
    if (F.acct && myName.toLowerCase() !== F.acct.toLowerCase()) continue;
    if (F.speed && r.speed !== F.speed) continue;
    const t = gameTime(r); if (t < from || t >= to) continue;
    out.push({ r, c, o: outcome(r, c), t, me: c === 'w' ? r.welo : r.belo, opp: c === 'w' ? r.belo : r.welo, s: r.sum, oc: c === 'w' ? 'b' : 'w' });
  }
  return out.sort((a, b) => a.t - b.t || (a.r.time || '').localeCompare(b.r.time || ''));
}

// the inputs for a custom period: a day, a month that has games, or a from-to range
function periodInputs(games) {
  const today = dayKey(Date.now());
  if (F.period === 'day') return '<label>Day<input type="date" data-f="day" value="' + esc(F.day) + '" max="' + today + '"></label>';
  if (F.period === 'range') return '<label>From<input type="date" data-f="from" value="' + esc(F.from) + '" max="' + today + '"></label><label>To<input type="date" data-f="to" value="' + esc(F.to) + '" max="' + today + '"></label>';
  if (F.period !== 'month') return '';
  const n = {};
  for (const r of games) if (meColor(r.white, r.black)) { const k = dayKey(gameTime(r)).slice(0, 7); n[k] = (n[k] || 0) + 1; }
  const ms = Object.keys(n).sort().reverse();
  if (!F.month || !n[F.month]) F.month = ms[0] || today.slice(0, 7);
  return '<label>Month<select data-f="month">' + (ms.length ? ms : [F.month]).map(k => '<option value="' + k + '"' + (F.month === k ? ' selected' : '') + '>' + esc(monthName(k)) + (n[k] ? ' (' + plural(n[k], 'game') + ')' : '') + '</option>').join('') + '</select></label>';
}

// quiet: a background update. The page keeps its height and scroll position, and the open lists keep
// showing until their new contents are ready, so nothing jumps.
function draw(quiet) {
  const box = $('#statsBody'), games = getGames(), y = scrollY;
  const keep = quiet ? { mv: ($('#mvList') || {}).innerHTML || '', mk: ($('#mkList') || {}).innerHTML || '' } : null;
  if (quiet) box.style.minHeight = box.offsetHeight + 'px';
  const accts = [...new Set(games.map(r => meColor(r.white, r.black) === 'w' ? r.white : meColor(r.white, r.black) === 'b' ? r.black : null).filter(Boolean))];
  $('#stF').innerHTML = '<label>Account<select data-f="acct"><option value="">All my accounts</option>' + accts.map(a => '<option' + (F.acct === a ? ' selected' : '') + '>' + esc(a) + '</option>').join('') + '</select></label>' +
    '<label>Time control<select data-f="speed"><option value="">All</option>' + [...SPEEDS, 'other'].map(s => '<option value="' + s + '"' + (F.speed === s ? ' selected' : '') + '>' + SPN(s) + '</option>').join('') + '</select></label>' +
    '<div class="pctl"><span class="pl">Period</span><div class="seg per" role="group" aria-label="Period">' + QUICK.map(([v, n]) => '<button type="button" data-per="' + v + '" aria-pressed="' + (F.period === v) + '">' + n + '</button>').join('') +
    '<select data-f="period" aria-label="More periods" class="' + (QUICK.some(q => q[0] === F.period) ? '' : 'on') + '"><option value="">More…</option>' + MORE.map(([v, n]) => '<option value="' + v + '"' + (F.period === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div></div>' +
    periodInputs(games);
  if (!S.me.length) {
    box.innerHTML = '<div class="empty card"><p><b>Which games are yours?</b></p><p class="mu">Stats are about your play, so the app needs your username on chess.com or lichess. Games you import with “This is me” ticked set it automatically.</p><p class="fr"><input type="text" id="stMe" placeholder="Your username" autocomplete="off" spellcheck="false" aria-label="Your username"><button type="button" class="pri" data-act="me">Save</button></p></div>';
    data = null; return;
  }
  const G = gather();
  if (!G.length && oneDay()) { box.innerHTML = '<div class="empty card"><p><b>No games ' + (F.period === 'today' ? 'today' : F.period === 'yest' ? 'yesterday' : 'on ' + esc(dayName(F.day))) + (F.acct || F.speed ? ' that match these filters' : '') + '.</b></p><p class="mu">' + (F.period === 'today' && S.watchOn ? 'New games from ' + esc(S.watchUser) + ' on ' + esc(S.watchSite) + ' appear here a few minutes after they end.' : 'Games you import show up under the day they were played.') + '</p></div>'; data = null; return; }
  if (!G.length) { box.innerHTML = '<div class="empty card"><p><b>No games to count yet.</b></p><p class="mu">' + (games.length ? 'None of your saved games match these filters, or none were played by ' + esc(S.me.join(', ')) + '.' : 'Import your games to see your stats.') + '</p><p><button type="button" class="pri" data-act="import">Import games</button></p></div>'; data = null; return; }
  const A = G.filter(g => g.s);
  const wdl = { w: 0, d: 0, l: 0 }; for (const g of G) if (g.o) wdl[g.o]++;
  const mainSpeed = F.speed || Object.entries(G.reduce((m, g) => (m[g.r.speed] = (m[g.r.speed] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1])[0][0];
  const rs = G.filter(g => g.r.speed === mainSpeed && g.me), r0 = rs.length ? rs[0].me : null;
  // a game's PGN has the rating you started it with, so the rating after the period is the one your next game starts with
  const last = rs[rs.length - 1], after = last && getGames().map(r => ({ r, c: meColor(r.white, r.black) })).filter(({ r, c }) => c && r.speed === mainSpeed && (!F.acct || (c === 'w' ? r.white : r.black).toLowerCase() === F.acct.toLowerCase()) && gameTime(r) > last.t)
    .sort((a, b) => gameTime(a.r) - gameTime(b.r))[0];
  const r1 = last ? (after ? +(after.c === 'w' ? after.r.welo : after.r.belo) || last.me : last.me) : null;
  const since = oneDay() ? (F.period === 'today' ? ' since yesterday' : ' since the day before') : rs.length ? ' since ' + esc(niceDate(rs[0].r.date)) : '';
  const accs = A.map(g => g.s.acc && g.s.acc[g.c]).filter(v => v != null), bl = A.map(g => (g.s.cnt[g.c].blunder || 0)), mi = A.map(g => (g.s.cnt[g.c].mistake || 0) + (g.s.cnt[g.c].miss || 0));
  const cpl = A.map(g => g.s.acpl && g.s.acpl[g.c]).filter(v => v != null);
  const tile = (l, v, sub) => '<div class="tile"><div class="tl">' + l + '</div><div class="tv">' + v + '</div><div class="ts">' + sub + '</div></div>';
  const tot = { w: {}, me: {} }; for (const g of A) for (const [k, v] of Object.entries(g.s.cnt[g.c] || {})) tot.me[k] = (tot.me[k] || 0) + v;
  for (const g of A) for (const [k, v] of Object.entries(g.s.cnt[g.oc] || {})) tot.w[k] = (tot.w[k] || 0) + v;
  data = { G, A, tot };
  // your biggest leak: the cause behind most of your mistakes, misses and blunders (positional ones only if nothing else)
  const lk = {}; for (const g of A) for (const b of (g.s.bad || [])) if (b.f && b.f.split(' ')[1] === g.c && b.code && b.c !== 'inaccuracy') lk[b.code] = (lk[b.code] || 0) + 1;
  const leak = Object.entries(lk).sort((a, b) => (a[0] === 'positional') - (b[0] === 'positional') || b[1] - a[1])[0];
  let h = '<div class="tiles">' +
    (leak ? '<button type="button" class="tile tbtn leak" data-leak="' + esc(leak[0]) + '"><div class="tl">Your biggest leak</div><div class="tv tvs">' + esc(TAGS[leak[0]] || 'Other') + '</div><div class="ts">' + plural(leak[1], 'time') + ' · <u>practise these</u></div></button>' : '') +
    tile('Games', G.length, '<span class="wdl">' + ['w', 'd', 'l'].filter(k => wdl[k]).map(k => '<i style="flex:' + wdl[k] + ';background:' + WDL[k] + '" title="' + WDLN[k] + ' ' + wdl[k] + '"></i>').join('') + '</span>' + wdl.w + ' won · ' + wdl.d + ' drawn · ' + wdl.l + ' lost') +
    tile(mainSpeed === 'other' ? 'Rating' : cap(mainSpeed) + ' rating', r1 ?? '–', r1 != null && (rs.length > 1 || r1 !== r0) ? '<span class="' + (r1 >= r0 ? 'rup' : 'rdn') + '">' + (r1 > r0 ? '▲ +' : r1 < r0 ? '▼ ' : '± ') + (r1 - r0) + '</span>' + since : 'from ' + plural(rs.length, 'game')) +
    tile('Accuracy', fx(avg(accs)), A.length ? 'average of ' + plural(A.length, 'analysed game') : 'analyse games to see this') +
    tile('Blunders per game', fx(avg(bl), 2), A.length ? fx(avg(mi), 2) + ' mistakes and misses per game' : '–') +
    tile('Pawns lost per move', fx(avg(cpl) == null ? null : avg(cpl) / 100, 2), 'how much each move gave away on average; lower is better') +
    '</div>';
  if (oneDay()) h += dayCard(G, wdl);   // the day's games, under its numbers
  const refSt = refreshStatus();
  if (A.length) h += '<section class="card" id="mvTot"><div class="sc-hd"><h3>Your move totals</h3><button type="button" class="sm" data-act="recalc"' + (refSt.running ? ' disabled' : '') + '>Recalculate</button></div><p class="mu sm">Every rated move you played in ' + plural(A.length, 'analysed game') + '. Click a rating to see those moves. <span id="mvRefresh">' + (refSt.running ? 'Updating move ratings… ' + refSt.done + ' of ' + refSt.total : '') + '</span></p><div class="mt" role="group" aria-label="Move ratings">' +
    ORD.map(k => '<button type="button" data-mv="' + k + '" aria-pressed="' + (MV.c === k) + '" style="--c:' + CL[k].c + '" title="Opponents: ' + (tot.w[k] || 0) + '"><span class="bg" style="--c:' + CL[k].c + ';--t:' + CL[k].t + '">' + CL[k].s + '</span>' + CL[k].n + ' <b class="n">' + (tot.me[k] || 0).toLocaleString() + '</b></button>').join('') +
    '</div><div id="mvList"></div></section>';
  if (A.length) h += '<section class="card" id="mkSec"><div class="sc-hd"><h3>Your mistakes to learn from</h3></div><p class="mu sm">The position before each mistake, newest first. Red is what you played, green is what the engine wanted. Click one to review it, or practise them as puzzles: find the better move, then go on to the next.</p><div class="mkf" id="mkF"></div><div id="mkList"></div></section>';
  if (A.length < G.length) h += '<p class="note card">' + plural(G.length - A.length, 'game') + ' in this view ' + (G.length - A.length === 1 ? 'is' : 'are') + ' not analysed, so move-by-move stats use ' + plural(A.length, 'game') + '. <a href="#library">Analyse more in the library</a>.</p>';
  const card = (id, title, sub, legend, wide) => '<section class="card sc' + (wide ? ' wide' : '') + '" data-ch="' + id + '"><div class="sc-hd"><h3>' + title + '</h3><button type="button" class="tbl sm" aria-pressed="false">Table</button></div>' + (sub ? '<p class="mu sm">' + sub + '</p>' : '') + (legend || '') + '<div class="chart"></div><div class="tbw" hidden></div></section>';
  const leg = items => '<div class="leg">' + items.map(([n, c, line]) => '<span><i class="' + (line ? 'ln' : '') + '" style="background:' + c + '"></i>' + esc(n) + '</span>').join('') + '</div>';
  const speeds = speedsIn(G);
  h += '<div class="sgrid">' +
    card('rating', 'Rating over time', 'Your rating after each game', speeds.length > 1 ? leg(speeds.map(s => [SPN(s), SER[s], 1])) : '', 1) +
    (A.length ? card('acc', 'Accuracy over time', 'Rolling average of the last 10 analysed games', leg([['You', YOU, 1], ['Opponents', OPP, 1]]), 1) : '') +
    (A.length ? card('cls', 'Move ratings per game', 'Average number of each rating in your games') : '') +
    (A.length ? card('tags', 'Why your mistakes happen', 'Inaccuracies, mistakes, misses and blunders by cause') : '') +
    card('color', 'Results by colour', '', leg([['Won', WDL.w], ['Drawn', WDL.d], ['Lost', WDL.l]])) +
    card('speed', 'Results by time control', '', leg([['Won', WDL.w], ['Drawn', WDL.d], ['Lost', WDL.l]])) +
    card('open', 'Your openings', 'Most played, with results and accuracy', leg([['Won', WDL.w], ['Drawn', WDL.d], ['Lost', WDL.l]]), 1) +
    (A.length ? card('phase', 'Accuracy by phase', '', leg([['You', YOU], ['Opponents', OPP]])) : '') +
    (A.length ? card('conv', 'Winning and saving positions', 'From the engine’s evaluation during each game') : '') +
    (A.some(g => g.s.time) ? card('time', 'Time trouble', 'Mistakes, misses and blunders per 100 clocked moves') : '') +
    '</div>';
  if (A.length) h += causesCard(A);
  box.innerHTML = h;
  tight(box);
  charts();
  if (keep) { const a = $('#mvList'), b = $('#mkList'); if (a) a.innerHTML = keep.mv; if (b) b.innerHTML = keep.mk; }
  if (A.length) drawMk();
  const done = MV.c ? moveList(quiet) : null;
  warmIndex();
  if (quiet) { scrollTo(0, y); Promise.resolve(done).then(() => { box.style.minHeight = ''; scrollTo(0, y); }); }
}

// One day at a glance: how many you won, drew and lost, and each game in order.
function dayCard(G, wdl) {
  const key = dayKey(G[0].t), n = G.length, score = (wdl.w + wdl.d / 2) / n;
  const big = (k, label) => '<div class="dn ' + k + (wdl[k] ? '' : ' z') + '"><b>' + wdl[k] + '</b><span>' + label + '</span></div>';
  const rows = [...G].reverse().map(g => {
    const acc = g.s && g.s.acc && g.s.acc[g.c] != null ? g.s.acc[g.c].toFixed(1) : '–', opp = g.c === 'w' ? g.r.black : g.r.white;
    return '<button type="button" class="dg" data-open="' + esc(g.r.id) + '"><span class="mu">' + (/^\d\d:\d\d/.test(g.r.time || '') ? clock(g.t) : '') + '</span><span class="av ' + g.c + '" title="You had ' + (g.c === 'w' ? 'White' : 'Black') + '"></span><span class="op">vs ' + esc(opp) + (g.opp ? ' <span class="mu">' + g.opp + '</span>' : '') + '</span>' +
      (g.o ? '<span class="res ' + g.o + '">' + { w: 'Won', l: 'Lost', d: 'Draw' }[g.o] + '</span>' : '<span class="res">' + esc(g.r.result || '*') + '</span>') + '<span class="num">' + acc + '</span></button>';
  }).join('');
  return '<section class="card day"><div class="sc-hd"><h3>' + esc(dayName(key)) + '</h3><span class="mu sm">' + plural(n, 'game') + ' · you scored ' + Math.round(score * 100) + '%</span></div>' +
    '<div class="dns">' + big('w', 'won') + big('d', 'drawn') + big('l', 'lost') + '</div>' +
    '<div class="dgl"><div class="dg dh"><span>Time</span><span></span><span>Opponent</span><span>Result</span><span class="num">Accuracy</span></div>' + rows + '</div></section>';
}

// a percentage too wide for its slice of a bar is left out (the bar's tooltip still has it)
function tight(el) { for (const i of el.querySelectorAll('.stk i')) i.classList.toggle('tight', i.scrollWidth > i.clientWidth + 1); }
function charts() {
  const { G, A } = data;
  for (const sec of $$('#statsBody .sc')) {
    const id = sec.dataset.ch, box = sec.querySelector('.chart'), tb = sec.querySelector('.tbw');
    const r = (CH[id] || (() => null))(G, A, box.clientWidth || 600);
    if (!r) continue;
    box.innerHTML = r.html; tb.innerHTML = '<table>' + r.table + '</table>'; tight(box);
    if (r.hover) r.hover(box);
  }
}

/* ---------- charts ---------- */
function niceTicks(lo, hi, n = 4) {
  if (lo === hi) { lo -= 10; hi += 10; }
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) || raw;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
  for (let v = a; v <= b + step / 2; v += step) t.push(+v.toFixed(6));
  return t;
}
// date ticks: days for a short span, otherwise the first of each month (with the year when the span crosses one)
function timeTicks(x0, x1, maxN) {
  const day = 864e5, out = [];
  if (x1 - x0 <= 2 * day) {   // one or two days: hours, as the clock shows them where you are
    const hr = 36e5, step = [1, 2, 3, 4, 6, 12].find(k => (x1 - x0) / (k * hr) <= maxN) * hr || 12 * hr;
    for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) out.push([t, clock(t)]);
    return out;
  }
  if (x1 - x0 <= 60 * day) {
    const step = Math.max(1, Math.ceil((x1 - x0) / day / maxN)) * day;
    for (let t = Math.ceil(x0 / day) * day; t <= x1; t += step) { const d = new Date(t); out.push([t, d.getUTCDate() + ' ' + MON[d.getUTCMonth()]]); }
    return out;
  }
  const a = new Date(x0), b = new Date(x1), months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  const stepM = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200, 2400].find(k => months / k <= maxN) || 2400, multi = a.getUTCFullYear() !== b.getUTCFullYear();
  // spans of years (say an old famous game among recent ones): ticks on round years, labelled by year
  if (stepM >= 12) {
    const sy = stepM / 12;
    for (let y = Math.ceil((a.getUTCFullYear() + 1) / sy) * sy; ; y += sy) { const t = Date.UTC(y, 0, 1); if (t > x1) break; out.push([t, String(y)]); }
    if (out.length) return out;
  }
  for (let m = a.getUTCMonth() + 1; ; m += stepM) {
    const t = Date.UTC(a.getUTCFullYear(), m, 1); if (t > x1) break;
    const d = new Date(t); out.push([t, MON[d.getUTCMonth()] + (multi && (d.getUTCMonth() < stepM || !out.length) ? ' ' + d.getUTCFullYear() : '')]);
  }
  return out;
}
function lineChart(w, series, { h = 230, yFmt = v => Math.round(v), yLo, yHi } = {}) {
  const pts = series.flatMap(s => s.pts); if (!pts.length) return null;
  const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
  const ys = pts.map(p => p[1]), ticks = niceTicks(yLo ?? Math.min(...ys), yHi ?? Math.max(...ys));
  const y0 = ticks[0], y1 = ticks[ticks.length - 1], P = { l: 44, r: series.length > 1 ? 74 : 16, t: 10, b: 26 };
  const X = t => P.l + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (w - P.l - P.r), Y = v => P.t + (1 - (v - y0) / (y1 - y0 || 1)) * (h - P.t - P.b);
  let s = '';
  for (const t of ticks) s += '<line x1="' + P.l + '" x2="' + (w - P.r) + '" y1="' + Y(t).toFixed(1) + '" y2="' + Y(t).toFixed(1) + '" class="' + (t === y0 ? 'ax' : 'gl') + '"/><text x="' + (P.l - 8) + '" y="' + (Y(t) + 4).toFixed(1) + '" class="tk" text-anchor="end">' + yFmt(t) + '</text>';
  if (x1 - x0 < 864e5) s += '<text x="' + X(x0).toFixed(1) + '" y="' + (h - 6) + '" class="tk" text-anchor="middle">' + esc(niceDate(new Date(x0).toISOString().slice(0, 10))) + '</text>';
  else for (const [t, lab] of timeTicks(x0, x1, Math.max(2, Math.floor((w - P.l - P.r) / 80)))) { const x = X(t); s += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + (h - P.b) + '" y2="' + (h - P.b + 4) + '" class="ax"/><text x="' + x.toFixed(1) + '" y="' + (h - 6) + '" class="tk" text-anchor="' + (x < P.l + 24 ? 'start' : x > w - P.r - 24 ? 'end' : 'middle') + '">' + lab + '</text>'; }
  const ends = [];
  for (const se of series) {
    if (!se.pts.length) continue;
    if (se.dots) for (const [x, y] of se.pts) s += '<circle cx="' + X(x).toFixed(1) + '" cy="' + Y(y).toFixed(1) + '" r="2.5" fill="' + se.c + '" opacity=".35"/>';
    if (se.line !== false) s += '<path d="M' + se.pts.map(([x, y]) => X(x).toFixed(1) + ',' + Y(y).toFixed(1)).join('L') + '" fill="none" stroke="' + se.c + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    const [lx, ly] = se.pts[se.pts.length - 1];
    s += '<circle cx="' + X(lx).toFixed(1) + '" cy="' + Y(ly).toFixed(1) + '" r="4" fill="' + se.c + '" class="ring"/>';
    ends.push({ y: Y(ly), n: se.n, x: X(lx) });
  }
  if (series.length > 1) { ends.sort((a, b) => a.y - b.y); const ok = ends.every((e, i) => !i || e.y - ends[i - 1].y >= 14); if (ok) for (const e of ends) s += '<text x="' + (e.x + 8).toFixed(1) + '" y="' + (e.y + 4).toFixed(1) + '" class="dl">' + esc(e.n) + '</text>'; }
  const html = '<svg viewBox="0 0 ' + w + ' ' + h + '" height="' + h + '" role="img">' + s + '<g class="hv"></g></svg><div class="tip" hidden></div>';
  const hover = box => {
    const sv = box.querySelector('svg'), g = sv.querySelector('.hv'), tip = box.querySelector('.tip');
    sv.onpointermove = e => {
      const r = sv.getBoundingClientRect(), mx = (e.clientX - r.left) * w / r.width;
      let best = null; for (const se of series) for (const p of se.pts) { const d = Math.abs(X(p[0]) - mx); if (!best || d < best.d) best = { d, t: p[0] }; }
      if (!best) return;
      const rows = series.map(se => { let q = null; for (const p of se.pts) if (!q || Math.abs(p[0] - best.t) < Math.abs(q[0] - best.t)) q = p; return q && [se, q]; }).filter(Boolean);
      const x = X(best.t);
      g.innerHTML = '<line x1="' + x + '" x2="' + x + '" y1="' + P.t + '" y2="' + (h - P.b) + '" class="cur"/>' + rows.map(([se, q]) => '<circle cx="' + X(q[0]) + '" cy="' + Y(q[1]) + '" r="5" fill="' + se.c + '" class="ring"/>').join('');
      tip.hidden = false; tip.style.left = clamp(x / w * r.width, 80, r.width - 80) + 'px';
      tip.innerHTML = '<b>' + esc(niceDate(new Date(best.t).toISOString().slice(0, 10))) + '</b>' + rows.map(([se, q]) => '<br><i class="sw" style="background:' + se.c + '"></i>' + esc(se.n) + ' ' + yFmt(q[1]) + (q[2] ? ' <span class="mu">' + esc(q[2]) + '</span>' : '')).join('');
    };
    sv.onpointerleave = () => { g.innerHTML = ''; tip.hidden = true; };
  };
  return { html, hover };
}
// horizontal bars as HTML rows: label | bar | value
function hbars(rows, max) {
  max = max || Math.max(...rows.map(r => r.v), 1e-9);
  return '<div class="hb">' + rows.map(r => '<div class="hbr" data-tip="' + esc(r.tip || '') + '"><span class="hbl">' + r.l + '</span><span class="hbt"><i style="width:' + (r.v / max * 100).toFixed(1) + '%;background:' + r.c + '"></i><b>' + r.vl + '</b></span></div>').join('') + '</div><div class="tip" hidden></div>';
}
function wdlBar(o, n) {
  return '<span class="stk" data-tip="' + esc(['w', 'd', 'l'].map(k => WDLN[k] + ' ' + o[k] + ' (' + pct(o[k], n) + '%)').join(' · ')) + '">' + ['w', 'd', 'l'].map(k => o[k] ? '<i style="flex:' + o[k] + ';background:' + WDL[k] + '">' + (pct(o[k], n) >= 14 ? pct(o[k], n) + '%' : '') + '</i>' : '').join('') + '</span>';
}
const tipHover = box => {
  const tip = box.querySelector('.tip');
  box.onpointerover = e => { const r = e.target.closest('[data-tip]'); if (!r || !r.dataset.tip) { tip.hidden = true; return; } const b = box.getBoundingClientRect(), rr = r.getBoundingClientRect(); tip.hidden = false; tip.textContent = r.dataset.tip; tip.style.left = clamp(rr.left - b.left + rr.width / 2, 90, b.width - 90) + 'px'; tip.style.top = (rr.top - b.top) + 'px'; };
  box.onpointerleave = () => { tip.hidden = true; };
};
const roll = (a, n = 10) => a.map((_, i) => avg(a.slice(Math.max(0, i - n + 1), i + 1).filter(v => v != null)));

const CH = {
  rating(G, A, w) {
    const sp = speedsIn(G);
    const series = sp.map(s => ({ n: SPN(s), c: SER[s], pts: G.filter(g => g.r.speed === s && g.me).map(g => [g.t, g.me, (g.o ? WDLN[g.o].toLowerCase() : '') + ' vs ' + (g.opp || '?')]) })).filter(s => s.pts.length);
    if (!series.length) return { html: '<p class="mu">No ratings in these games.</p>', table: '' };
    const r = lineChart(w, series);
    return { html: r.html, hover: r.hover, table: '<tr><th>Time control</th><th>First</th><th>Latest</th><th>Lowest</th><th>Highest</th><th>Games</th></tr>' + series.map(s => { const v = s.pts.map(p => p[1]); return '<tr><td>' + s.n + '</td><td>' + v[0] + '</td><td>' + v[v.length - 1] + '</td><td>' + Math.min(...v) + '</td><td>' + Math.max(...v) + '</td><td>' + v.length + '</td></tr>'; }).join('') };
  },
  acc(G, A, w) {
    const a = A.filter(g => g.s.acc && g.s.acc[g.c] != null);
    if (!a.length) return null;
    const me = roll(a.map(g => g.s.acc[g.c])), op = roll(a.map(g => g.s.acc[g.oc]));
    const opPts = a.map((g, i) => [g.t, op[i]]).filter(p => p[1] != null);
    const ys = [...me, ...opPts.map(p => p[1])];
    const r = lineChart(w, [{ n: 'You', c: YOU, pts: a.map((g, i) => [g.t, me[i]]) }, { n: 'Opponents', c: OPP, pts: opPts }], { yFmt: v => Math.round(v), yLo: Math.max(0, Math.min(...ys) - 5), yHi: Math.min(100, Math.max(...ys) + 5) });
    return { html: r.html, hover: r.hover, table: '<tr><th>Date</th><th>Game</th><th>Your accuracy</th><th>Opponent</th></tr>' + a.slice(-40).reverse().map(g => '<tr><td>' + esc(niceDate(g.r.date)) + '</td><td>' + esc(g.r.white + ' vs ' + g.r.black) + '</td><td>' + fx(g.s.acc[g.c]) + '</td><td>' + fx(g.s.acc[g.oc]) + '</td></tr>').join('') };
  },
  cls(G, A) {
    const rows = ORD.map(c => { const v = avg(A.map(g => g.s.cnt[g.c][c] || 0)), o = avg(A.map(g => g.s.cnt[g.oc][c] || 0)); return { l: '<span class="bg" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '">' + CL[c].s + '</span>' + CL[c].n, v, vl: fx(v), c: CL[c].c, tip: CL[c].n + ': you ' + fx(v) + ' per game, opponents ' + fx(o), o }; });
    return { html: hbars(rows), hover: tipHover, table: '<tr><th>Rating</th><th>You, per game</th><th>Opponents, per game</th></tr>' + rows.map((r, i) => '<tr><td>' + CL[ORD[i]].n + '</td><td>' + fx(r.v, 2) + '</td><td>' + fx(r.o, 2) + '</td></tr>').join('') };
  },
  tags(G, A) {
    const t = {}; for (const g of A) for (const [k, v] of Object.entries(g.s.tags[g.c] || {})) t[k] = (t[k] || 0) + v;
    const tot = Object.values(t).reduce((s, v) => s + v, 0);
    if (!tot) return { html: '<p class="mu">No mistakes found in these games. Nice.</p>', table: '' };
    const rows = Object.entries(t).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ l: esc(TAGS[k] || k), v, vl: v + ' · ' + pct(v, tot) + '%', c: YOU, tip: (TAGS[k] || k) + ': ' + v + ' of ' + tot + ' (' + pct(v, tot) + '%), ' + fx(v / A.length, 2) + ' per game' }));
    return { html: hbars(rows), hover: tipHover, table: '<tr><th>Cause</th><th>Count</th><th>Share</th></tr>' + rows.map(r => '<tr><td>' + r.l + '</td><td>' + r.v + '</td><td>' + pct(r.v, tot) + '%</td></tr>').join('') };
  },
  color(G) { return wdlRows([['w', 'With White'], ['b', 'With Black']].map(([c, n]) => [n, G.filter(g => g.c === c)])); },
  speed(G) { return wdlRows(SPEEDS.map(s => [cap(s), G.filter(g => g.r.speed === s)]).filter(x => x[1].length)); },
  open(G) {
    const m = new Map();
    for (const g of G) { const n = (g.r.opening || 'Unknown').split(/[:,]/)[0].trim(); if (!m.has(n)) m.set(n, []); m.get(n).push(g); }
    const top = [...m.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8);
    const r = wdlRows(top.map(([n, gs]) => [n, gs]), gs => { const a = gs.filter(g => g.s && g.s.acc).map(g => g.s.acc[g.c]).filter(v => v != null); return a.length ? fx(avg(a)) : '–'; });
    return r;
  },
  phase(G, A) {
    const rows = ['Opening', 'Middlegame', 'Endgame'].map((p, i) => { const me = avg(A.map(g => g.s.ph && g.s.ph[g.c][i]).filter(v => v != null)), op = avg(A.map(g => g.s.ph && g.s.ph[g.oc][i]).filter(v => v != null)); return { p, me, op }; });
    const html = '<div class="hb">' + rows.map(r => '<div class="hbr dbl" data-tip="' + esc(r.p + ': you ' + fx(r.me) + ', opponents ' + fx(r.op)) + '"><span class="hbl">' + r.p + '</span><span class="hbt2"><span class="hbt"><i style="width:' + (r.me || 0) + '%;background:' + YOU + '"></i><b>' + fx(r.me) + '</b></span><span class="hbt"><i style="width:' + (r.op || 0) + '%;background:' + OPP + '"></i><b>' + fx(r.op) + '</b></span></span></div>').join('') + '</div><div class="tip" hidden></div>';
    return { html, hover: tipHover, table: '<tr><th>Phase</th><th>You</th><th>Opponents</th></tr>' + rows.map(r => '<tr><td>' + r.p + '</td><td>' + fx(r.me) + '</td><td>' + fx(r.op) + '</td></tr>').join('') };
  },
  conv(G, A) {
    const up = A.filter(g => g.s.adv && g.s.adv[g.c] >= 300), dn = A.filter(g => g.s.adv && g.s.adv[g.oc] >= 300);
    const upW = up.filter(g => g.o === 'w').length, dnS = dn.filter(g => g.o !== 'l').length;
    const blk = (n, k, tot, lab, sub) => '<div class="cv"><div class="cvn">' + (tot ? pct(k, tot) + '%' : '–') + '</div><div><b>' + lab + '</b><br><span class="mu">' + sub + '</span></div></div>';
    return { html: blk(0, upW, up.length, 'Converted', up.length ? 'You won ' + upW + ' of the ' + plural(up.length, 'game') + ' where you were +3 or better' : 'No games yet where you were +3 or better') + blk(0, dnS, dn.length, 'Saved', dn.length ? 'You drew or won ' + dnS + ' of the ' + plural(dn.length, 'game') + ' where you were −3 or worse' : 'No games yet where you were −3 or worse'),
      table: '<tr><th></th><th>Games</th><th>Result</th></tr><tr><td>You were +3 or better</td><td>' + up.length + '</td><td>' + upW + ' won</td></tr><tr><td>You were −3 or worse</td><td>' + dn.length + '</td><td>' + dnS + ' drawn or won</td></tr>' };
  },
  time(G, A) {
    let low = 0, lowBad = 0, moves = 0, bad = 0, thr = new Set();
    for (const g of A) { const t = g.s.time; if (!t || !t[g.c].n) continue; thr.add(t.thr); low += t[g.c].low; lowBad += t[g.c].lowBad; moves += t[g.c].n; bad += (g.s.cnt[g.c].mistake || 0) + (g.s.cnt[g.c].blunder || 0) + (g.s.cnt[g.c].miss || 0); }
    const a = low ? lowBad / low * 100 : null, b = moves - low ? (bad - lowBad) / (moves - low) * 100 : null, lt = thr.size === 1 ? [...thr][0] + 's' : 'little time';
    const rows = [{ l: 'With under ' + lt + ' left', v: a || 0, vl: fx(a), c: OPP, tip: lowBad + ' mistakes, misses and blunders in ' + low + ' moves' }, { l: 'With more time', v: b || 0, vl: fx(b), c: YOU, tip: (bad - lowBad) + ' mistakes, misses and blunders in ' + (moves - low) + ' moves' }];
    if (!low) return { html: '<p class="mu">You never got below ' + lt + ' on the clock in these games, so there is nothing to compare yet. In them you made ' + fx(b) + ' mistakes, misses and blunders per 100 clocked moves.</p>', table: '<tr><th></th><th>Moves</th><th>Mistakes, misses and blunders</th><th>Per 100 moves</th></tr><tr><td>All moves</td><td>' + moves + '</td><td>' + bad + '</td><td>' + fx(b) + '</td></tr>' };
    return { html: hbars(rows) + (a != null && b != null && a > b * 1.5 ? '<p class="mu sm">You make ' + fx(a / b) + '× as many mistakes when short of time.</p>' : ''), hover: tipHover, table: '<tr><th></th><th>Moves</th><th>Mistakes, misses and blunders</th><th>Per 100 moves</th></tr><tr><td>Under ' + lt + '</td><td>' + low + '</td><td>' + lowBad + '</td><td>' + fx(a) + '</td></tr><tr><td>More time</td><td>' + (moves - low) + '</td><td>' + (bad - lowBad) + '</td><td>' + fx(b) + '</td></tr>' };
  },
};
function wdlRows(groups, extra) {
  const rows = groups.map(([n, gs]) => { const o = { w: 0, d: 0, l: 0 }; for (const g of gs) if (g.o) o[g.o]++; return { n, gs, o, t: o.w + o.d + o.l }; });
  const html = '<div class="wr' + (extra ? ' x' : '') + '"><span class="mu sm">Group</span><span class="mu sm num">Games</span><span class="mu sm">Results</span>' + (extra ? '<span class="mu sm num">Acc.</span>' : '') +
    rows.map(r => '<span class="wn" title="' + esc(r.n) + '">' + esc(r.n) + '</span><span class="num">' + r.gs.length + '</span>' + wdlBar(r.o, r.t) + (extra ? '<span class="num">' + extra(r.gs) + '</span>' : '')).join('') + '</div><div class="tip" hidden></div>';
  return { html, hover: tipHover, table: '<tr><th></th><th>Games</th><th>Won</th><th>Drawn</th><th>Lost</th>' + (extra ? '<th>Accuracy</th>' : '') + '</tr>' + rows.map(r => '<tr><td>' + esc(r.n) + '</td><td>' + r.gs.length + '</td><td>' + r.o.w + '</td><td>' + r.o.d + '</td><td>' + r.o.l + '</td>' + (extra ? '<td>' + extra(r.gs) + '</td>' : '') + '</tr>').join('') };
}

/* ---------- the moves behind a total ---------- */
// The saved summary keeps counts, not positions, so the games are rated again from their saved engine
// results (no new analysis), newest first, only until enough moves are found to show.
// 'brilliant move' / 'brilliant moves', 'inaccuracy' / 'inaccuracies'
const PL = { inaccuracy: 'inaccuracies', mistake: 'mistakes', miss: 'misses', blunder: 'blunders' };
const noun = (c, many) => BAD[c] ? (many ? PL[c] : c) : CL[c].n.toLowerCase() + (many ? ' moves' : ' move');
// Finding every move of one rating means re-reading each game, so each game's rated moves are worked out
// once (in the background as soon as Stats opens) and kept while the app is open.
const IDX = new Map();
const idxKey = r => r.id + '|' + (r.analysedAt || 0) + '|' + (r.depth || '') + '|' + (r.sum?.v || 0);
function indexOf(r) {
  const key = idxKey(r); let v = IDX.get(key);
  if (v) return v;
  v = [];
  try {
    const g = parseGame(r.pgn); g.an = unpack(r.an, g.fens.length); reviewGame(g);
    g.cls.forEach((k, j) => { if (k) v.push({ c: k, side: g.moves[j].color, f: g.fens[j], u: g.moves[j].uci, b: (g.an[j] && g.an[j][1] || '').split(' ')[0], k: j }); });
  } catch (e) { /* unreadable game */ }
  IDX.set(key, v); return v;
}
let idxRun = 0;
// work through the games newest first, a little at a time, so the page stays smooth
function warmIndex() {
  if (!data) return;
  const run = ++idxRun, todo = data.A.slice().reverse().map(g => g.r).filter(r => !IDX.has(idxKey(r)) && (r.sum.v || 0) >= SUMMARY_VERSION);
  const step = dl => {
    if (run !== idxRun) return;
    const t0 = performance.now();
    while (todo.length && (dl ? dl.timeRemaining() > 2 : performance.now() - t0 < 8)) indexOf(todo.shift());
    if (todo.length) idle(step);
  };
  idle(step);
}
const idle = f => window.requestIdleCallback ? requestIdleCallback(f, { timeout: 400 }) : setTimeout(() => f(null), 16);

async function moveList(quiet) {
  const box = $('#mvList'); if (!box || !data) return;
  const c = MV.c, want = MV.shown, run = ++MV.run;
  if (!c) { box.innerHTML = ''; return; }
  const total = data.tot.me[c] || 0;
  if (!total) { box.innerHTML = '<p class="mu">No ' + noun(c, true) + ' in these games yet.</p>'; return; }
  const items = [], games = data.A.filter(g => (g.s.cnt[g.c] || {})[c]).reverse();
  let t0 = performance.now(), slow = false;
  for (let i = 0; i < games.length && items.length < want; i++) {
    const { r, c: side } = games[i];
    for (const m of indexOf(r)) if (m.c === c && m.side === side) items.push({ r, side, f: m.f, u: m.u, b: m.b, k: m.k });
    // only games not worked out yet take time: show that, and let the page breathe
    if (performance.now() - t0 > 40) {
      if (!slow && !quiet) { slow = true; box.innerHTML = '<p class="mu sm">Finding them…</p>'; }
      await new Promise(res => setTimeout(res)); if (run !== MV.run) return; t0 = performance.now();
    }
  }
  if (run !== MV.run) return;
  const bad = !!BAD[c], shown = items.slice(0, want);
  box.innerHTML = '<p class="mu sm">' + (total === 1 ? 'Your only ' + noun(c) + '.' : 'Newest first: ' + shown.length + ' of ' + total.toLocaleString() + '.') + (bad ? ' Red is what you played, green is what the engine wanted.' : '') + ' Click one to review it.</p>' +
    '<div class="gal">' + shown.map(m => tileHtml(m.r, m.side, m.k, m.f, m.u, bad ? m.b : '', c, !bad)).join('') + '</div>' +
    (shown.length < total && items.length >= want ? '<p><button type="button" id="mvMore">Show more</button></p>' : '');
}

/* ---------- one position as a tile: small board, the move, its rating, the better move, the game ---------- */
function tileHtml(r, side, k, f, u, best, c, good) {
  const b = best && best !== u ? best : '';
  return '<button type="button" class="gi" data-id="' + esc(r.id) + '" data-k="' + k + '">' + mini(f, side, u, b, good) +
    '<span class="gt"><span class="g1"><b>' + esc(numSan(f, sanOf(f, u))) + '</b><span class="bg" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '" title="' + CL[c].n + '">' + CL[c].s + '</span>' + (b ? '<span class="mu">best ' + esc(sanOf(f, b)) + '</span>' : '') + '</span>' +
    '<span class="mu">' + esc(niceDate(r.date)) + ' vs ' + esc(side === 'w' ? r.black : r.white) + '</span></span></button>';
}

/* ---------- your mistakes, all of them, to review or practise ---------- */
// From each analysed game's saved summary (its biggest mistakes, for both players), yours only.
const mkType = c => MK.type === 'all' ? !!KEY[c] : MK.type === 'bm' ? c === 'blunder' || c === 'miss' : c === MK.type;
function mkItems(cause = MK.cause) {
  const out = [];
  for (const g of [...data.A].reverse()) {
    const its = (g.s.bad || []).filter(b => b.f && b.f.split(' ')[1] === g.c && mkType(b.c) && (!cause || b.code === cause)).sort((a, b) => a.k - b.k);
    for (const b of its) out.push({ g, b });
  }
  return out;
}
function drawMk() {
  const fb = $('#mkF'), box = $('#mkList'); if (!fb || !box || !data) return;
  const all = mkItems(''), by = {}; for (const { b } of all) by[b.code] = (by[b.code] || 0) + 1;
  if (MK.cause && !by[MK.cause]) MK.cause = '';
  const items = MK.cause ? all.filter(({ b }) => b.code === MK.cause) : all, shown = items.slice(0, MK.shown);
  fb.innerHTML = '<label>Show<select data-mk="type">' + MKT.map(([v, n]) => '<option value="' + v + '"' + (MK.type === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label>Cause<select data-mk="cause"><option value="">Any cause (' + all.length + ')</option>' + Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => '<option value="' + esc(k) + '"' + (MK.cause === k ? ' selected' : '') + '>' + esc(TAGS[k] || 'Other') + ' (' + n + ')</option>').join('') + '</select></label>' +
    (items.length ? '<button type="button" class="pri" data-pz="0">Practise ' + (items.length === 1 ? 'it' : 'these ' + items.length) + ' as puzzles</button>' : '');
  if (!items.length) { box.innerHTML = '<p class="mu">None in these games. Nice.</p>'; return; }
  box.innerHTML = '<p class="mu sm">' + (items.length > shown.length ? 'Newest first: ' + shown.length + ' of ' + items.length.toLocaleString() + '.' : plural(items.length, 'position') + ', newest first.') + '</p>' +
    '<div class="gal">' + shown.map(({ g, b }, i) => '<div class="gw">' + tileHtml(g.r, g.c, b.k, b.f, b.u, b.b, b.c) + '<button type="button" class="sm gpr" data-pz="' + i + '">Practise</button></div>').join('') + '</div>' +
    (items.length > shown.length ? '<p><button type="button" id="mkMore">Show more</button></p>' : '');
}
// open item i of the current list as a puzzle; solving or skipping it goes on to the next
function practise(list, i) {
  if (i >= list.length) return;
  const { g, b } = list[i];
  onOpen({ id: g.r.id, ply: b.k, practise: { i, n: list.length, next: i + 1 < list.length ? () => practise(list, i + 1) : null } });
}

/* ---------- what each mistake cause means, with an example from your own games ---------- */
const CAUSES = [
  ['hung', 'Your move left a piece or pawn where your opponent could simply take it, for free or for less than it is worth.', 'You move a knight forward to attack, but it was the only thing guarding your bishop, and the bishop is taken next move.'],
  ['fork-allowed', 'Your move let one enemy piece attack two of yours at once, so you could only save one.', 'Your king and rook both sit a knight’s jump from the same square. Their knight lands there with check, and takes the rook next move.'],
  ['material-allowed', 'Your move let your opponent win material with a short forcing sequence: a pin, a skewer, a discovered attack or taking away a defender.', 'You move the pawn that blocked a bishop’s diagonal, and the bishop now pins your knight to your queen.'],
  ['mate-allowed', 'Your move let your opponent force checkmate.', 'You go after a pawn on the other side of the board, and their rook drops to your back rank for mate because your king has no escape square.'],
  ['mate-missed', 'You had a forced checkmate and played something else.', 'Your queen could go to h7 with your bishop behind it for mate, but you took a pawn instead.'],
  ['capture-missed', 'Your opponent left something you could take for free, or for less than it is worth, and you didn’t take it.', 'They move their bishop and leave a knight undefended; you play a quiet move and they save it.'],
  ['fork-missed', 'You could have attacked two of their pieces at once with one move.', 'A knight move would have checked their king and attacked their queen at the same time.'],
  ['material-missed', 'You had a short forcing sequence that wins material, and missed it.', 'Checking first with your rook would have pulled their king away from defending their queen.'],
  ['positional', 'Nothing was lost straight away; the move just made your position worse. Usually a passive or misplaced piece, lost time, weakened pawns or king, or a better plan left out.', 'Moving the same piece three times in the opening while your opponent develops, or pushing the pawns in front of your castled king.'],
];
function causesCard(A) {
  const ex = {}, n = {};
  for (const g of [...A].reverse()) for (const b of (g.s.bad || [])) if (b.f && b.f.split(' ')[1] === g.c && b.code) { n[b.code] = (n[b.code] || 0) + 1; if (!ex[b.code]) ex[b.code] = { g, b }; }
  // causes you have made come first, most often first, each with your latest example; the rest fold into one line
  const seen = CAUSES.filter(c => n[c[0]]).sort((a, b) => n[b[0]] - n[a[0]]), unseen = CAUSES.filter(c => !n[c[0]]);
  const cx = ([k, what, eg]) => { const e = ex[k];
    return '<div class="cx"><div class="cxt"><h4>' + esc(TAGS[k]) + (n[k] ? ' <span class="mu sm">' + plural(n[k], 'time') + '</span>' : '') + '</h4><p>' + esc(what) + '</p><p class="mu sm"><b>For example:</b> ' + esc(eg) + '</p></div>' +
      (e ? '<div class="cxe">' + tileHtml(e.g.r, e.g.c, e.b.k, e.b.f, e.b.u, e.b.b, e.b.c) + '</div>' : '') + '</div>'; };
  return '<section class="card" id="causes"><div class="sc-hd"><h3>The mistake causes, explained</h3></div><p class="mu sm">How the app decides why a move went wrong, what it looks like over the board, and your most recent one of each. Click an example to review it.</p><div class="cxs">' +
    seen.map(cx).join('') + '</div>' +
    (unseen.length ? '<details class="cxu"><summary>Not in these games: ' + esc(unseen.map(c => TAGS[c[0]]).join(', ')) + '</summary><div class="cxs">' + unseen.map(cx).join('') + '</div></details>' : '') + '</section>';
}
function mini(fen, orient, played, best, good) {
  const xy = sq => { const f = FL.indexOf(sq[0]), r = +sq[1] - 1; return orient === 'w' ? [f, 7 - r] : [7 - f, r]; };
  let h = '<span class="mb">';
  fen.split(' ')[0].split('/').forEach((row, ri) => { let fi = 0; for (const ch of row) { if (/\d/.test(ch)) { fi += +ch; continue; } const t = ch.toLowerCase(), [x, y] = xy(FL[fi] + (8 - ri)); h += '<img alt="" src="' + pieceUrl(S.pieces === 'symbols' ? 'cburnett' : S.pieces, (ch === t ? 'b' : 'w') + t) + '" style="left:' + x * 12.5 + '%;top:' + y * 12.5 + '%">'; fi++; } });
  const ar = (u, c) => { if (!u) return ''; const [a, b] = [xy(u.slice(0, 2)), xy(u.slice(2, 4))]; return '<line x1="' + (a[0] * 10 + 5) + '" y1="' + (a[1] * 10 + 5) + '" x2="' + (b[0] * 10 + 5) + '" y2="' + (b[1] * 10 + 5) + '" stroke="' + c + '" stroke-width="1.6" stroke-linecap="round" marker-end="url(#mh' + c.slice(1) + ')" opacity=".9"/>'; };
  h += '<svg viewBox="0 0 80 80"><defs>' + ['d9433b', '5dbb46'].map(c => '<marker id="mh' + c + '" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto"><path d="M0,0L10,5L0,10z" fill="#' + c + '"/></marker>').join('') + '</defs>' + ar(played, good ? '#5dbb46' : '#d9433b') + ar(best, '#5dbb46') + '</svg></span>';
  return h;
}
function onClick(e) {
  const t = e.target.closest('.tbl');
  if (t) { const sec = t.closest('.sc'), on = t.getAttribute('aria-pressed') !== 'true'; t.setAttribute('aria-pressed', on); t.textContent = on ? 'Chart' : 'Table'; sec.querySelector('.chart').hidden = on; sec.querySelector('.tbw').hidden = !on; return; }
  const gi = e.target.closest('.gi'); if (gi) { onOpen({ id: gi.dataset.id, ply: +gi.dataset.k }); return; }
  const dg = e.target.closest('.dg[data-open]'); if (dg) { onOpen({ id: dg.dataset.open }); return; }
  const lk = e.target.closest('[data-leak]');
  if (lk) { MK.type = 'all'; MK.cause = lk.dataset.leak; MK.shown = 24; drawMk(); $('#mkSec').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  const mv = e.target.closest('[data-mv]');
  if (mv) {
    const k = mv.dataset.mv, fromTile = mv.classList.contains('tbtn');
    MV.c = MV.c === k && !fromTile ? null : k; MV.shown = 24;
    for (const b of $$('#mvTot [data-mv]')) b.setAttribute('aria-pressed', b.dataset.mv === MV.c);
    moveList();
    if (fromTile) $('#mvTot').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (e.target.closest('#mvMore')) { MV.shown += 24; moveList(); return; }
  if (e.target.closest('#mkMore')) { MK.shown += 24; drawMk(); return; }
  const pz = e.target.closest('[data-pz]'); if (pz) { practise(mkItems(), +pz.dataset.pz); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'me') { const v = $('#stMe').value.trim(); if (v) { addMe(v); draw(); } }
  else if (a.dataset.act === 'import') onOpen({ act: 'import' });
  else if (a.dataset.act === 'recalc') { IDX.clear(); library.recalculate(); }
}
