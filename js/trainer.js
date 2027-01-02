// Coach: what your analysed games say about how you play, and four bots to play, each a character (bots.js) built from
// your own games:
//  - Déjà (Rematch): replays one of your games up to where you went wrong, and notes whether you do it again;
//  - Vix (Leak hunter): plays full games and sets traps of the kind you fall for;
//  - Page (Opening sparring): plays the replies your opponents really played, in your worst-scoring openings;
//  - Tank (Win the won game): starts where you were winning but didn't win, and defends well.
// No hand-holding during a game: no hints, no pauses, no "better was". The bots only react, out loud (voice.js).
// When the game ends it is analysed like any game in Review (accuracy, game rating, move ratings, key moments), the
// eval bar appears beside the board, and the game is kept in "Your bot games" (not in the library, so never in your stats).
import { $, esc, bus, plural, niceDate } from './util.js';
import { S, setS } from './settings.js';
import { db } from './store.js';
import { C, stm, numSan, sanOf, uo, rec, sc, Wof, mat, flipF, getMe, setMe, VAL } from './chessx.js';
import { openingAt } from './book.js';
import { play, kindFor } from './sound.js';
import { CRAB_SVG } from './crab.js';
import { TAGS, ideaOf, tacticText } from './coach.js';
import { CL, KEY, ORD, reviewGame, moveAccuracy, cpDropOf, summary, PHASES, GAME_RATING_VERSION, completeAnalysis } from './classify.js';
import { review } from './review.js';
import { parseGame } from './pgn.js';
import { gatherAll, profile } from './insights.js';
import { makeBoard, show, apply, judge, Bot, LEVELS } from './practice.js';
import { evx, seedEvx } from './analyzer.js';
import { CHARS, charOf, lineFor } from './bots.js';
import { speak, after, hush } from './voice.js';
import { task, skel } from './load.js';

let shown = {};   // what the panel showed last, so only new things animate in
let G = [], PR = null, getGames = () => [], board = null, bot = null, Q = null, stale = true, loading = null, drills = null, saved = null;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const KINDS = ['rematch', 'leak', 'opening', 'convert', 'tempo', 'position', 'tactics', 'endgame', 'solid', 'gambit', 'knight', 'bishop'];
const PERSONALITY = ['tempo', 'position', 'tactics', 'endgame', 'solid', 'gambit', 'knight', 'bishop'];
// which puzzles in Tactics train each kind of mistake
const TX = { hung: 'threat', 'fork-allowed': 'threat', 'material-allowed': 'threat', 'mate-allowed': 'threat', 'mate-missed': 'mate', 'capture-missed': 'free', 'fork-missed': 'fork', 'material-missed': 'missed' };
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const pct1 = r => (r * 100).toFixed(r < 0.1 ? 1 : 0) + '%';
const pick = a => a[Math.floor(Math.random() * a.length)];
const SPK = on => '<svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>' + (on ? '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' : '<path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>') + '</svg>';

export const trainer = {
  get game() { return Q; },
  init(o) {
    getGames = o.games;
    board = makeBoard($('#coBoard'), userMove, { onPremove: p => { if (Q) Q.pre = p; } });
    $('#vCoach').addEventListener('click', onClick);
    $('#vCoach').addEventListener('change', onChange);
    document.addEventListener('keydown', onKey);
    bus.on('library', () => { stale = true; });
  },
  async show() {
    if (!drills) drills = (await db.blob('drills').catch(() => null)) || {};
    if (!saved) saved = (await db.blob('botgames').catch(() => null)) || [];
    if (Q) { drawPlay(); return; }
    if (stale || !PR) await refresh();
    drawHome();
  },
};
const saveDrills = () => db.setBlob('drills', drills).catch(() => {});
const saveGames = () => db.setBlob('botgames', saved).catch(() => {});

async function refresh() {
  if (loading) return loading;
  loading = (async () => {
    stale = false;
    const t = task('Reading your games');
    $('#coReport').innerHTML = '<div class="vh"><h1>Coach</h1><span class="mu" id="coLoad">Reading your games…</span></div>' + skel('coach');
    try {
      G = await gatherAll(getGames(), (d, n) => { t.set(d / n); const el = $('#coLoad'); if (el) el.textContent = 'Reading your games… ' + Math.round(100 * d / n) + '%'; });
      PR = profile(G);
    } finally { t.done(); }
  })().finally(() => { loading = null; });
  return loading;
}
function myElo() {
  const x = G.find(g => g.r.welo || g.r.belo); if (!x) return 800;
  return +(x.st.me === 'w' ? x.r.welo : x.r.belo) || 800;
}
const level = () => LEVELS.reduce((b, l) => Math.abs(l[0] - (myElo() + 100)) < Math.abs(b - (myElo() + 100)) ? l[0] : b, 800);
// How your opponents really play, from your last 60 analysed games: how often a move of theirs was a blunder, a mistake or an
// inaccuracy, how often they missed a chance you gave them, and their usual rating.
let styleMemo = null;
function oppStyle() {
  if (styleMemo && styleMemo.G === G) return styleMemo.v;
  let n = 0, mine = 0; const c = {}, elo = [];
  for (const x of G.slice(0, 60)) {
    const s = x.r.sum; if (!s || !s.cnt || !s.moves) continue;
    const me = x.st.me, op = me === 'w' ? 'b' : 'w';
    n += s.moves[op] || 0;
    for (const [k, v] of Object.entries(s.cnt[op] || {})) c[k] = (c[k] || 0) + v;
    c.inaccuracy = (c.inaccuracy || 0) + (s.trickyInaccuracy?.[op] || 0);
    mine += ((s.cnt[me] || {}).mistake || 0) + ((s.cnt[me] || {}).blunder || 0);
    const e = +(op === 'w' ? x.r.welo : x.r.belo); if (e) elo.push(e);
  }
  let v = null;
  if (n >= 30) {   // fewer of their moves are too few to go by
    elo.sort((a, b) => a - b);
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    v = { blunder: (c.blunder || 0) / n, mistake: (c.mistake || 0) / n, inacc: (c.inaccuracy || 0) / n,
      miss: clamp(mine ? (c.miss || 0) / mine : 0.3, 0.05, 0.8), elo: elo.length ? elo[elo.length >> 1] : 0, games: Math.min(60, G.length) };
  }
  styleMemo = { G, v };
  return v;
}
// each bot's rating: the one you picked for it, or 0 = like your opponents (Tank: a strong defender)
const eloSet = k => { const m = S.botElos || {}; return k in m ? +m[k] || 0 : +S.botElo || 0; };
function eloLabel(k) {
  const e = eloSet(k); if (e) return String(e);
  if (k === 'convert') return '1500';
  const st = oppStyle(); return st && st.elo ? '≈ ' + st.elo : String(level());
}
function makeBot(kind) {
  const e = eloSet(kind);
  if (kind === 'convert') return new Bot(e || 1500);
  if (PERSONALITY.includes(kind)) return new Bot(e || level());
  if (e) return new Bot(e);
  const st = oppStyle();
  return st ? new Bot(st.elo || level(), st) : new Bot(level());
}

/* ---------- the Coach page ---------- */
function leaks() {
  if (!PR) return [];
  const total = Object.values(PR.tags).reduce((s, v) => s + v, 0) || 1;
  return Object.entries(PR.tags).filter(([k]) => k !== 'positional').sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ k, n, share: pct(n, total) }));
}
function trend(code) {
  // per game, your last 20 games against the 40 before them
  const a = G.slice(0, 20), b = G.slice(20, 60);
  const r = L => L.length ? L.reduce((s, x) => s + (x.st.tags[code] || 0), 0) / L.length : null;
  const x = r(a), y = r(b);
  if (x == null || y == null || b.length < 10) return '';
  if (x < y * 0.75) return '<span class="co-tr up">getting better</span>';
  if (x > y * 1.25) return '<span class="co-tr dn">more often lately</span>';
  return '<span class="co-tr">about the same</span>';
}
function drawHome() {
  const box = $('#coReport'); $('#coPlay').hidden = true; box.hidden = false;
  const P = PR;
  const sub = P ? 'From ' + plural(P.n, 'analysed game') + ' · ' + P.res.w + ' won, ' + P.res.d + ' drawn, ' + P.res.l + ' lost' + (P.acc != null ? ' · average accuracy ' + P.acc.toFixed(1) : '') : '';
  let intro = '';
  if (!P) {
    const anyMe = S.me && S.me.length;
    intro = '<div class="card co-intro"><p>' + (anyMe ? 'The bots and the coach learn from your analysed games. Analyse some in the Library (Batch analysis does many at once), then come back.' : 'Tell me your chess.com or lichess username in Settings, so I know which side you played.') + '</p><div class="bt">' + (anyMe ? '<button type="button" class="pri" data-co="library">Go to the Library</button>' : '<button type="button" class="pri" data-co="settings">Open Settings</button>') + '</div></div>';
  }
  box.innerHTML = '<div class="vh"><h1>Coach</h1>' + (sub ? '<span class="mu">' + sub + '</span>' : '') + '</div>' + intro + botsSection() + historySection() + (P ? styleSection() : '');
}
function botsSection() {
  const st = G.length ? oppStyle() : null, side = S.botSide || 'r';
  const opts = '<div class="co-opts"><span class="mu sm" id="coSideL">You play</span><div class="seg" role="group" aria-labelledby="coSideL">' + [['w', 'White'], ['b', 'Black'], ['r', 'Random']].map(([v, n]) => '<button type="button" data-co="side" data-s="' + v + '" aria-pressed="' + (side === v) + '">' + n + '</button>').join('') + '</div>' +
    '<label class="co-ck"><input type="checkbox" id="coPre"' + (S.premove !== false ? ' checked' : '') + '> Premoves</label>' +
    '<label class="co-ck"><input type="checkbox" id="coVoice"' + (S.voice !== false ? ' checked' : '') + '> Voices</label></div>';
  const note = st ? '<p class="mu sm co-like">“Like your opponents”: from your last ' + plural(st.games, 'analysed game') + ', a move of theirs is a blunder ' + pct1(st.blunder) + ' of the time, a mistake ' + pct1(st.mistake) + ' and an inaccuracy ' + pct1(st.inacc) + ', and they miss ' + Math.round(st.miss * 100) + '% of the chances you give them. Bots set to it play the same way, at about their usual rating.</p>' : '';
  return '<section class="co-sec" aria-labelledby="coPlayH"><div class="co-sech"><h2 id="coPlayH">Play a bot</h2>' + opts + '</div><div class="co-bots">' + KINDS.map(k => botCard(k, st)).join('') + '</div>' + note + '</section>';
}
function botCard(k, st) {
  const c = CHARS[k], e = eloSet(k), like = !['convert', ...PERSONALITY].includes(k) && st;
  const cur = e || (k === 'convert' || like ? 0 : level());
  const first = k === 'convert' ? '<option value="0"' + (cur ? '' : ' selected') + '>Strong defender (1500)</option>' : like ? '<option value="0"' + (cur ? '' : ' selected') + '>Like your opponents (≈ ' + (st.elo || level()) + ')</option>' : '';
  const opts = first + LEVELS.map(([v, n]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + n + '</option>').join('');
  const mine = saved.filter(r => r.kind === k), w = mine.filter(r => r.res === 'w').length, l = mine.filter(r => r.res === 'l').length, d = mine.length - w - l;
  return '<article class="co-bc" style="--bc:' + c.col + '"><div class="co-bav">' + c.svg + '</div><div class="co-bcb">' +
    '<div class="co-bct"><h3>' + esc(c.name) + '</h3><span class="co-eb" title="' + esc(c.name) + '’s rating">' + esc(eloLabel(k)) + '</span></div>' +
    '<p class="co-role">' + esc(c.role) + '</p><p class="co-q">“' + esc(c.quote) + '”</p><p class="mu sm co-ab">' + esc(c.about) + '</p>' +
    '<label class="co-elo"><span class="mu sm">Rating</span><select data-elo="' + k + '">' + opts + '</select></label>' +
    '<p class="co-rec sm">' + (mine.length ? '<b>' + w + '</b> won · <b>' + l + '</b> lost · <b>' + d + '</b> drawn' : '<span class="mu">Not played yet</span>') + '</p>' +
    '<button type="button" class="pri" data-co="play" data-k="' + k + '">Play ' + esc(c.name) + '</button></div></article>';
}
const badge = c => c && CL[c] ? '<span class="bg" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '" title="' + CL[c].n + '">' + CL[c].s + '</span>' : '';
const RESW = { w: 'Won', l: 'Lost', d: 'Draw' };
function when(t) {
  const d = new Date(t), now = new Date(), days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? days + ' days ago' : niceDate(d.getFullYear() + '.' + (d.getMonth() + 1) + '.' + d.getDate());
}
// the three move ratings worth showing for a game: the best ones after a win, the worst after a loss
const pickCls = res => res === 'w' ? ['brilliant', 'great', 'best'] : res === 'l' ? ['blunder', 'mistake', 'miss'] : ['best', 'mistake', 'blunder'];
// Recalculate old bot estimates from saved engine positions instead of displaying the old scale.
const estimates = new WeakMap();
function savedEstimate(r) {
  const cached = estimates.get(r);
  if (cached && cached.version === GAME_RATING_VERSION && cached.an === r.an && cached.pgn === r.pgn && cached.you === r.you && cached.grV === r.grV && cached.gr === r.gr?.me) return cached.value;
  let value = null;
  if (r.pgn && Array.isArray(r.an) && (r.you === 'w' || r.you === 'b')) {
    try {
      const g = parseGame(r.pgn); g.an = r.an;
      if (completeAnalysis(g)) {
        if (r.grV === GAME_RATING_VERSION && Number.isFinite(r.gr?.me)) value = r.gr.me;
        else { reviewGame(g); value = g.grate[r.you]; }
      }
    } catch { /* Incomplete older records have no estimate. */ }
  }
  estimates.set(r, { version: GAME_RATING_VERSION, an: r.an, pgn: r.pgn, you: r.you, grV: r.grV, gr: r.gr?.me, value });
  return value;
}
function historySection() {
  const h = '<div class="co-sech"><h2 id="coHistH">Your bot games</h2>';
  if (!saved.length) return '<section class="co-sec" aria-labelledby="coHistH">' + h + '</div><p class="card mu co-empty">Your games against the bots show up here, with your accuracy, game rating and best or worst moves.</p></section>';
  const w = saved.filter(r => r.res === 'w').length, l = saved.filter(r => r.res === 'l').length, A = saved.filter(r => r.acc && r.acc.me != null);
  const avg = A.length ? A.reduce((s, r) => s + r.acc.me, 0) / A.length : null;
  return '<section class="co-sec" aria-labelledby="coHistH">' + h + '<span class="mu sm">' + plural(saved.length, 'game') + ' · ' + w + ' won, ' + l + ' lost, ' + (saved.length - w - l) + ' drawn' + (avg != null ? ' · average accuracy ' + avg.toFixed(1) : '') + '</span></div>' +
    '<ol class="co-hist">' + saved.slice(0, 10).map(histRow).join('') + '</ol></section>';
}
function histRow(r) {
  const c = charOf(r.kind), cnt = (r.cnt && r.cnt.me) || {};
  const chips = pickCls(r.res).map(k => '<span class="co-hc' + (cnt[k] ? '' : ' z') + '" title="' + CL[k].n + '">' + badge(k) + '<b>' + (cnt[k] || 0) + '</b></span>').join('');
  return '<li class="co-hr"><span class="co-hav" style="--bc:' + c.col + '">' + c.svg + '</span>' +
    '<span class="co-hw"><b>vs ' + esc(c.name) + ' <span class="mu">(' + esc(String(r.elo)) + ')</span></b><span class="mu sm">' + when(r.t) + ' · ' + plural(Math.ceil(r.n / 2), 'move') + ' · ' + esc(r.how) + '</span></span>' +
    '<span class="co-res ' + r.res + '">' + RESW[r.res] + '</span>' +
    '<span class="co-hn ha"><span class="mu sm">Accuracy</span><b>' + (r.acc && r.acc.me != null ? r.acc.me.toFixed(1) : '–') + '</b></span>' +
    '<span class="co-hn hg" title="A rough estimate for this game, based mainly on accuracy."><span class="mu sm">Game estimate</span><b>' + (savedEstimate(r) ?? '–') + '</b></span>' +
    '<span class="co-hcs">' + chips + '</span>' +
    '<span class="co-hb"><button type="button" class="sm" data-co="open" data-id="' + r.id + '">Review</button>' + (r.an ? '<button type="button" class="sm" data-co="analyse" data-id="' + r.id + '">Analyse</button>' : '') + '</span></li>';
}
function styleSection() {
  const P = PR, L = leaks();
  const phase = PHASES.map((n, i) => P.ph[i] == null ? '' : '<div class="co-ph"><span>' + n + '</span><div class="co-bar"><i style="width:' + Math.max(4, P.ph[i]).toFixed(0) + '%"></i></div><b>' + P.ph[i].toFixed(0) + '</b></div>').join('');
  const strengths = [];
  const [o, m, e] = P.ph; if (o != null) { const vals = [o, m, e].map(x => x == null ? -1 : x), i = vals.indexOf(Math.max(...vals)); strengths.push('Your best phase is the ' + ['opening', 'middlegame', 'endgame'][i] + '.'); }
  if (P.losing >= 3 && P.saved) strengths.push('You saved ' + P.saved + ' of ' + P.losing + ' clearly lost games.');
  if (P.castleRate >= 80) strengths.push('You castle in ' + P.castleRate + '% of your games.');
  if (P.perGameBlunders < 1) strengths.push('Fewer than one blunder a game.');
  const ops = P.openings.slice(0, 8), d = Object.values(drills), fixed = d.filter(x => x.fix > 0).length, rep = d.filter(x => x.rep > 0 && !x.fix).length;
  return '<section class="co-sec" aria-labelledby="coMeH"><div class="co-sech"><h2 id="coMeH">Your style</h2><span class="mu sm">' + P.blunders + ' blunders and ' + P.mistakes + ' mistakes or misses in ' + plural(P.n, 'game') + (P.winning ? ' · clearly winning in ' + P.winning + ', won ' + (P.winning - P.thrown) : '') + '</span></div><div class="co-strip">' +
    '<div class="card"><h3>Play style</h3><div class="co-traits">' + P.traits.map(t => '<span class="chip" title="' + esc(t.why) + '">' + esc(t.k) + '</span>').join('') + '</div>' + (P.traits[0] ? '<p class="mu sm">' + esc(P.traits[0].why) + '</p>' : '') + '</div>' +
    '<div class="card"><h3>Work on</h3>' + (L.length ? '<ol class="co-leaks">' + L.slice(0, 3).map(x => '<li><div><b>' + esc(TAGS[x.k] || x.k) + '</b> <span class="mu sm">' + x.share + '% of your mistakes</span> ' + trend(x.k) + '</div>' + (TX[x.k] ? '<button type="button" class="sm" data-co="tx" data-f="' + TX[x.k] + '">Puzzles</button>' : '') + '</li>').join('') + '</ol>' : '<p class="mu">No tactical mistakes found yet.</p>') + '</div>' +
    '<div class="card"><h3>Accuracy by phase</h3>' + (phase || '<p class="mu">Not enough data yet.</p>') + (strengths.length ? '<ul class="co-why">' + strengths.slice(0, 2).map(s => '<li>' + esc(s) + '</li>').join('') + '</ul>' : '') + '</div>' +
    '</div>' +
    '<details class="co-more card"><summary>Your openings</summary><table class="co-op"><thead><tr><th>Opening</th><th>As</th><th class="num">Games</th><th class="num">Score</th><th class="num">Accuracy</th><th></th></tr></thead><tbody>' +
    ops.map(x => '<tr><td>' + esc(x.name) + '</td><td>' + (x.side === 'w' ? 'White' : 'Black') + '</td><td class="num">' + x.n + '</td><td class="num ' + (x.score >= 0.55 ? 'good' : x.score < 0.4 ? 'bad' : '') + '">' + Math.round(x.score * 100) + '%</td><td class="num">' + (x.acc != null ? x.acc.toFixed(0) : '–') + '</td><td>' + (x.n >= 2 ? '<button type="button" class="sm" data-co="play" data-k="opening" data-op="' + esc(x.side + '|' + x.name) + '">Spar<span class="hide-xs"> with Page</span></button>' : '') + '</td></tr>').join('') + '</tbody></table></details>' +
    (d.length ? '<p class="mu sm co-drl">Déjà has re-tested ' + plural(d.length, 'of your mistakes', 'of your mistakes') + ': <b>' + fixed + '</b> fixed' + (rep ? ', <b>' + rep + '</b> still repeated' : '') + '.</p>' : '') + '</section>';
}

/* ---------- input ---------- */
function onChange(e) {
  const t = e.target;
  if (t.dataset.elo) { setS('botElos', Object.assign({}, S.botElos, { [t.dataset.elo]: +t.value || 0 })); drawHome(); }
  else if (t.id === 'coPre') setS('premove', t.checked);
  else if (t.id === 'coVoice') { setS('voice', t.checked); if (!t.checked) hush(); }
}
function onClick(e) {
  const b = e.target.closest('[data-co]'); if (!b || b.disabled) return;
  const a = b.dataset.co;
  if (a === 'library') location.hash = 'library';
  else if (a === 'settings') $('#bSettings').click();
  else if (a === 'tx') location.hash = 'tactics/' + b.dataset.f;
  else if (a === 'side') { setS('botSide', b.dataset.s); drawHome(); }
  else if (a === 'play') begin(b.dataset.k, { code: b.dataset.code, op: b.dataset.op });
  else if (a === 'back') { stop(); drawHome(); }
  else if (a === 'again' && Q) begin(Q.kind, Q.opt || {});
  else if (a === 'takeback') takeBack();
  else if (a === 'resign' && Q && !Q.over) end(true);
  else if (a === 'voice') { setS('voice', S.voice === false); if (S.voice === false) hush(); else if (Q && Q.chat && !Q.over) speak(Q.chat); drawPlay(true); }
  else if (a === 'look' && Q) { const i = +b.dataset.i, h = Q.hist[i]; look(i, b.dataset.m || 'after'); if (h && h.mine && KEY[h.c] && !b.dataset.m) play('wrong'); }
  else if (a === 'unlook') { unlook(); drawPlay(true); }
  else if (a === 'mode' && Q && Q.view) { Q.view = { i: Q.view.i, mode: b.dataset.m, k: 0, s: 0 }; paint(); drawPlay(true); }
  else if (a === 'line' && Q && Q.view) { Q.view = { i: Q.view.i, mode: 'line', k: +b.dataset.k, s: 0 }; paint(); drawPlay(true); }
  else if ((a === 'step' || a === 'stepto') && Q && Q.view && Q.view.mode === 'line') {
    const L = lines(Q.hist[Q.view.i])[Q.view.k], n = L ? L.moves.length : 0;
    Q.view.s = Math.max(0, Math.min(n, a === 'step' ? Q.view.s + +b.dataset.d : +b.dataset.s)); paint(); drawPlay(true);
  }
  else if (a === 'next' && Q) begin('rematch', { skip: Q.slip && Q.slip.gid + '|' + Q.slip.k });
  else if (a === 'open') openSaved(b.dataset.id);
  else if (a === 'analyse') { const r = b.dataset.id ? saved.find(x => x.id === b.dataset.id) : Q && Q.rid && saved.find(x => x.id === Q.rid); if (r && r.an) { location.hash = 'review'; review.openPractice(r.pgn, r.an); } }
}
// ← takes your last move back while you play; after the game ← and → step through it, Home and End jump
function onKey(e) {
  if (!Q || $('#coPlay').hidden || $('#vCoach').hidden || e.ctrlKey || e.metaKey || e.altKey || (e.target.closest && e.target.closest('input,textarea,select,dialog[open]')) || (board.pr && !board.pr.hidden)) return;
  const k = e.key;
  if (k === 'ArrowLeft') { e.preventDefault(); if (Q.over) step(-1); else takeBack(); }
  else if (k === 'ArrowRight' && Q.over) { e.preventDefault(); step(1); }
  else if (k === 'Home' && Q.over) { e.preventDefault(); goPos(0); }
  else if (k === 'End' && Q.over) { e.preventDefault(); goPos(Q.hist.length); }
}

/* ---------- starting a game ---------- */
function stop() { if (bot) { bot.stop(); bot = null; } hush(); Q = null; }
const sideFor = () => S.botSide === 'w' || S.botSide === 'b' ? S.botSide : Math.random() < 0.5 ? 'w' : 'b';
const fenAfter = moves => { const c = C(START); for (const u of moves) if (!c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) break; return c.fen(); };
const fresh = () => ({ hist: [], last: null, busy: false, over: null, gen: 0, script: null, si: 0, from: 0, slip: null, tree: null, chat: null, said: -9, flags: {}, view: null, info: '', ref: null, an: null, rep: null });

function begin(kind, opt = {}) {
  if (bot) bot.stop();
  hush();
  bot = makeBot(kind);
  Q = Object.assign(fresh(), { kind, opt, who: charOf(kind).id, elo: eloLabel(kind), you: 'w', fen: START });
  if (kind === 'rematch') {
    const slips = G.flatMap(x => x.slips).filter(s => s.line.length >= 2);
    if (!slips.length) { stop(); alertBox('Déjà has no mistakes of yours to replay yet: analyse more of your games first.'); return; }
    // your most common kind of mistake first, ones not fixed yet, newer games first
    const freq = {}; for (const s of slips) freq[s.code] = (freq[s.code] || 0) + 1;
    const score = s => (drills[s.gid + '|' + s.k] && drills[s.gid + '|' + s.k].fix ? 50 : 0) + (opt.code && s.code !== opt.code ? 20 : 0) + (s.code === 'positional' ? 8 : 0) - (freq[s.code] || 0) / 10 + Math.random() * 6;
    const s = Q.slip = slips.filter(x => x.gid + '|' + x.k !== opt.skip).sort((a, b) => score(a) - score(b))[0];
    Q.you = s.me;
    const k = s.k, from = Math.max(s.me === 'w' ? 0 : 1, k - 6);
    Q.script = s.line; Q.si = Q.from = from; Q.fen = fenAfter(s.line.slice(0, from));
    Q.info = 'Your game vs ' + s.opp + (s.date ? ' (' + niceDate(s.date) + ')' : '') + '. Déjà plays your opponent’s moves; you play yours.';
  } else if (kind === 'convert') {
    const wins = G.filter(x => x.win).map(x => x.win);
    if (!wins.length) { stop(); alertBox('No won positions you didn’t win yet. That’s good news!'); return; }
    const w = Q.win = pick(wins.slice(0, 15));
    Q.you = w.me; Q.fen = w.f;
    Q.info = 'Your game vs ' + w.opp + (w.date ? ' (' + niceDate(w.date) + ')' : '') + ': you were ' + +(w.adv / 100).toFixed(1) + ' points ahead here, and it ended in a ' + (w.res === 'd' ? 'draw' : 'loss') + '.';
  } else if (kind === 'opening') {
    let side = opt.op ? opt.op.split('|')[0] : null, name = opt.op ? opt.op.split('|').slice(1).join('|') : null;
    if (!name && PR) { const worst = PR.openings.filter(x => x.n >= 3).sort((a, b) => a.score - b.score)[0] || PR.openings[0]; if (worst) { side = worst.side; name = worst.name; } }
    Q.you = side || sideFor();
    Q.tree = treeFor(Q.you, name);
    Q.info = name ? (name === 'Unknown opening' ? 'Your games with no opening name' : 'The ' + name) + ', as ' + (Q.you === 'w' ? 'White' : 'Black') + '. Page plays what your opponents played against you (' + plural(Q.tree.games, 'game') + ').' : 'Page plays the moves your opponents chose against you.';
  } else {
    Q.you = sideFor();
    const L = leaks()[0];
    Q.leak = L ? L.k : '';
    Q.info = PERSONALITY.includes(kind) ? charOf(kind).about : L ? 'Vix sets traps for your most common mistake: ' + (TAGS[L.k] || '').toLowerCase() + '.' : 'Vix plays full games and sets traps.';
  }
  Q.start = Q.fen; shown = {};
  board.setPre(null); board.flip(Q.you);
  $('#coReport').hidden = true; $('#coPlay').hidden = false;
  evOn(false);
  show(board, Q.fen, { you: Q.you });
  chat('hello');
  drawPlay();
  warm(Q.fen);
  if (stm(Q.fen) !== Q.you) botMove();
}
function alertBox(t) { drawHome(); const c = document.createElement('p'); c.className = 'card co-alert'; c.setAttribute('role', 'alert'); c.textContent = t; $('#coReport').prepend(c); }

// the replies your opponents played, in your games with this opening and side
const opName = st => (st.open || st.eco || 'Unknown opening').split(':')[0].trim();   // as profile() names openings
function treeFor(side, name) {
  const t = new Map(); let games = 0;
  for (const x of G) {
    if (x.st.me !== side || (name && opName(x.st) !== name)) continue;
    let g; try { g = parseGame(x.r.pgn); } catch (e) { continue; }
    games++;
    const ms = g.moves.slice(0, 20);
    for (let i = 0; i < ms.length; i++) if (ms[i].color !== side) { const k = ms.slice(0, i).map(m => m.uci).join(' '), o = t.get(k) || {}; o[ms[i].uci] = (o[ms[i].uci] || 0) + 1; t.set(k, o); }
  }
  return { t, games };
}

/* ---------- playing ---------- */
const keyNow = () => Q.hist.map(h => h.m.uci).join(' ');
const GREEN = '#5dbb46', RED = '#e0493f', ORANGE = '#f0a03a';
const firstOf = pv => (pv || '').split(' ')[0];
// the engine looks at each position while you play, so the review at the end is ready sooner
const warm = f => { evx(f).catch(() => {}); };
// the bot says something: a line for this event, shown in its bubble and spoken
function chat(ev, n) { const l = lineFor(Q.who, ev, n); if (!l) return false; Q.chat = l; Q.said = Q.hist.length; speak(l); return true; }

async function userMove(from, to, promo) {
  if (!Q || Q.over || Q.busy || Q.view || stm(Q.fen) !== Q.you) { if (Q && Q.view) paint(); else if (Q) show(board, Q.fen, { last: Q.last, you: Q.over ? null : Q.you, lock: true }); return; }
  const a = apply(Q.fen, from, to, promo);
  if (!a) { show(board, Q.fen, { last: Q.last, you: Q.you }); play('illegal'); return; }
  const f0 = Q.fen; Q.gen++;
  Q.hist.push({ f: f0, m: a.m, fa: a.fa, mine: true, c: null });
  Q.fen = a.fa; Q.last = a.m;
  show(board, a.fa, { last: a.m, anim: { move: a.m }, lock: true }); play(a.snd);
  warm(a.fa);
  // Rematch: still on your game's moves?
  if (Q.script) {
    if (Q.slip && Q.si === Q.slip.k) atTarget(f0, a);
    else if (a.m.uci !== Q.script[Q.si]) { Q.script = null; Q.info = 'You went a different way from your game, so it’s a new game from here.'; }
    else Q.si++;
  }
  if (C(Q.fen).game_over()) return end();
  botMove();
}
// the move where you went wrong in the real game: was it the same again? Noted for the Coach page; Déjà says so.
async function atTarget(f0, a) {
  const q = Q, s = Q.slip, key = s.gid + '|' + s.k, d = drills[key] || { n: 0, rep: 0, fix: 0 }, same = a.m.uci === s.u;
  Q.script = null;
  let bad = same;
  if (!same) { const j = await judge(f0, a.m, a.fa).catch(() => null); bad = !!(j && (KEY[j.c] || j.c === 'inaccuracy')); }
  d.n++; d.t = Date.now();
  if (bad) d.rep++; else if (!(drills[key] && drills[key].fix)) d.fix = 1;
  drills[key] = d; saveDrills();
  if (Q !== q) return;
  Q.target = { same, bad };
  Q.next = same ? ['repeat'] : ['fixed', bad ? 1 : null];   // said with Déjà's reply
}
async function botMove() {
  if (!Q || Q.over) return;
  const my = Q.gen, f = Q.fen;
  if (C(f).game_over()) return end();
  Q.busy = true; drawPlay(true); allowPre();
  let u = null, book = false;
  if (Q.script && Q.si < Q.script.length) { u = Q.script[Q.si]; book = true; }
  else if (Q.tree) {
    const o = Q.tree.t.get(keyNow());
    if (o) { const tot = Object.values(o).reduce((s, v) => s + v, 0); let r = Math.random() * tot; for (const [k, v] of Object.entries(o)) { r -= v; if (r <= 0) { u = k; book = true; break; } } }
    else if (!Q.left && Q.hist.length) { Q.left = true; Q.next = Q.next || ['offbook']; Q.info = 'Page has played all the moves from your games; from here it plays on its own.'; }
  }
  const t0 = Date.now();
  if (!u) u = await bot.move(f, { traps: Q.kind === 'leak', personality: PERSONALITY.includes(Q.kind) ? Q.kind : null }).catch(() => null);
  await new Promise(r => setTimeout(r, Math.max(0, 450 - (Date.now() - t0))));
  if (!Q || my !== Q.gen || Q.fen !== f) return;
  Q.busy = false;
  const a = u && apply(f, u);
  if (!a) { end(); return; }
  if (Q.script) Q.si++;
  const prev = Q.hist[Q.hist.length - 1];
  Q.hist.push({ f, m: a.m, fa: a.fa, mine: false });
  Q.fen = a.fa; Q.last = a.m;
  show(board, a.fa, { last: a.m, anim: { move: a.m }, you: Q.you }); play(a.snd);
  warm(a.fa);
  react(a, prev, book);
  if (C(Q.fen).game_over()) return end();
  drawPlay();
  firePre();
}
// What the bot says with its move. Its search says how things stand for it: much better than it expected after its last
// move means you gave something away; much worse, that you found a strong move. Otherwise captures and checks, now and then.
function react(a, prev, book) {
  let ev = null, n = null;
  if (Q.next) { [ev, n] = Q.next; Q.next = null; }
  const t = book ? null : bot.top, p = Q.ref;
  if (!ev && t != null && p != null) {
    if (t - p >= 250 && p < 800) ev = 'gift';
    else if (p - t >= 200 && t > -800) ev = 'nice';
  }
  Q.ref = book ? null : bot.played != null ? bot.played : bot.top;
  if (!ev && t != null) {
    if (t >= 500 && !Q.flags.ahead) { Q.flags.ahead = 1; ev = 'ahead'; }
    else if (t <= -500 && !Q.flags.behind) { Q.flags.behind = 1; ev = 'behind'; }
  }
  if (!ev && Q.hist.length - Q.said >= 4 && Math.random() < 0.65) {
    const big = v => v && VAL[v] >= 3, mine = prev && prev.mine;
    if (mine && big(prev.m.captured)) ev = 'ouch';
    else if (big(a.m.captured)) ev = 'takes';
    else if (/\+$/.test(a.m.san)) ev = 'check';
    else if (mine && /\+$/.test(prev.m.san)) ev = 'checked';
  }
  if (ev) chat(ev, n);
}
/* ---------- premoves: made while the bot thinks, played the moment it has moved ---------- */
// where each of your pieces could go on your next move: the moves you would have if it were your turn now, plus taking on a
// square where a piece of yours stands (to recapture if they take it), and pawn captures on empty squares
function preDests(fen, you) {
  const d = new Map(), add = (a, b) => { if (!d.has(a)) d.set(a, []); if (!d.get(a).includes(b)) d.get(a).push(b); };
  const fl = flipF(fen), c = fl && C(fl); if (!c) return d;
  for (const m of c.moves({ verbose: true })) add(m.from, m.to);
  const rows = c.board(), them = you === 'w' ? 'b' : 'w';
  rows.forEach((row, ri) => row.forEach((p, fi) => {
    if (!p || p.color !== you) return;
    const sq = 'abcdefgh'[fi] + (8 - ri);
    if (p.type === 'p') { const r = 8 - ri + (you === 'w' ? 1 : -1); for (const df of [-1, 1]) { const f = fi + df; if (f >= 0 && f < 8 && r >= 1 && r <= 8) add(sq, 'abcdefgh'[f] + r); } return; }
    if (p.type === 'k') return;
    const t = C(fl); t.remove(sq); t.put({ type: 'n', color: them }, sq);
    for (const m of t.moves({ verbose: true })) if (m.to === sq) add(m.from, sq);
  }));
  return d;
}
function allowPre() {
  if (!Q || S.premove === false || Q.over || Q.view || stm(Q.fen) === Q.you) return;
  board.setMovable(Q.you, preDests(Q.fen, Q.you), true);
}
function dropPre() { if (Q) Q.pre = null; board.setPre(null); }
function firePre() {
  const p = Q && Q.pre; if (!p) return;
  dropPre();
  if (Q.view || Q.over || Q.busy || stm(Q.fen) !== Q.you) return;
  if (apply(Q.fen, p.from, p.to, p.promo)) userMove(p.from, p.to, p.promo);   // not legal any more: it is just dropped
}
// back to before your last move (and the bot's reply to it); the bot thinks again if it is its turn
function takeBack() {
  if (!Q || Q.over) return;
  let i = Q.hist.length - 1; while (i >= 0 && !Q.hist[i].mine) i--;
  if (i < 0) return;
  if (Q.view) { Q.view = null; }
  const back = Q.hist[i].m;
  Q.gen++; dropPre(); Q.busy = false; Q.ref = null; Q.next = null;
  Q.fen = Q.hist[i].f; Q.hist.length = i; Q.last = i ? Q.hist[i - 1].m : null;
  // Rematch: back on your old game's moves?
  if (Q.slip) {
    const n = Q.from + Q.hist.length;
    if (n <= Q.slip.k && Q.hist.every((h, x) => h.m.uci === Q.slip.line[Q.from + x])) { Q.script = Q.slip.line; Q.si = n; Q.target = null; }
  }
  play('move');
  // your piece slides home, slower than a move
  show(board, Q.fen, { last: Q.last, you: Q.you, anim: { move: { from: back.to, to: back.from }, slow: true } });
  if (Q.hist.length - Q.said >= 2 || Math.random() < 0.4) chat('takeback');
  drawPlay();
  if (stm(Q.fen) !== Q.you) botMove();
}

/* ---------- the end: the whole game analysed, like Review does it ---------- */
const HOW = { resignation: 'resignation', checkmate: 'checkmate', stalemate: 'stalemate', material: 'insufficient material', repetition: 'repetition', draw: 'draw' };
function end(resigned) {
  Q.view = null; dropPre(); Q.gen++; Q.busy = false;
  const c = C(Q.fen), you = Q.you, name = charOf(Q.kind).name;
  let res = 'd', how = 'draw', txt = 'Draw.';
  if (resigned) { res = 'l'; how = 'resignation'; txt = 'You resigned.'; }
  else if (c.in_checkmate()) { res = stm(Q.fen) === you ? 'l' : 'w'; how = 'checkmate'; txt = res === 'w' ? 'Checkmate! You win.' : 'Checkmate. ' + name + ' wins.'; }
  else if (c.in_stalemate()) { how = 'stalemate'; txt = 'Stalemate: a draw.'; }
  else if (c.insufficient_material()) { how = 'material'; txt = 'Not enough material left: a draw.'; }
  else if (c.in_threefold_repetition()) { how = 'repetition'; txt = 'The same position three times: a draw.'; }
  Object.assign(Q, { over: txt, res, how: HOW[how], resigned: !!resigned });
  chat(resigned ? 'resign' : res === 'w' ? 'lose' : res === 'l' ? 'win' : 'draw');
  Q.crab = Q.hist.length ? lineFor('crab', 'going') : null;
  if (Q.crab) after(Q.crab);
  show(board, Q.fen, { last: Q.last, lock: true });
  evOn(true);
  if (Q.hist.length) { Q.rep = { done: 0, n: Q.hist.length + 1 }; analyseGame(); }
  drawPlay();
}
async function analyseGame() {
  const q = Q, fens = [q.start, ...q.hist.map(h => h.fa)], an = q.an = [], t = task('Analysing the game');
  try {
    for (let i = 0; i < fens.length; i++) {
      an[i] = await evx(fens[i]).catch(() => undefined);
      if (Q !== q) return;
      q.rep.done = i + 1; t.set((i + 1) / fens.length);
      if (i % 3 === 2 || i === fens.length - 1) drawPlay(true);
    }
  } finally { t.done(); }
  if (an.some(a => a === undefined)) { q.rep = { err: true }; keep(q); drawPlay(true); return; }
  await report(q);
  if (Q !== q) return;
  keep(q);
  // the crab sums up, out loud, once the bot has had its say
  const acc = q.rep.sum && q.rep.sum.acc && q.rep.sum.acc[q.you];
  const a1 = lineFor('crab', q.res === 'w' ? 'won' : q.res === 'l' ? 'lost' : 'drew'), a2 = acc == null ? null : lineFor('crab', acc >= 85 ? 'clean' : acc >= 70 ? 'solid' : 'rough');
  q.crab = { text: [a1, a2].filter(Boolean).map(l => l.text).join(' ') };
  after(a1, a2);
  drawPlay(true);
}
// the review of a finished game from the engine's results for each position (an)
async function report(q) {
  let g; try { g = parseGame(pgnOf(q)); } catch (e) { q.rep = { err: true }; return; }
  g.an = q.an;
  const old = getMe(); setMe(q.you);
  try { reviewGame(g); } finally { setMe(old); }
  for (let k = 0; k < q.hist.length; k++) {
    const h = q.hist[k];
    if (!h.j) h.j = await judge(h.f, h.m, h.fa).catch(() => null);
    if (Q !== q) return;
    if (g.cls[k]) h.c = g.cls[k];
  }
  q.rep = { g, sum: summary(g) };
}
// keep the finished game in "Your bot games"
function keep(q) {
  if (q.rid || !q.hist.length) return;
  const me = q.you, op = me === 'w' ? 'b' : 'w', R = q.rep || {}, sum = R.sum, g = R.g;
  const r = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(), kind: q.kind, elo: q.elo, you: me, res: q.res, how: q.how, n: q.hist.length,
    start: q.start, moves: q.hist.map(h => h.m.uci), pgn: pgnOf(q), an: R.err ? null : q.an,
    acc: sum && sum.acc ? { me: sum.acc[me], op: sum.acc[op] } : null, gr: g && g.grate ? { me: g.grate[me], op: g.grate[op] } : null, grV: GAME_RATING_VERSION,
    cnt: sum ? { me: sum.cnt[me] || {}, op: sum.cnt[op] || {} } : null, target: q.target || null };
  q.rid = r.id;
  saved.unshift(r); if (saved.length > 60) saved.length = 60;
  saveGames();
}
// open a game from "Your bot games": the final position with its review
async function openSaved(id) {
  const r = saved.find(x => x.id === id); if (!r) return;
  if (bot) { bot.stop(); bot = null; }
  hush();
  Q = Object.assign(fresh(), { kind: r.kind, opt: {}, who: charOf(r.kind).id, elo: r.elo, you: r.you, start: r.start, fen: r.start, rid: r.id, res: r.res, how: r.how, target: r.target });
  for (const u of r.moves) { const a = apply(Q.fen, u); if (!a) break; Q.hist.push({ f: Q.fen, m: a.m, fa: a.fa, mine: a.m.color === r.you }); Q.fen = a.fa; Q.last = a.m; }
  Q.over = r.how === 'resignation' ? 'You resigned.' : r.res === 'w' ? 'You won by ' + r.how + '.' : r.res === 'l' ? charOf(r.kind).name + ' won by ' + r.how + '.' : 'Draw by ' + r.how + '.';
  Q.crab = { text: 'Your game against ' + charOf(r.kind).name + ', ' + when(r.t).toLowerCase() + '. Click any move to see it on the board, or use the arrow keys.' };
  shown = {};
  board.setPre(null); board.flip(Q.you);
  $('#coReport').hidden = true; $('#coPlay').hidden = false;
  show(board, Q.fen, { last: Q.last, lock: true });
  evOn(true);
  if (r.an) {
    Q.an = r.an;
    [Q.start, ...Q.hist.map(h => h.fa)].forEach((f, i) => seedEvx(f, r.an[i]));
    Q.rep = { done: 0, n: 1 }; drawPlay();
    await report(Q);
  } else Q.rep = { err: true };
  drawPlay();
}
function pgnOf(q = Q) {
  const c = C(q.start); for (const h of q.hist) c.move(h.m.san);
  const me = (S.me && S.me[0]) || 'You', bn = 'OpenShark bot: ' + charOf(q.kind).name, d = new Date(), z = n => String(n).padStart(2, '0');
  const res = q.resigned ? (q.you === 'w' ? '0-1' : '1-0') : c.in_checkmate() ? (stm(q.fen) === 'w' ? '0-1' : '1-0') : c.game_over() ? '1/2-1/2' : '*';
  c.header('Event', 'OpenShark practice', 'Site', 'OpenShark', 'Date', d.getFullYear() + '.' + z(d.getMonth() + 1) + '.' + z(d.getDate()), 'White', q.you === 'w' ? me : bn, 'Black', q.you === 'b' ? me : bn, 'Result', res);
  return c.pgn() + (/\s(1-0|0-1|1\/2-1\/2|\*)\s*$/.test(c.pgn()) ? '' : ' ' + res);
}

/* ---------- after the game: going through it on the board ---------- */
// Q.view = { i: which move, mode: 'after' (the position after it, with its rating) | 'better' (the position before it, the move
// played in red, the best in green) | 'reply' (after it, the best answer in orange) | 'line' (the engine's line k, s moves in)
// | 'start' (the position before the first move) }
function lines(h) {
  const a = h.j && h.j.a0, out = []; if (!a) return out;
  for (let k = 0; k * 2 + 1 < a.length; k++) {
    const c = C(h.f), mv = [];
    for (const u of String(a[k * 2 + 1] || '').split(' ').filter(Boolean).slice(0, 6)) { const fb = c.fen(), r = c.move(uo(u)); if (!r) break; mv.push({ san: r.san, u, fb, fa: c.fen(), m: rec(r) }); }
    if (mv.length) out.push({ s: sc(a[k * 2]), moves: mv });
  }
  return out;
}
function look(i, mode = 'after', anim = null) {
  const h = Q && Q.hist[i]; if (!h || !Q.over) return;
  Q.view = { i, mode, k: 0, s: 0, anim };
  paint(); drawPlay(true);
}
// the position number shown (0 = the start, n = after n moves)
const posOf = v => !v ? Q.hist.length : v.mode === 'start' ? 0 : v.mode === 'after' || v.mode === 'reply' ? v.i + 1 : v.i;
function goPos(p, anim = null) {
  p = Math.max(0, Math.min(Q.hist.length, p));
  if (p === Q.hist.length) { if (Q.view) { Q.view = null; show(board, Q.fen, { last: Q.last, lock: true, anim }); board.setBadge(null); } drawPlay(true); return; }
  if (p === 0) { Q.view = { i: 0, mode: 'start', anim }; paint(); drawPlay(true); return; }
  look(p - 1, 'after', anim);
}
function step(d) {
  const p = posOf(Q.view), np = Math.max(0, Math.min(Q.hist.length, p + d)); if (np === p) return;
  // forward: the move slides in; back: the last move slides home
  const h = d > 0 ? Q.hist[np - 1] : Q.hist[p - 1], anim = d > 0 ? { move: h.m } : { move: { from: h.m.to, to: h.m.from }, slow: true };
  goPos(np, anim);
  play(d > 0 ? kindFor(h.m, h.fa) : 'move');
  // stepping onto one of your mistakes: the wrong-move sound
  if (d > 0 && h.mine && KEY[h.c]) setTimeout(() => play('wrong'), 230);
}
function paint() {
  const v = Q && Q.view; if (!v) return;
  const h = Q.hist[v.i], j = h.j, prev = v.i ? Q.hist[v.i - 1].m : null, anim = v.anim; v.anim = null;
  if (v.mode === 'start') show(board, Q.start, { lock: true, anim });
  else if (v.mode === 'after') {
    show(board, h.fa, { last: h.m, lock: true, anim });
    if (h.c && CL[h.c]) board.setBadge(Object.assign({ sq: h.m.to }, CL[h.c]));
  } else if (v.mode === 'reply') {
    show(board, h.fa, { last: h.m, lock: true, anim: { move: h.m } });
    if (h.c && CL[h.c]) board.setBadge(Object.assign({ sq: h.m.to }, CL[h.c]));
    const r = j && j.a1 && firstOf(j.a1[1]); if (r) board.setAuto([{ u: r, c: ORANGE, o: 0.9, w: 15 }]);
  } else if (v.mode === 'line') {
    const L = lines(h)[v.k]; if (!L) return;
    const at = v.s ? L.moves[v.s - 1] : null, nx = L.moves[v.s], back = v.ps != null && v.ps > v.s ? L.moves[v.s] : null;
    show(board, at ? at.fa : h.f, { last: at ? at.m : prev, lock: true, anim: back ? { move: { from: back.m.to, to: back.m.from } } : at ? { move: at.m } : null });
    v.ps = v.s;
    if (nx) board.setAuto([{ u: nx.u, c: nx.m.color === h.m.color ? GREEN : ORANGE, o: 0.9, w: 15 }]);
  } else {
    // from the position after the move, the piece slides back to where it came from
    show(board, h.f, { last: prev, lock: true, anim: { move: { from: h.m.to, to: h.m.from } } });
    const A = [];
    if (j && j.best && j.best !== h.m.uci) A.push({ u: h.m.uci, c: RED, o: 0.65, w: 11 });
    if (j && j.best) A.push({ u: j.best, c: GREEN, o: 0.9, w: 15 });
    board.setAuto(A);
  }
}
function unlook() {
  if (!Q || !Q.view) return;
  Q.view = null;
  show(board, Q.fen, { last: Q.last, lock: true });
}
// the eval bar beside the board: only once the game is over, for the position shown
function evOn(on) { $('#coWrap').classList.toggle('one', !on); if (on) evPaint(); }
function evPaint() {
  const eb = $('#coEvb'); if (!Q || !Q.over || !eb) return;
  const p = posOf(Q.view), fen = p ? Q.hist[p - 1].fa : Q.start, a = Q.an ? Q.an[p] : undefined, flip = Q.you === 'b';
  let w = 0.5, t = '';
  if (a === null) { const c = C(fen); if (c.in_checkmate()) { w = stm(fen) === 'w' ? 0 : 1; t = '#'; } else t = '½'; }
  else if (a) { const s = sc(a[0]), ws = Wof(s); w = stm(fen) === 'w' ? ws : 1 - ws; t = s.mate != null ? 'M' + Math.abs(s.mate) : Math.abs(s.cp / 100).toFixed(1); }
  eb.classList.toggle('fl', flip); eb.classList.toggle('wait', a === undefined);
  eb.querySelector('i').style.transform = 'scaleY(' + w + ')';
  const sp = eb.querySelector('span'), wl = w >= 0.5;
  sp.textContent = t; sp.className = wl ? 'onw' : 'onb'; sp.style.top = (wl === flip) ? '0' : 'auto'; sp.style.bottom = (wl === flip) ? 'auto' : '0';
  eb.setAttribute('aria-label', 'Evaluation: ' + (w >= 0.5 ? 'White' : 'Black') + ' ' + Math.round(Math.max(w, 1 - w) * 100) + '% to win');
}

/* ---------- drawing ---------- */
const evalTxt = s => s.mate != null ? (s.mate > 0 ? 'M' : '−M') + Math.abs(s.mate) : (s.cp > 0 ? '+' : s.cp < 0 ? '−' : '') + Math.abs(s.cp / 100).toFixed(Math.abs(s.cp) >= 1000 ? 0 : 1);
const flipS = s => s.mate != null ? { mate: -s.mate } : { cp: -s.cp };
// one move's accuracy, shared with the game review
const moveAcc = (j, h) => moveAccuracy((j.Wb - j.Wa) * 100, h ? cpDropOf(j.a0, h.f, j.a1, h.fa) : 0);
const lineStr = mv => mv.map((m, x) => !x || stm(m.fb) === 'w' ? numSan(m.fb, m.san) : m.san).join(' ');
const dot = c => '<i class="dot ' + c + '" aria-hidden="true"></i>';
const CHEV = d => '<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18"><path d="' + (d < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7') + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// ' in' the first time a part of the panel shows (or shows something new), so it slides in once, not on every redraw
function enter(part, key) { const k = String(key); if (shown[part] === k) return ''; shown[part] = k; return ' in'; }
const bar = (v, cls = '') => '<div class="co-bar2' + cls + '"><i style="width:' + Math.max(2, Math.min(100, v)).toFixed(0) + '%"></i></div>';

function moveCard(v) {
  const h = Q.hist[v.i], j = h.j; if (!j) return '';
  const san = numSan(h.f, h.m.san), best = j.best && j.best !== h.m.uci ? j.best : '', mine = h.mine;
  const now = j.a1 ? flipS(sc(j.a1[0])) : null, sb = j.a0 ? sc(j.a0[0]) : null, rep = j.a1 && firstOf(j.a1[1]);
  // scores from your side
  const mineS = s => s && (mine ? s : flipS(s));
  let rows = '<div class="co-row">' + dot(best ? 'r' : 'g') + '<span class="k">' + (mine ? 'You played' : charOf(Q.kind).name + ' played') + '</span><b>' + esc(san) + ' ' + badge(h.c) + '</b><span class="ev">' + (now ? evalTxt(mineS(now)) : '') + '</span>' +
    (h.c && CL[h.c] ? '<span class="id">' + esc(CL[h.c].n) + (best ? '' : ': the engine’s choice too') + '</span>' : '') + '</div>';
  if (best) { const id = ideaOf(h.f, best); rows += '<div class="co-row">' + dot('g') + '<span class="k">Best</span><b>' + esc(j.bst) + '</b><span class="ev">' + (sb ? evalTxt(mineS(sb)) : '') + '</span>' + (id ? '<span class="id">It ' + esc(id) + '.</span>' : '') + '</div>'; }
  if (rep) { const id = ideaOf(h.fa, rep); rows += '<div class="co-row">' + dot('o') + '<span class="k">Best answer</span><b>' + esc(numSan(h.fa, sanOf(h.fa, rep))) + '</b><span class="ev"></span>' + (id ? '<span class="id">It ' + esc(id) + '.</span>' : '') + '</div>'; }
  const context = Q.rep?.g?.ctx[v.i];
  const tactic = context && tacticText(context, h.c);
  if (tactic) rows += '<p class="co-cost">' + esc(tactic) + '</p>';
  const cost = best ? '<p class="co-cost">Winning chances for ' + (mine ? 'you' : charOf(Q.kind).name) + ' <b>' + Math.round(j.Wb * 100) + '%</b> → <b>' + Math.round(j.Wa * 100) + '%</b> · move accuracy <b>' + moveAcc(j, h).toFixed(0) + '</b></p>' : '';
  const seg = [['after', 'The move'], ['better', best ? 'Best move' : 'Arrows'], ['reply', 'Best answer']].map(([m, n]) => '<button type="button" data-co="mode" data-m="' + m + '" aria-pressed="' + (v.mode === m) + '">' + n + '</button>').join('');
  const leg = v.mode === 'reply' ? '<span>' + dot('o') + 'the best answer to it</span>' : v.mode === 'line' ? '<span>' + dot('g') + 'the side to move</span><span>' + dot('o') + 'the other side</span>'
    : v.mode === 'better' ? (best ? '<span>' + dot('g') + 'best move</span><span>' + dot('r') + 'move played</span>' : '<span>' + dot('g') + 'move played, the best one</span>') : '';
  const L = lines(h);
  let lns = '';
  if (L.length) {
    lns = '<h4>Engine’s top moves here</h4><ol class="co-lines">' + L.map((l, k) => '<li><button type="button" data-co="line" data-k="' + k + '" aria-pressed="' + (v.mode === 'line' && v.k === k) + '"><b class="ev">' + evalTxt(mineS(l.s)) + '</b><span>' + esc(lineStr(l.moves)) + '</span></button></li>').join('') + '</ol>';
    if (v.mode === 'line' && L[v.k]) {
      const mv = L[v.k].moves;
      lns += '<div class="co-step" role="group" aria-label="Step through the line"><button type="button" data-co="step" data-d="-1" aria-label="Previous move"' + (v.s ? '' : ' disabled') + '>' + CHEV(-1) + '</button><div class="co-sm">' +
        '<button type="button" data-co="stepto" data-s="0" class="' + (v.s ? '' : 'on') + '">Start</button>' +
        mv.map((m, x) => '<button type="button" data-co="stepto" data-s="' + (x + 1) + '" class="' + (v.s === x + 1 ? 'on' : '') + '">' + esc(!x || stm(m.fb) === 'w' ? numSan(m.fb, m.san) : m.san) + '</button>').join('') +
        '</div><button type="button" data-co="step" data-d="1" aria-label="Next move"' + (v.s < mv.length ? '' : ' disabled') + '>' + CHEV(1) + '</button></div>';
    }
  }
  const ttl = san + (mine ? ' · your move' : ' · ' + charOf(Q.kind).name + '’s move');
  return '<section class="co-card' + enter('card', v.i + v.mode + v.k) + '" aria-label="' + esc(ttl) + '"><h3>' + esc(ttl) + '</h3>' + rows + cost +
    '<div class="co-seg" role="group" aria-label="Show on the board">' + seg + '</div>' + (leg ? '<p class="co-leg">' + leg + '</p>' : '') + lns + '</section>';
}
function openingName() {
  if (Q.start !== START) return '';
  for (let i = Q.hist.length - 1; i >= 0; i--) {
    const hit = openingAt(Q.hist[i].fa, i + 1);
    if (hit) return hit.name;
  }
  return '';
}
// the pieces each side has taken, and who is ahead in material
const GLYPH = { w: { p: '♙', n: '♘', b: '♗', r: '♖', q: '♕' }, b: { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' } }, FULL = { p: 8, n: 2, b: 2, r: 2, q: 1 };
function taken(fen, color) {   // pieces of `color` missing from the board
  const have = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const ch of fen.split(' ')[0]) { const t = ch.toLowerCase(); if (t in have && (ch === t) === (color === 'b')) have[t]++; }
  return ['q', 'r', 'b', 'n', 'p'].map(t => GLYPH[color][t].repeat(Math.max(0, FULL[t] - have[t]))).join('');
}
function drawBars() {
  const c = charOf(Q.kind), them = Q.you === 'w' ? 'b' : 'w', fen = Q.view ? (posOf(Q.view) ? Q.hist[posOf(Q.view) - 1].fa : Q.start) : Q.fen, d = mat(fen, Q.you);
  const capt = (col, lead) => '<span class="co-capt" aria-label="Pieces taken">' + taken(fen, col) + (lead > 0 ? '<b>+' + lead + '</b>' : '') + '</span>';
  $('#coTop').innerHTML = '<span class="co-who"><span class="co-pav" style="--bc:' + c.col + '">' + c.svg + '</span><b>' + esc(c.name) + '</b><span class="mu">(' + esc(String(Q.elo)) + ')</span></span>' + capt(Q.you, -d);
  $('#coBot').innerHTML = '<span class="co-who"><span class="co-pav you" aria-hidden="true">' + esc(((S.me && S.me[0]) || 'You')[0].toUpperCase()) + '</span><b>' + esc((S.me && S.me[0]) || 'You') + '</b><span class="mu">· ' + (Q.you === 'w' ? 'White' : 'Black') + '</span></span>' + capt(them, d);
}
// during the game: the game so far (no evaluation, no move ratings)
function gameCard() {
  const rows = [], op = openingName(), d = mat(Q.fen, Q.you);
  if (Q.info) rows.push(['Game', esc(Q.info)]);
  if (op) rows.push(['Opening', esc(op)]);
  rows.push(['Moves', String(Math.ceil(Q.hist.filter(h => h.mine).length))]);
  rows.push(['Material', '<span title="Pawn 1, knight and bishop 3, rook 5, queen 9">' + (d ? 'You’re ' + (d > 0 ? 'up ' : 'down ') + plural(Math.abs(d), 'point') : 'Even') + '</span>']);
  if (Q.kind === 'rematch' && Q.slip) {
    const sl = Q.slip, no = sl.f.split(' ')[5] || '';
    rows.push(['The moment', 'move ' + no + ' · ' + (Q.script ? (Q.si < sl.k ? 'coming up in ' + plural(Math.ceil((sl.k - Q.si) / 2), 'move') : 'now') : 'passed')]);
  } else if (Q.kind === 'opening' && Q.tree) rows.push(['Moves from', plural(Q.tree.games, 'game') + ' of yours · ' + (Q.left ? 'used up' : 'still following them')]);
  return '<section class="co-card' + enter('game', 1) + '" aria-label="This game"><h3>This game</h3><dl class="co-kv">' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl></section>';
}
// after the game: the game review, chess.com-style
function repCard() {
  const R = Q.rep; if (!R) return '';
  if (R.err) return '<section class="co-card"><h3>Game review</h3><p class="mu">The engine couldn’t go through this game.</p></section>';
  if (!R.sum) return '<section class="co-card' + enter('rep', 'p') + '" aria-label="Game review"><h3>Game review</h3><p class="mu sm">Going through the game: ' + R.done + ' of ' + R.n + ' positions</p><div class="co-prog" role="progressbar" aria-valuemin="0" aria-valuemax="' + R.n + '" aria-valuenow="' + R.done + '"><i style="transform:scaleX(' + (R.done / Math.max(1, R.n)).toFixed(4) + ')"></i></div>' + skel('report') + '</section>';
  const { g, sum } = R, me = Q.you, op = me === 'w' ? 'b' : 'w', acc = sum.acc || {}, gr = g.grate || {}, c = charOf(Q.kind);
  const pl = (who, col) => '<div class="co-pl"><span class="co-pav' + (who ? '" style="--bc:' + c.col + '">' + c.svg : ' you">' + esc(((S.me && S.me[0]) || 'You')[0].toUpperCase())) + '</span><b>' + (who ? esc(c.name) : 'You') + '</b>' +
    '<span class="co-big' + (who ? ' th' : '') + '">' + (acc[col] != null ? acc[col].toFixed(1) : '–') + '</span><span class="mu sm">Accuracy</span>' + bar(acc[col] || 0, who ? ' th' : '') +
    '<span class="co-gr" title="A rough estimate for this game, based mainly on accuracy."><span class="mu sm">Game estimate</span><b>' + (gr[col] ?? '–') + '</b></span></div>';
  let h = '<section class="co-card co-rep' + enter('rep', 'd' + (Q.rid || '')) + '" aria-label="Game review"><h3>Game review</h3><div class="co-vs">' + pl(0, me) + pl(1, op) + '</div>';
  const cls = ORD.filter(k => CL[k]);
  h += '<table class="co-rt"><thead><tr><th>Move ratings</th><th class="num">You</th><th class="num">' + esc(c.name) + '</th></tr></thead><tbody>' + cls.map(k => { const a = (sum.cnt[me] || {})[k] || 0, b = (sum.cnt[op] || {})[k] || 0; return '<tr' + (a || b ? '' : ' class="z"') + '><td>' + badge(k) + ' ' + CL[k].n + '</td><td class="num">' + a + '</td><td class="num">' + b + '</td></tr>'; }).join('') + '</tbody></table>';
  const ph = sum.ph && sum.ph[me];
  if (ph && ph.some(x => x != null)) h += '<h4>Your accuracy by phase</h4>' + PHASES.map((n, k) => ph[k] == null ? '' : '<div class="co-ph"><span>' + n + '</span>' + bar(ph[k]) + '<b>' + ph[k].toFixed(0) + '</b></div>').join('');
  if (Q.target) h += '<p class="co-tgt ' + (Q.target.bad ? 'bad' : 'good') + '">' + (Q.target.same ? 'You played the same move as in your real game at the key moment.' : Q.target.bad ? 'You found a different move at the key moment, but it wasn’t good either.' : 'Fixed: you avoided your old mistake at the key moment.') + '</p>';
  const item = (b, mineToo) => {
    const nx = g.cls[b.k + 1], fate = mineToo || !nx ? '' : nx === 'miss' ? ' · you missed the chance' : KEY[nx] || nx === 'inaccuracy' ? ' · you didn’t take advantage' : ' · you answered well';
    return '<li><button type="button" class="co-km" data-co="look" data-m="better" data-i="' + b.k + '"><span><b>' + esc(numSan(b.f, sanOf(b.f, b.u))) + '</b> ' + badge(b.c) + ' <span class="mu">' + CL[b.c].n + (mineToo && b.code && TAGS[b.code] && b.code !== 'positional' ? ': ' + TAGS[b.code].toLowerCase() : '') + fate + '</span></span>' +
      (b.b ? '<span class="co-bt">' + dot('g') + 'best ' + esc(numSan(b.f, sanOf(b.f, b.b))) + '</span>' : '') + '</button></li>';
  };
  const col = b => g.moves[b.k] && g.moves[b.k].color, mineB = sum.bad.filter(b => col(b) === me).slice(0, 4), theirB = sum.bad.filter(b => col(b) === op).slice(0, 3);
  h += '<h4>Key moments</h4>' + (mineB.length ? '<ol class="co-kml">' + mineB.map(b => item(b, true)).join('') + '</ol>' : '<p class="mu sm">No mistakes from you: every move held up.</p>');
  if (theirB.length) h += '<h4>' + esc(c.name) + '’s mistakes</h4><ol class="co-kml">' + theirB.map(b => item(b, false)).join('') + '</ol>';
  const tags = Object.entries((g.tags || {})[me] || {}).filter(([k]) => k !== 'positional').sort((a, b) => b[1] - a[1]);
  if (tags.length) { const [k, n] = tags[0]; h += '<p class="co-work"><span>Work on: <b>' + esc((TAGS[k] || k).toLowerCase()) + '</b>' + (n > 1 ? ' (' + n + ' times this game)' : '') + '.</span>' + (TX[k] ? ' <button type="button" class="sm" data-co="tx" data-f="' + TX[k] + '">Puzzles for this</button>' : '') + '</p>'; }
  return h + '</section>';
}
function drawPlay(quiet) {
  if (!Q) return;
  const c = charOf(Q.kind), your = stm(Q.fen) === Q.you, v = Q.view, ready = Q.rep && Q.rep.sum;
  drawBars();
  const status = Q.over ? 'Game over' : Q.busy ? c.name + ' is thinking…' : your ? 'Your move' : c.name + ' to move';
  $('#coHead').innerHTML = '<div class="tx-hd"><div class="co-hdn"><span class="co-pav lg" style="--bc:' + c.col + '">' + c.svg + '</span><div><h2>' + esc(c.name) + ' <span class="co-eb">' + esc(String(Q.elo)) + '</span></h2><p class="mu sm">' + esc(c.role) + ' · ' + status + '</p></div></div>' +
    '<div class="bt"><button type="button" class="icon" data-co="voice" aria-pressed="' + (S.voice !== false) + '" aria-label="Voices" title="Voices ' + (S.voice !== false ? 'on' : 'off') + '">' + SPK(S.voice !== false) + '</button><button type="button" class="sm" data-co="back">Back to Coach</button></div></div>';
  let body;
  if (!Q.over) {
    const canBack = Q.hist.some(h => h.mine);
    body = '<div class="co-chat"><span class="co-pav xl" style="--bc:' + c.col + '">' + c.svg + '</span><div class="bubble"><p class="ch-tx' + enter('chat', Q.chat ? Q.chat.text + Q.said : '') + '">' + esc(Q.chat ? Q.chat.text : '…') + '</p></div></div>' +
      '<div class="bt"><button type="button" data-co="takeback" title="Take back your last move (← key)"' + (canBack ? '' : ' disabled') + '><kbd aria-hidden="true">←</kbd> Take back</button>' + (Q.hist.length ? '<button type="button" data-co="resign">Resign</button>' : '') + '<button type="button" data-co="again">Restart</button></div>' + gameCard();
  } else {
    const crab = Q.crab ? Q.crab.text : Q.over;
    body = '<div class="coach"><div class="crabrow"><div class="crab m-' + (Q.res === 'w' ? 'wow' : Q.res === 'l' ? 'hmm' : 'happy') + (quiet ? '' : ' hop') + '" role="img" aria-label="Coach avatar">' + CRAB_SVG() + '</div><div class="bubble"><p class="ch-tx' + enter('crab', crab) + '"><b>' + esc(Q.over) + '</b> ' + (crab !== Q.over ? esc(crab) : '') + '</p></div></div>' +
      '<div class="bt"><button type="button" class="pri" data-co="analyse"' + (ready && Q.rid ? '' : ' disabled') + ' title="Open the game in Review: evaluation graph, a note on every move, deeper analysis">Analyse</button><button type="button" data-co="again">Play again</button>' + (Q.kind === 'rematch' ? '<button type="button" data-co="next">Next mistake</button>' : '') + (v ? '<button type="button" data-co="unlook">Final position</button>' : '') + '</div></div>' +
      (v && v.mode !== 'start' && Q.hist[v.i] ? moveCard(v) : '') + repCard();
  }
  $('#coBody').innerHTML = body;
  // the moves; after the game each one opens on the board
  let h = '', n0 = Q.hist.length ? +(Q.hist[0].f.split(' ')[5] || 1) : 1;
  Q.hist.forEach((x, i) => {
    const w = stm(x.f) === 'w', no = +(x.f.split(' ')[5] || n0);
    if (w || i === 0) h += '<span class="no">' + no + (w ? '.' : '…') + '</span>';
    const bg = Q.over && x.c && x.c !== 'good' && x.c !== 'excellent' ? badge(x.c) : '';
    const nw = i === Q.hist.length - 1 && shown.n !== Q.hist.length ? ' new' : '';
    h += Q.over ? '<button type="button" class="co-m' + (x.mine ? ' me' : '') + (v && v.i === i && v.mode !== 'start' ? ' on' : '') + '" data-co="look" data-i="' + i + '" title="See this move on the board">' + esc(x.m.san) + bg + '</button>'
      : '<span class="co-m' + (x.mine ? ' me' : '') + nw + '">' + esc(x.m.san) + '</span>';
  });
  shown.n = Q.hist.length;
  $('#coMoves').innerHTML = h ? '<h3 class="co-mh">Moves' + (Q.over ? ' <span class="mu sm">· click a move, or use ← →</span>' : '') + '</h3><div class="co-ml">' + h + '</div>' : '';
  evPaint();
}
