// Stats across saved games: results, rating, accuracy, move ratings, mistake causes, openings, time trouble.
// Chart colours are the validated dark-mode categorical slots (rapid, blitz, bullet, classical/daily) and
// win / draw / loss as two poles with a neutral middle, always shown with labels.
import { $, $$, esc, bus, plural, niceDate, debounce, MON, clamp, gameTime, dayKey, dayStart, nextDay, dayName, clock } from './util.js';
import { S, addMe, meColor } from './settings.js';
import { CL, ORD, BAD, reviewGame } from './classify.js';
import { parseGame } from './pgn.js';
import { unpack } from './store.js';
import { TAGS } from './coach.js';
import { numSan, sanOf, FL } from './chessx.js';
import { pieceUrl } from './board.js';
import { outcome } from './library.js';

const SER = { rapid: '#338ced', blitz: '#e76624', bullet: '#00a888', classical: '#d28e05', daily: '#d28e05' };
const YOU = '#338ced', OPP = '#e76624', WDL = { w: '#0aac23', d: '#8f8a82', l: '#dc3c3d' }, WDLN = { w: 'Won', d: 'Drawn', l: 'Lost' };
const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical', 'daily'];
const F = { acct: '', speed: '', period: '0', day: '' };
const PERIODS = [['today', 'Today'], ['yest', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months'], ['0', 'All time'], ['day', 'A day you pick…']];
let getGames = () => [], onOpen = null, data = null;
const MV = { c: null, shown: 24, run: 0 };   // the move-totals list: which rating is open, how many shown
const fx = (v, d = 1) => v == null || isNaN(v) ? '–' : v.toFixed(d);
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

export const stats = {
  init(o) {
    getGames = o.games; onOpen = o.open;
    $('#vStats').addEventListener('input', e => {
      const k = e.target.dataset.f; if (!k) return;
      F[k] = e.target.value;
      if (k === 'period' && F.period === 'day' && !F.day) F.day = dayKey(Date.now());   // a day you pick starts as today
      draw();
    });
    $('#vStats').addEventListener('click', onClick);
    $('#stF').addEventListener('click', e => { const b = e.target.closest('[data-per]'); if (b) { F.period = b.dataset.per; draw(); } });
    new ResizeObserver(debounce(() => { if (!$('#vStats').hidden && data) charts(); }, 120)).observe($('#vStats'));
    bus.on('library', () => { if (!$('#vStats').hidden) draw(); });
    bus.on('settings', k => { if (k === 'me' && !$('#vStats').hidden) draw(); });
  },
  show() { draw(); },
};

// the period as [from, to) in ms; one day is a day where you are, midnight to midnight
function span() {
  const today = dayKey(Date.now());
  if (F.period === 'today') return [dayStart(today), Infinity];
  if (F.period === 'yest') return [dayStart(dayKey(dayStart(today) - 1)), dayStart(today)];
  if (F.period === 'day') return /^\d{4}-\d\d-\d\d$/.test(F.day) ? [dayStart(F.day), nextDay(F.day)] : [0, Infinity];
  return +F.period ? [Date.now() - +F.period * 864e5, Infinity] : [0, Infinity];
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

function draw() {
  const box = $('#statsBody'), games = getGames();
  const accts = [...new Set(games.map(r => meColor(r.white, r.black) === 'w' ? r.white : meColor(r.white, r.black) === 'b' ? r.black : null).filter(Boolean))];
  $('#stF').innerHTML = '<label>Account<select data-f="acct"><option value="">All my accounts</option>' + accts.map(a => '<option' + (F.acct === a ? ' selected' : '') + '>' + esc(a) + '</option>').join('') + '</select></label>' +
    '<label>Time control<select data-f="speed"><option value="">All</option>' + SPEEDS.map(s => '<option value="' + s + '"' + (F.speed === s ? ' selected' : '') + '>' + cap(s) + '</option>').join('') + '</select></label>' +
    '<div class="seg per" role="group" aria-label="Quick periods">' + [['today', 'Today'], ['yest', 'Yesterday'], ['7', '7 days'], ['0', 'All']].map(([v, n]) => '<button type="button" data-per="' + v + '" aria-pressed="' + (F.period === v) + '">' + n + '</button>').join('') + '</div>' +
    (F.period === 'day' ? '<label>Day<input type="date" data-f="day" value="' + esc(F.day) + '" max="' + dayKey(Date.now()) + '"></label>' : '') +
    '<label>Period<select data-f="period">' + PERIODS.map(([v, n]) => '<option value="' + v + '"' + (F.period === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>';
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
  let h = '<div class="tiles">' +
    (A.length ? '<button type="button" class="tile tbtn" data-mv="brilliant" style="--c:' + CL.brilliant.c + '"><div class="tl"><span class="bg" style="--c:' + CL.brilliant.c + ';--t:' + CL.brilliant.t + '">' + CL.brilliant.s + '</span> Brilliant moves</div><div class="tv">' + (tot.me.brilliant || 0) + '</div><div class="ts">' + plural(tot.me.great || 0, 'great move') + ' · see them all</div></button>' : '') +
    tile('Games', G.length, '<span class="wdl">' + ['w', 'd', 'l'].filter(k => wdl[k]).map(k => '<i style="flex:' + wdl[k] + ';background:' + WDL[k] + '" title="' + WDLN[k] + ' ' + wdl[k] + '"></i>').join('') + '</span>' + wdl.w + ' won · ' + wdl.d + ' drawn · ' + wdl.l + ' lost') +
    tile(cap(mainSpeed) + ' rating', r1 ?? '–', r1 != null && (rs.length > 1 || r1 !== r0) ? '<span class="' + (r1 >= r0 ? 'up' : 'dn') + '">' + (r1 > r0 ? '▲ +' : r1 < r0 ? '▼ ' : '± ') + (r1 - r0) + '</span>' + since : 'from ' + plural(rs.length, 'game')) +
    tile('Accuracy', fx(avg(accs)), A.length ? 'average of ' + plural(A.length, 'analysed game') : 'analyse games to see this') +
    tile('Blunders per game', fx(avg(bl), 2), A.length ? fx(avg(mi), 2) + ' mistakes and misses per game' : '–') +
    tile('Centipawn loss', fx(avg(cpl), 0), 'average per move; lower is better') +
    '</div>';
  if (oneDay()) h += dayCard(G, wdl);   // the day's games, under its numbers
  if (A.length) h += '<section class="card" id="mvTot"><div class="sc-hd"><h3>Your move totals</h3></div><p class="mu sm">Every rated move you played in ' + plural(A.length, 'analysed game') + '. Click a rating to see those moves.</p><div class="mt" role="group" aria-label="Move ratings">' +
    ORD.map(k => '<button type="button" data-mv="' + k + '" aria-pressed="' + (MV.c === k) + '" style="--c:' + CL[k].c + '" title="Opponents: ' + (tot.w[k] || 0) + '"><span class="bg" style="--c:' + CL[k].c + ';--t:' + CL[k].t + '">' + CL[k].s + '</span>' + CL[k].n + ' <b class="n">' + (tot.me[k] || 0).toLocaleString() + '</b></button>').join('') +
    '</div><div id="mvList"></div></section>';
  if (A.length < G.length) h += '<p class="note card">' + plural(G.length - A.length, 'game') + ' in this view ' + (G.length - A.length === 1 ? 'is' : 'are') + ' not analysed, so move-by-move stats use ' + plural(A.length, 'game') + '. <a href="#library">Analyse more in the library</a>.</p>';
  const card = (id, title, sub, legend, wide) => '<section class="card sc' + (wide ? ' wide' : '') + '" data-ch="' + id + '"><div class="sc-hd"><h3>' + title + '</h3><button type="button" class="tbl sm" aria-pressed="false">Table</button></div>' + (sub ? '<p class="mu sm">' + sub + '</p>' : '') + (legend || '') + '<div class="chart"></div><div class="tbw" hidden></div></section>';
  const leg = items => '<div class="leg">' + items.map(([n, c, line]) => '<span><i class="' + (line ? 'ln' : '') + '" style="background:' + c + '"></i>' + esc(n) + '</span>').join('') + '</div>';
  const speeds = SPEEDS.filter(s => G.some(g => g.r.speed === s && g.me)).filter((s, i, a) => !(s === 'daily' && a.includes('classical')));
  h += '<div class="sgrid">' +
    card('rating', 'Rating over time', 'Your rating after each game', speeds.length > 1 ? leg(speeds.map(s => [cap(s), SER[s], 1])) : '', 1) +
    (A.length ? card('acc', 'Accuracy over time', 'Rolling average of the last 10 analysed games', leg([['You', YOU, 1], ['Opponents', OPP, 1]]), 1) : '') +
    (A.length ? card('cls', 'Move ratings per game', 'Average number of each rating in your games') : '') +
    (A.length ? card('tags', 'Why your mistakes happen', 'Inaccuracies, mistakes, misses and blunders by cause') : '') +
    card('color', 'Results by colour', '', leg([['Won', WDL.w], ['Drawn', WDL.d], ['Lost', WDL.l]])) +
    card('speed', 'Results by time control', '', leg([['Won', WDL.w], ['Drawn', WDL.d], ['Lost', WDL.l]])) +
    card('open', 'Your openings', 'Most played, with results and accuracy', leg([['Won', WDL.w], ['Drawn', WDL.d], ['Lost', WDL.l]]), 1) +
    (A.length ? card('phase', 'Accuracy by phase', '', leg([['You', YOU], ['Opponents', OPP]])) : '') +
    (A.length ? card('conv', 'Winning and saving positions', 'From the engine’s evaluation during each game') : '') +
    (A.some(g => g.s.time) ? card('time', 'Time trouble', 'Mistakes and blunders per 100 moves') : '') +
    '</div>';
  if (A.length) h += '<section class="card"><div class="sc-hd"><h3>Your recent blunders and misses</h3></div><p class="mu sm">The position before each one. Red is what was played, green is what the engine wanted. Click one to review it.</p><div class="gal" id="gal"></div></section>';
  box.innerHTML = h;
  charts();
  if (MV.c) moveList();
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

function charts() {
  const { G, A } = data;
  for (const sec of $$('#statsBody .sc')) {
    const id = sec.dataset.ch, box = sec.querySelector('.chart'), tb = sec.querySelector('.tbw');
    const r = (CH[id] || (() => null))(G, A, box.clientWidth || 600);
    if (!r) continue;
    box.innerHTML = r.html; tb.innerHTML = '<table>' + r.table + '</table>';
    if (r.hover) r.hover(box);
  }
  const gal = $('#gal'); if (gal) gal.innerHTML = gallery(A);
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
const roll = (a, n = 10) => a.map((_, i) => { const s = a.slice(Math.max(0, i - n + 1), i + 1); return avg(s); });

const CH = {
  rating(G, A, w) {
    const sp = SPEEDS.filter(s => G.some(g => g.r.speed === s && g.me)).filter((s, i, a) => !(s === 'daily' && a.includes('classical')));
    const series = sp.map(s => ({ n: cap(s), c: SER[s], pts: G.filter(g => g.r.speed === s && g.me).map(g => [g.t, g.me, (g.o ? WDLN[g.o].toLowerCase() : '') + ' vs ' + (g.opp || '?')]) })).filter(s => s.pts.length);
    if (!series.length) return { html: '<p class="mu">No ratings in these games.</p>', table: '' };
    const r = lineChart(w, series);
    return { html: r.html, hover: r.hover, table: '<tr><th>Time control</th><th>First</th><th>Latest</th><th>Lowest</th><th>Highest</th><th>Games</th></tr>' + series.map(s => { const v = s.pts.map(p => p[1]); return '<tr><td>' + s.n + '</td><td>' + v[0] + '</td><td>' + v[v.length - 1] + '</td><td>' + Math.min(...v) + '</td><td>' + Math.max(...v) + '</td><td>' + v.length + '</td></tr>'; }).join('') };
  },
  acc(G, A, w) {
    const a = A.filter(g => g.s.acc && g.s.acc[g.c] != null);
    if (!a.length) return null;
    const me = roll(a.map(g => g.s.acc[g.c])), op = roll(a.map(g => g.s.acc[g.oc] ?? 0));
    const r = lineChart(w, [{ n: 'You', c: YOU, pts: a.map((g, i) => [g.t, me[i]]) }, { n: 'Opponents', c: OPP, pts: a.map((g, i) => [g.t, op[i]]) }], { yFmt: v => Math.round(v), yLo: Math.max(0, Math.min(...me, ...op) - 5), yHi: Math.min(100, Math.max(...me, ...op) + 5) });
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
    for (const g of A) { const t = g.s.time; if (!t) continue; thr.add(t.thr); low += t[g.c].low; lowBad += t[g.c].lowBad; moves += g.s.moves[g.c]; bad += (g.s.cnt[g.c].mistake || 0) + (g.s.cnt[g.c].blunder || 0) + (g.s.cnt[g.c].miss || 0); }
    const a = low ? lowBad / low * 100 : null, b = moves - low ? (bad - lowBad) / (moves - low) * 100 : null, lt = thr.size === 1 ? [...thr][0] + 's' : 'little time';
    const rows = [{ l: 'With under ' + lt + ' left', v: a || 0, vl: fx(a), c: OPP, tip: lowBad + ' mistakes and blunders in ' + low + ' moves' }, { l: 'With more time', v: b || 0, vl: fx(b), c: YOU, tip: (bad - lowBad) + ' mistakes and blunders in ' + (moves - low) + ' moves' }];
    if (!low) return { html: '<p class="mu">You never got below ' + lt + ' on the clock in these games, so there is nothing to compare yet. In them you made ' + fx(b) + ' mistakes and blunders per 100 moves.</p>', table: '<tr><th></th><th>Moves</th><th>Mistakes and blunders</th><th>Per 100 moves</th></tr><tr><td>All moves</td><td>' + moves + '</td><td>' + bad + '</td><td>' + fx(b) + '</td></tr>' };
    return { html: hbars(rows) + (a != null && b != null && a > b * 1.5 ? '<p class="mu sm">You make ' + fx(a / b) + '× as many mistakes when short of time.</p>' : ''), hover: tipHover, table: '<tr><th></th><th>Moves</th><th>Mistakes and blunders</th><th>Per 100 moves</th></tr><tr><td>Under ' + lt + '</td><td>' + low + '</td><td>' + lowBad + '</td><td>' + fx(a) + '</td></tr><tr><td>More time</td><td>' + (moves - low) + '</td><td>' + (bad - lowBad) + '</td><td>' + fx(b) + '</td></tr>' };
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
async function moveList() {
  const box = $('#mvList'); if (!box || !data) return;
  const c = MV.c, want = MV.shown, run = ++MV.run;
  if (!c) { box.innerHTML = ''; return; }
  const total = data.tot.me[c] || 0;
  if (!total) { box.innerHTML = '<p class="mu">No ' + noun(c, true) + ' in these games yet.</p>'; return; }
  box.innerHTML = '<p class="mu sm">Finding them…</p>';
  const items = [], games = data.A.filter(g => (g.s.cnt[g.c] || {})[c]).reverse();
  for (let i = 0; i < games.length && items.length < want; i++) {
    const { r, c: side } = games[i];
    try {
      const g = parseGame(r.pgn); g.an = unpack(r.an, g.fens.length); reviewGame(g);
      g.cls.forEach((k, j) => { if (k === c && g.moves[j].color === side) items.push({ r, side, f: g.fens[j], u: g.moves[j].uci, san: g.moves[j].san, b: (g.an[j] && g.an[j][1] || '').split(' ')[0], k: j }); });
    } catch (e) { /* unreadable game */ }
    if (i % 8 === 7) { await new Promise(res => setTimeout(res)); if (run !== MV.run) return; }
  }
  if (run !== MV.run) return;
  const bad = !!BAD[c], shown = items.slice(0, want);
  box.innerHTML = '<p class="mu sm">' + (total === 1 ? 'Your only ' + noun(c) + '.' : 'Newest first: ' + shown.length + ' of ' + total.toLocaleString() + '.') + (bad ? ' Red is what you played, green is what the engine wanted.' : '') + ' Click one to review it.</p>' +
    '<div class="gal">' + shown.map(m => '<button type="button" class="gi" data-id="' + esc(m.r.id) + '" data-k="' + m.k + '">' + mini(m.f, m.side, m.u, bad && m.b !== m.u ? m.b : '', !bad) +
      '<span class="gt"><b>' + esc(numSan(m.f, m.san)) + '</b> <span class="bg" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '" title="' + CL[c].n + '">' + CL[c].s + '</span>' + (bad && m.b && m.b !== m.u ? ' best ' + esc(sanOf(m.f, m.b)) : '') +
      '<br><span class="mu">' + esc(niceDate(m.r.date)) + ' vs ' + esc(m.side === 'w' ? m.r.black : m.r.white) + '</span></span></button>').join('') + '</div>' +
    (shown.length < total && items.length >= want ? '<p><button type="button" id="mvMore">Show more</button></p>' : '');
}

/* ---------- blunder gallery ---------- */
function gallery(A) {
  const items = [];
  for (const g of [...A].reverse()) { for (const b of (g.s.bad || [])) if (g.r && b.f && b.f.split(' ')[1] === g.c && (b.c === 'blunder' || b.c === 'miss')) items.push({ g, b }); if (items.length >= 12) break; }
  if (!items.length) return '<p class="mu">No blunders in these games.</p>';
  return items.slice(0, 12).map(({ g, b }) => '<button type="button" class="gi" data-id="' + esc(g.r.id) + '" data-k="' + b.k + '">' + mini(b.f, g.c, b.u, b.b) + '<span class="gt"><b>' + esc(numSan(b.f, sanOf(b.f, b.u))) + '</b> <span class="bg" style="--c:' + CL[b.c].c + ';--t:' + CL[b.c].t + '" title="' + CL[b.c].n + '">' + CL[b.c].s + '</span> best ' + esc(sanOf(b.f, b.b)) + '<br><span class="mu">' + esc(niceDate(g.r.date)) + ' vs ' + esc(g.c === 'w' ? g.r.black : g.r.white) + '</span></span></button>').join('');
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
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'me') { const v = $('#stMe').value.trim(); if (v) { addMe(v); draw(); } }
  else if (a.dataset.act === 'import') onOpen({ act: 'import' });
}
