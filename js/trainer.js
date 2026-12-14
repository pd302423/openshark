// Coach: what your analysed games say about how you play (style, weaknesses, strengths, openings), and
// training bots built from your own mistakes:
//  - Rematch: replays one of your games up to where you went wrong and watches whether you repeat it;
//  - Leak hunter: plays full games, sets traps of the kind you fall for, and stops you at every mistake;
//  - Opening sparring: plays the replies your opponents really played, in your worst-scoring openings;
//  - Win the won game: starts where you were winning but didn't win, against a bot that defends well.
// Every move you make is checked by the engine: a mistake pauses the game with what went wrong and what
// you should have played, and you can take it back.
import { $, esc, bus, plural, niceDate } from './util.js';
import { S, setS } from './settings.js';
import { db } from './store.js';
import { C, stm, numSan, sanOf, oth, uo, rec, sc, Wof, mat, flipF, getMe, setMe } from './chessx.js';
import { BK, bookKey } from './book.js';
import { play } from './sound.js';
import { CRAB_SVG } from './crab.js';
import { TAGS, ideaOf } from './coach.js';
import { CL, KEY, ORD, FINE, reviewGame, summary, PHASES } from './classify.js';
import { review } from './review.js';
import { parseGame } from './pgn.js';
import { gatherAll, profile } from './insights.js';
import { makeBoard, show, apply, judge, Bot, LEVELS } from './practice.js';
import { evx } from './analyzer.js';

let shown = {};   // what the panel showed last, so only new things animate in
let G = [], PR = null, getGames = () => [], board = null, bot = null, Q = null, stale = true, loading = null, drills = null;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BOTS = [
  ['rematch', 'Rematch', 'Replays one of your games up to the moment you went wrong, then watches whether you make the same mistake again. If you do, it stops you and shows what to play instead.'],
  ['leak', 'Leak hunter', 'Plays full games and sets traps of the kind you fall for most. Every move you make is checked, and a mistake stops the game so you can see what went wrong and take it back.'],
  ['opening', 'Opening sparring', 'Plays the replies your opponents actually played against you, in the openings where you score worst, so you practise the lines you really meet.'],
  ['convert', 'Win the won game', 'Starts from positions in your games where you were clearly winning but didn’t win. Finish the job against a bot that defends well.'],
];
// which puzzles in Tactics train each kind of mistake
const TX = { hung: 'threat', 'fork-allowed': 'threat', 'material-allowed': 'threat', 'mate-allowed': 'threat', 'mate-missed': 'mate', 'capture-missed': 'free', 'fork-missed': 'fork', 'material-missed': 'missed' };
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const pct1 = r => (r * 100).toFixed(r < 0.1 ? 1 : 0) + '%';
const pick = a => a[Math.floor(Math.random() * a.length)];

export const trainer = {
  get game() { return Q; },
  init(o) {
    getGames = o.games;
    board = makeBoard($('#coBoard'), userMove, { onPremove: p => { if (Q) Q.pre = p; } });
    $('#vCoach').addEventListener('click', onClick);
    $('#vCoach').addEventListener('change', e => {
      if (e.target.id === 'coElo') { setS('botElo', +e.target.value || 0); drawReport(); }
      if (e.target.id === 'coPre') setS('premove', e.target.checked);
      if (e.target.id === 'coSide') setS('botSide', e.target.value);
      if (e.target.id === 'coCheck') setS('coachCheck', e.target.checked);
    });
    bus.on('library', () => { stale = true; });
  },
  async show() {
    if (!drills) drills = (await db.blob('drills').catch(() => null)) || {};
    if (Q) { drawPlay(); return; }
    if (stale || !PR) await refresh();
    drawReport();
  },
};
const saveDrills = () => db.setBlob('drills', drills).catch(() => {});

async function refresh() {
  if (loading) return loading;
  loading = (async () => {
    stale = false;
    $('#coReport').innerHTML = '<div class="vh"><h1>Coach</h1></div><p class="mu">Reading your games…</p>';
    G = await gatherAll(getGames(), (d, n) => { const el = $('#coReport .mu'); if (el) el.textContent = 'Reading your games… ' + Math.round(100 * d / n) + '%'; });
    PR = profile(G);
  })().finally(() => { loading = null; });
  return loading;
}
function myElo() {
  const x = G.find(g => g.r.welo || g.r.belo); if (!x) return 800;
  return +(x.st.me === 'w' ? x.r.welo : x.r.belo) || 800;
}
const level = () => S.botElo || LEVELS.reduce((b, l) => Math.abs(l[0] - (myElo() + 100)) < Math.abs(b - (myElo() + 100)) ? l[0] : b, 800);
// How your opponents really play, from your last 60 analysed games: how often a move of theirs was a blunder, a mistake or an
// inaccuracy, how often they missed a chance you gave them, and their usual rating.
function oppStyle() {
  let n = 0, mine = 0; const c = {}, elo = [];
  for (const x of G.slice(0, 60)) {
    const s = x.r.sum; if (!s || !s.cnt || !s.moves) continue;
    const me = x.st.me, op = me === 'w' ? 'b' : 'w';
    n += s.moves[op] || 0;
    for (const [k, v] of Object.entries(s.cnt[op] || {})) c[k] = (c[k] || 0) + v;
    mine += ((s.cnt[me] || {}).mistake || 0) + ((s.cnt[me] || {}).blunder || 0);
    const e = +(op === 'w' ? x.r.welo : x.r.belo); if (e) elo.push(e);
  }
  if (n < 30) return null;   // too few of their moves to go by
  elo.sort((a, b) => a - b);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  return { blunder: (c.blunder || 0) / n, mistake: (c.mistake || 0) / n, inacc: (c.inaccuracy || 0) / n,
    miss: clamp(mine ? (c.miss || 0) / mine : 0.3, 0.05, 0.8), elo: elo.length ? elo[elo.length >> 1] : 0, games: Math.min(60, G.length) };
}
// the bot for a training game: like your opponents unless you picked a strength (Win the won game is always strong)
function makeBot(kind) {
  if (kind === 'convert') return new Bot(Math.max(S.botElo || 0, 1500));
  const st = S.botElo ? null : oppStyle();
  return st ? new Bot(st.elo || level(), st) : new Bot(level());
}

/* ---------- the report ---------- */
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
function drawReport() {
  const box = $('#coReport'); $('#coPlay').hidden = true; box.hidden = false;
  if (!PR) {
    const anyMe = S.me && S.me.length;
    box.innerHTML = '<div class="vh"><h1>Coach</h1></div><div class="card"><p>' + (anyMe ? 'The coach learns from your analysed games. Analyse some in the Library (Batch analysis does many at once), then come back.' : 'Tell me your chess.com or lichess username in Settings, so I know which side you played.') + '</p><div class="bt">' + (anyMe ? '<button type="button" class="pri" data-co="library">Go to the Library</button>' : '<button type="button" class="pri" data-co="settings">Open Settings</button>') + '</div></div>' + botsCard();
    return;
  }
  const P = PR, L = leaks(), top = L[0];
  const phase = ['Opening', 'Middlegame', 'Endgame'].map((n, i) => P.ph[i] == null ? '' : '<div class="co-ph"><span>' + n + '</span><div class="co-bar"><i style="width:' + Math.max(4, P.ph[i]).toFixed(0) + '%"></i></div><b>' + P.ph[i].toFixed(0) + '</b></div>').join('');
  const strengths = [];
  const [o, m, e] = P.ph; if (o != null) { const i = [o, m, e].indexOf(Math.max(o, m, e)); strengths.push('Your best phase is the ' + ['opening', 'middlegame', 'endgame'][i] + ' (accuracy ' + Math.max(o, m, e).toFixed(0) + ').'); }
  const good = P.openings.filter(x => x.n >= 3).sort((a, b) => b.score - a.score)[0];
  if (good && good.score >= 0.55) strengths.push('You score ' + Math.round(good.score * 100) + '% with the ' + good.name + ' as ' + (good.side === 'w' ? 'White' : 'Black') + ' (' + plural(good.n, 'game') + ').');
  if (P.losing >= 3 && P.saved) strengths.push('You saved ' + P.saved + ' of ' + P.losing + ' clearly lost games: you keep fighting.');
  if (P.castleRate >= 80) strengths.push('You castle in ' + P.castleRate + '% of your games. Good king safety habits.');
  if (P.perGameBlunders < 1) strengths.push('Fewer than one blunder per game on average.');
  const ops = P.openings.slice(0, 8);
  const d = Object.values(drills), fixed = d.filter(x => x.fix > 0).length, rep = d.filter(x => x.rep > 0 && !x.fix).length;
  box.innerHTML = '<div class="vh"><h1>Coach</h1><span class="mu">From ' + plural(P.n, 'analysed game') + ' · ' + P.res.w + ' won, ' + P.res.d + ' drawn, ' + P.res.l + ' lost' + (P.acc != null ? ' · average accuracy ' + P.acc.toFixed(1) : '') + '</span></div>' +
    '<div class="co-grid">' +
    '<section class="card co-style"><h3>Your play style</h3><div class="co-traits">' + P.traits.map(t => '<span class="chip">' + esc(t.k) + '</span>').join('') + '</div><ul class="co-why">' + P.traits.map(t => '<li><b>' + esc(t.k) + ':</b> ' + esc(t.why) + '</li>').join('') + '</ul></section>' +
    '<section class="card"><h3>What to work on</h3>' + (L.length ? '<p class="mu sm">The tactical reasons behind your mistakes and blunders, most common first.</p><ol class="co-leaks">' + L.slice(0, 4).map((x, i) => '<li><div><b>' + esc(TAGS[x.k] || x.k) + '</b> <span class="mu sm">' + plural(x.n, 'time') + ' · ' + x.share + '% of your mistakes</span> ' + trend(x.k) + '</div><div class="bt">' + (TX[x.k] ? '<button type="button" class="sm' + (i ? '' : ' pri') + '" data-co="tx" data-f="' + TX[x.k] + '">Puzzles for this</button>' : '') + '<button type="button" class="sm" data-co="play" data-k="' + (/missed$/.test(x.k) ? 'rematch' : 'leak') + '" data-code="' + esc(x.k) + '">Train with a bot</button></div></li>').join('') + '</ol>' : '<p class="mu">No tactical mistakes found yet.</p>') +
    '<p class="mu sm">' + P.blunders + ' blunders and ' + P.mistakes + ' mistakes or misses in ' + plural(P.n, 'game') + ' (' + (P.perGameBlunders).toFixed(1) + ' blunders a game).' + (P.winning ? ' Clearly winning in ' + P.winning + ' games, won ' + (P.winning - P.thrown) + '.' : '') + '</p></section>' +
    '<section class="card"><h3>Accuracy by phase</h3>' + (phase || '<p class="mu">Not enough data yet.</p>') + (strengths.length ? '<h4>Your strengths</h4><ul class="co-why">' + strengths.map(s => '<li>' + esc(s) + '</li>').join('') + '</ul>' : '') + '</section>' +
    '<section class="card"><h3>Your openings</h3><table class="co-op"><thead><tr><th>Opening</th><th>As</th><th class="num">Games</th><th class="num">Score</th><th class="num">Accuracy</th><th></th></tr></thead><tbody>' +
    ops.map(x => '<tr><td>' + esc(x.name) + '</td><td>' + (x.side === 'w' ? 'White' : 'Black') + '</td><td class="num">' + x.n + '</td><td class="num ' + (x.score >= 0.55 ? 'good' : x.score < 0.4 ? 'bad' : '') + '">' + Math.round(x.score * 100) + '%</td><td class="num">' + (x.acc != null ? x.acc.toFixed(0) : '–') + '</td><td>' + (x.n >= 2 ? '<button type="button" class="sm" data-co="play" data-k="opening" data-op="' + esc(x.side + '|' + x.name) + '">Spar</button>' : '') + '</td></tr>').join('') + '</tbody></table></section>' +
    botsCard(top) +
    '<section class="card"><h3>Your mistakes, re-tested</h3>' + (d.length ? '<p>' + plural(d.length, 'mistake') + ' re-tested with the Rematch bot: <b>' + fixed + '</b> fixed' + (rep ? ', <b>' + rep + '</b> still repeated' : '') + '.</p>' : '<p class="mu">Play the Rematch bot to re-test the positions where you went wrong. Each one is marked fixed when you find a good move instead.</p>') + '</section>' +
    '</div>';
}
function botsCard(top) {
  const st = G.length ? oppStyle() : null, cur = S.botElo || (st ? 0 : level());
  const like = st ? '<option value="0"' + (cur ? '' : ' selected') + '>Like your opponents' + (st.elo ? ' (about ' + st.elo + ')' : '') + '</option>' : '';
  return '<section class="card co-bots"><h3>Practise with bots</h3><div class="co-set"><label>Bot strength<select id="coElo">' + like + LEVELS.map(([v, n]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label>You play<select id="coSide">' + [['r', 'Either colour'], ['w', 'White'], ['b', 'Black']].map(([v, n]) => '<option value="' + v + '"' + ((S.botSide || 'r') === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label class="co-ck"><input type="checkbox" id="coCheck"' + (S.coachCheck !== false ? ' checked' : '') + '> Check every move I make</label>' +
    '<label class="co-ck"><input type="checkbox" id="coPre"' + (S.premove !== false ? ' checked' : '') + '> Premoves</label></div>' +
    (st && !S.botElo ? '<p class="mu sm co-like">Like your opponents: from your last ' + plural(st.games, 'analysed game') + ', a move of theirs is a blunder ' + pct1(st.blunder) + ' of the time, a mistake ' + pct1(st.mistake) + ' and an inaccuracy ' + pct1(st.inacc) + ', and they miss ' + Math.round(st.miss * 100) + '% of the chances you give them. The bots play the same way, except Win the won game, which defends well.</p>' : '') +
    '<div class="co-bl">' + BOTS.map(([k, n, d]) => '<div class="co-b"><div class="co-av" aria-hidden="true">' + n[0] + '</div><div><b>' + esc(n) + '</b><p class="mu sm">' + esc(d) + (k === 'leak' && top ? ' Your biggest leak: ' + esc((TAGS[top.k] || '').toLowerCase()) + '.' : '') + '</p></div><button type="button" class="pri sm" data-co="play" data-k="' + k + '">Play</button></div>').join('') + '</div></section>';
}

/* ---------- starting a training game ---------- */
function onClick(e) {
  const b = e.target.closest('[data-co]'); if (!b) return;
  const a = b.dataset.co;
  if (a === 'library') location.hash = 'library';
  else if (a === 'settings') $('#bSettings').click();
  else if (a === 'tx') location.hash = 'tactics/' + b.dataset.f;
  else if (a === 'play') begin(b.dataset.k, { code: b.dataset.code, op: b.dataset.op });
  else if (a === 'back') { stop(); drawReport(); }
  else if (a === 'again' && Q) begin(Q.kind, Q.opt);
  else if (a === 'takeback') takeBack();
  else if (a === 'playon') playOn();
  else if (a === 'look' && Q) look(+b.dataset.i);
  else if (a === 'unlook') { unlook(); drawPlay(true); }
  else if (a === 'mode' && Q && Q.view) { Q.view = { i: Q.view.i, mode: b.dataset.m, k: 0, s: 0 }; paint(); drawPlay(true); }
  else if (a === 'line' && Q && Q.view) { Q.view = { i: Q.view.i, mode: 'line', k: +b.dataset.k, s: 0 }; paint(); drawPlay(true); }
  else if ((a === 'step' || a === 'stepto') && Q && Q.view && Q.view.mode === 'line') {
    const L = lines(Q.hist[Q.view.i])[Q.view.k], n = L ? L.moves.length : 0;
    Q.view.s = Math.max(0, Math.min(n, a === 'step' ? Q.view.s + +b.dataset.d : +b.dataset.s)); paint(); drawPlay(true);
  }
  else if (a === 'next' && Q) begin(Q.kind, Object.assign({}, Q.opt, { skip: Q.slip && Q.slip.gid + '|' + Q.slip.k }));
  else if (a === 'hint' && Q && !Q.over) hint();
  else if (a === 'resign' && Q && !Q.over && !Q.pause) end(true);
  else if (a === 'full' && Q && Q.rep && Q.rep.an) { location.hash = 'review'; review.openPractice(pgnOf(), Q.rep.an); }
}
function stop() { if (bot) { bot.stop(); bot = null; } Q = null; }
const sideFor = () => S.botSide === 'w' || S.botSide === 'b' ? S.botSide : Math.random() < 0.5 ? 'w' : 'b';
const fenAfter = moves => { const c = C(START); for (const u of moves) if (!c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) break; return c.fen(); };

function begin(kind, opt = {}) {
  if (bot) bot.stop();
  bot = makeBot(kind);
  Q = { kind, opt, you: 'w', fen: START, hist: [], last: null, msg: '', mood: 'happy', busy: false, pause: null, over: null, gen: 0, script: null, si: 0, slip: null, tree: null, made: [], view: null, ref: null, ev: null, helped: false };
  if (kind === 'rematch') {
    const slips = G.flatMap(x => x.slips).filter(s => s.line.length >= 2);
    if (!slips.length) { Q = null; alertBox('No mistakes to replay yet: analyse more of your games first.'); return; }
    // your most common kind of mistake first, ones not fixed yet, newer games first
    const freq = {}; for (const s of slips) freq[s.code] = (freq[s.code] || 0) + 1;
    const score = s => (drills[s.gid + '|' + s.k] && drills[s.gid + '|' + s.k].fix ? 50 : 0) + (opt.code && s.code !== opt.code ? 20 : 0) + (s.code === 'positional' ? 8 : 0) - (freq[s.code] || 0) / 10 + Math.random() * 6;
    const list = slips.filter(s => s.gid + '|' + s.k !== opt.skip).sort((a, b) => score(a) - score(b));
    const s = Q.slip = list[0];
    Q.you = s.me;
    const k = s.k, from = Math.max(s.me === 'w' ? 0 : 1, k - 6);
    Q.script = s.line; Q.si = from; Q.fen = fenAfter(s.line.slice(0, from));
    Q.msg = 'Your game vs ' + s.opp + (s.date ? ' (' + niceDate(s.date) + ')' : '') + '. Play your moves from here. I’ll play your opponent’s, and watch what you do ' + (k - from > 1 ? 'in a few moves' : 'next') + '.';
  } else if (kind === 'convert') {
    const wins = G.filter(x => x.win).map(x => x.win);
    if (!wins.length) { Q = null; alertBox('No won positions you didn’t win yet. That’s good news!'); return; }
    const w = Q.win = pick(wins.slice(0, 15));
    Q.you = w.me; Q.fen = w.f;
    Q.msg = 'Your game vs ' + w.opp + (w.date ? ' (' + niceDate(w.date) + ')' : '') + ': you were ' + +(w.adv / 100).toFixed(1) + ' points ahead here, but the game ended in a ' + (w.res === 'd' ? 'draw' : 'loss') + '. Win it this time.';
  } else if (kind === 'opening') {
    let side = opt.op ? opt.op.split('|')[0] : null, name = opt.op ? opt.op.split('|').slice(1).join('|') : null;
    if (!name && PR) { const worst = PR.openings.filter(x => x.n >= 3).sort((a, b) => a.score - b.score)[0] || PR.openings[0]; if (worst) { side = worst.side; name = worst.name; } }
    Q.you = side || sideFor();
    Q.tree = treeFor(Q.you, name);
    Q.msg = name ? (name === 'Unknown opening' ? 'Your games with no opening name' : 'The ' + name) + ', as ' + (Q.you === 'w' ? 'White' : 'Black') + '. I’ll play what your opponents played against you (' + plural(Q.tree.games, 'game') + ').' : 'Let’s play an opening. I’ll follow the moves your opponents chose.';
  } else {
    Q.you = sideFor();
    const L = leaks()[0];
    Q.leak = L ? L.k : '';
    Q.msg = 'You’re ' + (Q.you === 'w' ? 'White' : 'Black') + '. ' + (L ? 'I’ll set traps for your biggest leak: ' + (TAGS[L.k] || '').toLowerCase() + '. ' : '') + 'Every move you make gets checked.';
  }
  Q.mood = 'happy'; Q.start = Q.fen; shown = {};
  board.setPre(null);
  board.flip(Q.you);
  $('#coReport').hidden = true; $('#coPlay').hidden = false;
  show(board, Q.fen, { you: Q.you });
  drawPlay();
  if (stm(Q.fen) !== Q.you) botMove();
}
function alertBox(t) { drawReport(); const c = document.createElement('p'); c.className = 'card co-alert'; c.textContent = t; $('#coReport').prepend(c); }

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
const flipS = s => s.mate != null ? { mate: -s.mate } : { cp: -s.cp };   // a score from the other side's point of view
const afterYou = j => j && j.a1 ? flipS(sc(j.a1[0])) : null;            // how things stand for you after a checked move of yours
async function userMove(from, to, promo) {
  if (!Q || Q.over || Q.busy || Q.pause || Q.view || stm(Q.fen) !== Q.you) { if (Q && Q.view) paint(); else if (Q) show(board, Q.fen, { last: Q.last, you: Q.you, lock: true }); return; }
  const a = apply(Q.fen, from, to, promo);
  if (!a) { show(board, Q.fen, { last: Q.last, you: Q.you }); play('illegal'); return; }
  const f0 = Q.fen, my = ++Q.gen, h = { f: f0, m: a.m, fa: a.fa, mine: true, c: null };
  Q.hist.push(h); Q.fen = a.fa; Q.last = a.m; Q.ref = null;
  show(board, a.fa, { last: a.m, anim: { move: a.m }, lock: true }); play(a.snd);
  allowPre();
  // Rematch: still on your game's moves?
  let target = false;
  if (Q.script) {
    target = Q.slip && Q.si === Q.slip.k;
    if (!target && a.m.uci !== Q.script[Q.si]) { Q.script = null; say('happy', 'You went a different way from your game. Fine: let’s play on from here.'); }
    else Q.si++;
  }
  const check = target || S.coachCheck !== false;
  let j = null;
  if (check) {
    Q.busy = true; if (!target) say('think', 'Checking ' + numSan(f0, a.m.san) + '…', true);
    j = await judge(f0, a.m, a.fa).catch(() => null);
    if (!Q || my !== Q.gen) return;
    Q.busy = false; h.c = j && j.c; h.j = j;
    if (j) { const s = afterYou(j); if (s) Q.ev = s; Q.ref = Q.hist.length - 1; if (!Q.view && CL[j.c]) board.setBadge(Object.assign({ sq: a.m.to }, CL[j.c])); }
  }
  if (target) return atTarget(f0, a, j);
  if (C(Q.fen).game_over()) return end();
  if (j && (KEY[j.c])) return pauseFor(f0, a, j);
  if (j) say(j.c === 'inaccuracy' ? 'hmm' : j.c === 'brilliant' || j.c === 'great' ? 'wow' : 'happy', praise(f0, a, j), true);
  botMove();
}
function praise(f0, a, j) {
  const san = numSan(f0, a.m.san);
  if (j.c === 'brilliant') return san + ' is brilliant!';
  if (j.c === 'great') return san + ': a great move, the only good one.';
  if (j.c === 'best') return pick([san + ' is the best move.', 'Spot on: ' + san + '.', san + ', exactly.']);
  if (j.c === 'inaccuracy') return 'A little loose. ' + (j.should || '') + ' Press “Show the better move” to see it on the board.';
  return pick([san + ' is fine.', 'Good: ' + san + '.', san + ' works.']);
}
// A mistake pauses the game and the board goes back to the position before it: your move in red, the better one in green.
function pauseFor(f0, a, j) {
  Q.pause = { f0, m: a.m, j };
  const usual = Q.leak && j.code === Q.leak ? ' That’s your most common mistake: ' + (TAGS[j.code] || '').toLowerCase() + ' (' + plural(PR.tags[j.code] || 0, 'time') + ' in your games).' : '';
  const again = Q.made.filter(c => c === j.code && j.code !== 'positional').length ? ' You already did this once in this game.' : '';
  Q.made.push(j.code); dropPre();
  Q.view = { i: Q.hist.length - 1, mode: 'better', k: 0, s: 0 };
  say(j.c === 'blunder' ? 'shock' : 'worried', numSan(f0, a.m.san) + ' is ' + (j.c === 'miss' ? 'a miss' : 'a ' + j.c) + '. ' + j.wrong + ' ' + (j.should || '') + usual + again + ' On the board: your move in red, the better one in green.');
  paint();
}
function atTarget(f0, a, j) {
  const s = Q.slip, key = s.gid + '|' + s.k, d = drills[key] || { n: 0, rep: 0, fix: 0 };
  d.n++; d.t = Date.now();
  const same = a.m.uci === s.u, bad = j && (KEY[j.c] || j.c === 'inaccuracy');
  Q.script = null;
  if (same || bad) {
    d.rep++; Q.helped = true; dropPre();
    Q.pause = { f0, m: a.m, j, target: true };
    Q.view = j ? { i: Q.hist.length - 1, mode: 'better', k: 0, s: 0 } : null;
    say(same ? 'shock' : 'worried', (same ? 'You did it again! In the game you played ' + numSan(f0, a.m.san) + ' here too. ' : 'Not this either. ') + (j && j.wrong ? j.wrong + ' ' : '') + (j && j.should ? j.should + ' ' : '') + (j ? 'The green arrow shows it. Take your move back and play it.' : 'Take it back and find a better move.'));
    if (Q.view) paint();
  } else {
    // a move found after being shown the answer doesn't count as fixed
    if (!Q.helped && !(drills[key] && drills[key].fix)) d.fix = 1;
    const was = 'In the game you played ' + numSan(f0, sanOf(f0, s.u)) + ' here: ' + (TAGS[s.code] || 'a ' + s.c).toLowerCase() + '. ';
    if (Q.helped) say('happy', 'That’s the move. ' + was + 'It counts as fixed once you find it without the arrow, so this one will come back.');
    else say('wow', 'Fixed! ' + was + numSan(f0, a.m.san) + (j && (j.c === 'best' || j.c === 'great') ? ' is the best move.' : ' keeps you safe.') + ' Play on against me, or go to your next mistake.');
    botMove();
  }
  drills[key] = d; saveDrills();
  drawPlay();
}
async function botMove() {
  if (!Q || Q.over) return;
  const my = Q.gen, f = Q.fen;
  if (C(f).game_over()) return end();
  Q.busy = true; drawPlay(); allowPre();
  let u = null, why = '';
  if (Q.script && Q.si < Q.script.length) u = Q.script[Q.si];
  else if (Q.tree) {
    const o = Q.tree.t.get(keyNow());
    if (o) { const tot = Object.values(o).reduce((s, v) => s + v, 0); let r = Math.random() * tot; for (const [k, v] of Object.entries(o)) { r -= v; if (r <= 0) { u = k; why = v > 1 ? plural(v, 'opponent') + ' played this against you.' : 'one of your opponents played this.'; break; } } }
    else if (!Q.left && Q.hist.length) { Q.left = true; why = 'That’s the end of the moves from your games. From here I play on my own.'; }
  }
  const t0 = Date.now();
  if (!u) u = await bot.move(f, { traps: Q.kind === 'leak' }).catch(() => null);
  await new Promise(r => setTimeout(r, Math.max(0, 450 - (Date.now() - t0))));
  if (!Q || my !== Q.gen || Q.fen !== f) return;
  Q.busy = false;
  const a = u && apply(f, u);
  if (!a) { end(); return; }
  if (Q.script) Q.si++;
  Q.hist.push({ f, m: a.m, fa: a.fa, mine: false });
  Q.fen = a.fa; Q.last = a.m;
  if (!Q.view) show(board, a.fa, { last: a.m, anim: { move: a.m }, you: Q.you });   // while you look at an earlier move, the board stays there
  play(a.snd);
  // the engine looks at your position while you think; its verdict is the evaluation shown
  const fn = a.fa;
  evx(fn).then(r => { if (Q && Q.fen === fn && r && !Q.busy) { Q.ev = sc(r[0]); drawPlay(true); } }).catch(() => {});
  if (why) { const first = Q.hist.length <= 1 ? Q.msg + ' ' : ''; say('happy', first + (/^one/.test(why) || /^\d/.test(why) ? numSan(f, a.m.san) + ': ' + why : why), true); }
  if (Q.script && Q.slip && Q.si === Q.slip.k) say('hmm', 'This is the position where you went wrong against ' + Q.slip.opp + '. Take your time.', true);
  if (C(Q.fen).game_over()) return end();
  drawPlay();
  firePre();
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
  if (!Q || S.premove === false || Q.over || Q.pause || Q.view || stm(Q.fen) === Q.you) return;
  board.setMovable(Q.you, preDests(Q.fen, Q.you), true);
}
function dropPre() { if (Q) Q.pre = null; board.setPre(null); }
function firePre() {
  const p = Q && Q.pre; if (!p) return;
  dropPre();
  if (Q.view || Q.pause || Q.over || Q.busy || stm(Q.fen) !== Q.you) return;
  if (apply(Q.fen, p.from, p.to, p.promo)) userMove(p.from, p.to, p.promo);   // not legal any more: it is just dropped
}
function takeBack() {
  if (!Q || !Q.pause) return;
  const p = Q.pause; Q.pause = null; Q.view = null; Q.gen++; dropPre();
  Q.hist.pop(); Q.fen = p.f0; Q.last = Q.hist.length ? Q.hist[Q.hist.length - 1].m : null; Q.ref = null;
  if (p.j && p.j.a0) Q.ev = sc(p.j.a0[0]);
  if (p.target) { Q.script = Q.slip.line; Q.si = Q.slip.k; }
  show(board, Q.fen, { last: Q.last, you: Q.you });
  const b = p.j && p.j.best;
  if (b) board.setAuto([{ u: b, c: GREEN, o: 0.8, w: 14 }]);
  say('hmm', 'Your move again. ' + (b ? 'The green arrow is the better move, ' + p.j.bst + ': play it, or find another good move.' : 'Look for a safer move.'));
}
function playOn() {
  if (!Q || !Q.pause) return;
  Q.pause = null; Q.view = null;
  show(board, Q.fen, { last: Q.last, lock: true });
  botMove();
}
function hint() {
  if (Q.busy || stm(Q.fen) !== Q.you) return;
  if (Q.view) unlook();
  say('think', 'Let me look…', true);
  evx(Q.fen).then(a => {
    if (!Q || !a || !a[1] || Q.view) return;
    const u = firstOf(a[1]);
    board.setAuto([{ u, c: GREEN, o: 0.8, w: 14 }]);
    say('hmm', 'Try ' + numSan(Q.fen, sanOf(Q.fen, u)) + ', the green arrow.');
  });
}
function end(resigned) {
  Q.view = null; dropPre(); Q.gen++;
  const c = C(Q.fen), you = Q.you;
  let r = 'Draw.';
  if (resigned) r = 'You resigned.';
  else if (c.in_checkmate()) r = stm(Q.fen) === you ? 'Checkmate. The bot wins this one.' : 'Checkmate! You win.';
  else if (c.in_stalemate()) r = 'Stalemate: a draw.';
  else if (c.insufficient_material()) r = 'Not enough material left: a draw.';
  else if (c.in_threefold_repetition()) r = 'The same position three times: a draw.';
  Q.over = r; Q.resigned = !!resigned; Q.busy = false;
  Q.rep = { done: 0, n: Q.hist.length + 1 };
  say(c.in_checkmate() && stm(Q.fen) !== you ? 'wow' : 'hmm', r + (Q.hist.length ? ' Let me go through the whole game…' : ''));
  show(board, Q.fen, { last: Q.last, lock: true });
  if (Q.hist.length) analyseGame();
}
// The whole game, analysed the way Review does it (most positions were already looked at while you played).
async function analyseGame() {
  const q = Q, fens = [q.start, ...q.hist.map(h => h.fa)], an = [];
  for (let i = 0; i < fens.length; i++) {
    an[i] = await evx(fens[i]).catch(() => undefined);
    if (Q !== q) return;
    q.rep.done = i + 1; if (i % 4 === 3) drawPlay(true);
  }
  if (an.some(a => a === undefined)) { q.rep = { err: true }; drawPlay(true); return; }
  let g; try { g = parseGame(pgnOf()); } catch (e) { q.rep = { err: true }; drawPlay(true); return; }
  g.an = an;
  const old = getMe(); setMe(q.you);
  try { reviewGame(g); } finally { setMe(old); }
  for (let k = 0; k < q.hist.length; k++) {
    const h = q.hist[k];
    if (!h.j) h.j = await judge(h.f, h.m, h.fa).catch(() => null);
    if (Q !== q) return;
    if (g.cls[k]) h.c = g.cls[k];
  }
  const sum = summary(g), me = q.you, op = me === 'w' ? 'b' : 'w';
  q.rep = { g, an, sum };
  const worst = sum.bad.find(b => g.moves[b.k].color === me), acc = sum.acc || {};
  say(q.mood, q.over + (acc[me] != null ? ' Your accuracy: ' + acc[me].toFixed(0) + ', the bot’s: ' + acc[op].toFixed(0) + '.' : '') +
    (worst ? ' Your biggest mistake was ' + numSan(worst.f, sanOf(worst.f, worst.u)) + (worst.b ? '; ' + numSan(worst.f, sanOf(worst.f, worst.b)) + ' was the move' : '') + '. The full report is below.' : ' No mistakes from you this game. Well played!'), true);
}
function pgnOf() {
  const c = C(Q.start); for (const h of Q.hist) c.move(h.m.san);
  const name = (BOTS.find(b => b[0] === Q.kind) || [])[1], me = (S.me && S.me[0]) || 'You', bn = 'OpenShark bot: ' + name, d = new Date(), z = n => String(n).padStart(2, '0');
  const res = Q.resigned ? (Q.you === 'w' ? '0-1' : '1-0') : c.in_checkmate() ? (stm(Q.fen) === 'w' ? '0-1' : '1-0') : c.game_over() ? '1/2-1/2' : '*';
  c.header('Event', 'OpenShark practice', 'Site', 'OpenShark', 'Date', d.getFullYear() + '.' + z(d.getMonth() + 1) + '.' + z(d.getDate()), 'White', Q.you === 'w' ? me : bn, 'Black', Q.you === 'b' ? me : bn, 'Result', res);
  return c.pgn() + (/\s(1-0|0-1|1\/2-1\/2|\*)\s*$/.test(c.pgn()) ? '' : ' ' + res);
}

/* ---------- looking at a move on the board ---------- */
// Q.view = { i: which move, mode: 'better' (the position before it, your move red, the best green) | 'reply' (after it, their best
// answer orange) | 'line' (the engine's line k, stepped through s moves) }
function lines(h) {
  const a = h.j && h.j.a0, out = []; if (!a) return out;
  for (let k = 0; k * 2 + 1 < a.length; k++) {
    const c = C(h.f), mv = [];
    for (const u of String(a[k * 2 + 1] || '').split(' ').filter(Boolean).slice(0, 6)) { const fb = c.fen(), r = c.move(uo(u)); if (!r) break; mv.push({ san: r.san, u, fb, fa: c.fen(), m: rec(r) }); }
    if (mv.length) out.push({ s: sc(a[k * 2]), moves: mv });
  }
  return out;
}
function look(i, mode = 'better') {
  const h = Q && Q.hist[i]; if (!h || !h.j) return;
  Q.view = { i, mode, k: 0, s: 0 };
  paint(); drawPlay(true);
}
function paint() {
  const v = Q && Q.view; if (!v) return;
  const h = Q.hist[v.i], j = h.j, prev = v.i ? Q.hist[v.i - 1].m : null;
  if (v.mode === 'reply') {
    show(board, h.fa, { last: h.m, lock: true, anim: { move: h.m } });
    if (h.c && CL[h.c]) board.setBadge(Object.assign({ sq: h.m.to }, CL[h.c]));
    const r = j.a1 && firstOf(j.a1[1]); if (r) board.setAuto([{ u: r, c: ORANGE, o: 0.9, w: 15 }]);
  } else if (v.mode === 'line') {
    const L = lines(h)[v.k]; if (!L) return;
    const at = v.s ? L.moves[v.s - 1] : null, nx = L.moves[v.s], back = v.ps != null && v.ps > v.s ? L.moves[v.s] : null;
    // stepping forward slides the piece; stepping back slides it home
    show(board, at ? at.fa : h.f, { last: at ? at.m : prev, lock: true, anim: back ? { move: { from: back.m.to, to: back.m.from } } : at ? { move: at.m } : null });
    v.ps = v.s;
    if (nx) board.setAuto([{ u: nx.u, c: nx.m.color === Q.you ? GREEN : ORANGE, o: 0.9, w: 15 }]);
  } else {
    // from the position after the move, the piece slides back to where it came from
    show(board, h.f, { last: prev, lock: true, anim: { move: { from: h.m.to, to: h.m.from } } });
    const A = [];
    if (j.best && j.best !== h.m.uci) A.push({ u: h.m.uci, c: RED, o: 0.65, w: 11 });
    if (j.best) A.push({ u: j.best, c: GREEN, o: 0.9, w: 15 });
    board.setAuto(A);
  }
}
function unlook() {
  if (!Q || !Q.view || Q.pause) return;
  Q.view = null;
  const can = !Q.busy && !Q.over && stm(Q.fen) === Q.you;
  show(board, Q.fen, { last: Q.last, you: can ? Q.you : null, lock: !can });
  allowPre();
}

/* ---------- drawing the game ---------- */
function say(mood, text, quiet) { if (!Q) return; Q.mood = mood; Q.msg = text; drawPlay(quiet); }
const evalTxt = s => s.mate != null ? (s.mate > 0 ? 'M' : '−M') + Math.abs(s.mate) : (s.cp > 0 ? '+' : s.cp < 0 ? '−' : '') + Math.abs(s.cp / 100).toFixed(Math.abs(s.cp) >= 1000 ? 0 : 1);
function evalWords(s) {
  if (s.mate != null) return s.mate > 0 ? 'you have a forced mate' : 'they have a forced mate';
  const a = Math.abs(s.cp), who = s.cp > 0 ? 'you’re' : 'they’re';
  return a < 50 ? 'about equal' : a < 150 ? who + ' slightly better' : a < 400 ? who + ' better' : who + ' winning';
}
// one move's accuracy, the same formula as the game review (lichess's)
const moveAcc = j => { const be = j.Wb * 100, af = j.Wa * 100; return af >= be ? 100 : Math.max(0, Math.min(100, 103.1668100711649 * Math.exp(-0.04354415386753951 * (be - af)) - 3.166924740191411 + 1)); };
const badge = c => c && CL[c] ? '<span class="bg" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '" title="' + CL[c].n + '">' + CL[c].s + '</span>' : '';
const lineStr = mv => mv.map((m, x) => !x || stm(m.fb) === 'w' ? numSan(m.fb, m.san) : m.san).join(' ');
const dot = c => '<i class="dot ' + c + '" aria-hidden="true"></i>';
const CHEV = d => '<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18"><path d="' + (d < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7') + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function moveCard(v) {
  const h = Q.hist[v.i], j = h.j, san = numSan(h.f, h.m.san), best = j.best && j.best !== h.m.uci ? j.best : '', mine = h.mine;
  const now = afterYou(j), sb = j.a0 ? sc(j.a0[0]) : null, rep = j.a1 && firstOf(j.a1[1]);
  let rows = '<div class="co-row">' + dot(best ? 'r' : 'g') + '<span class="k">' + (mine ? 'You played' : 'The bot played') + '</span><b>' + esc(san) + ' ' + badge(h.c) + '</b><span class="ev">' + (now ? evalTxt(now) : '') + '</span>' +
    (h.c && CL[h.c] ? '<span class="id">' + esc(CL[h.c].n) + (best ? '' : ': the engine’s choice too') + '</span>' : '') + '</div>';
  if (best) { const id = ideaOf(h.f, best); rows += '<div class="co-row">' + dot('g') + '<span class="k">Better</span><b>' + esc(j.bst) + '</b><span class="ev">' + (sb ? evalTxt(sb) : '') + '</span>' + (id ? '<span class="id">It ' + esc(id) + '.</span>' : '') + '</div>'; }
  if (rep) { const id = ideaOf(h.fa, rep); rows += '<div class="co-row">' + dot('o') + '<span class="k">' + (mine ? 'Their best answer' : 'Your best answer') + '</span><b>' + esc(numSan(h.fa, sanOf(h.fa, rep))) + '</b><span class="ev"></span>' + (id ? '<span class="id">It ' + esc(id) + '.</span>' : '') + '</div>'; }
  let cost = '';
  if (best) {
    const pawns = now && sb && now.mate == null && sb.mate == null ? (sb.cp - now.cp) / 100 : null;
    cost = '<p class="co-cost">' + (pawns != null && pawns >= 0.1 ? 'Cost: <b>' + pawns.toFixed(1) + '</b> pawns · ' : '') + 'your winning chances <b>' + Math.round(j.Wb * 100) + '%</b> → <b>' + Math.round(j.Wa * 100) + '%</b> · move accuracy <b>' + moveAcc(j).toFixed(0) + '</b></p>';
  }
  const seg = [['better', best ? 'Better move' : 'Best move'], ['reply', 'Their answer']].concat([]).map(([m, n]) => '<button type="button" data-co="mode" data-m="' + m + '" aria-pressed="' + (v.mode === m) + '">' + n + '</button>').join('');
  const leg = v.mode === 'reply' ? '<span>' + dot('o') + (mine ? 'their best answer to your move' : 'your best answer to their move') + '</span>'
    : v.mode === 'line' ? '<span>' + dot('g') + 'your next move</span><span>' + dot('o') + 'theirs</span>'
      : (best ? '<span>' + dot('g') + 'better move</span><span>' + dot('r') + (mine ? 'your move' : 'their move') + '</span>' : '<span>' + dot('g') + (mine ? 'your move' : 'their move') + ', the best one</span>');
  const L = lines(h);
  let lns = '';
  if (L.length) {
    lns = '<h4>Engine’s top moves here</h4><ol class="co-lines">' + L.map((l, k) => '<li><button type="button" data-co="line" data-k="' + k + '" aria-pressed="' + (v.mode === 'line' && v.k === k) + '"><b class="ev">' + evalTxt(l.s) + '</b><span>' + esc(lineStr(l.moves)) + '</span></button></li>').join('') + '</ol>';
    if (v.mode === 'line' && L[v.k]) {
      const mv = L[v.k].moves;
      lns += '<div class="co-step" role="group" aria-label="Step through the line"><button type="button" data-co="step" data-d="-1" aria-label="Previous move"' + (v.s ? '' : ' disabled') + '>' + CHEV(-1) + '</button><div class="co-sm">' +
        '<button type="button" data-co="stepto" data-s="0" class="' + (v.s ? '' : 'on') + '">Start</button>' +
        mv.map((m, x) => '<button type="button" data-co="stepto" data-s="' + (x + 1) + '" class="' + (v.s === x + 1 ? 'on' : '') + '">' + esc(!x || stm(m.fb) === 'w' ? numSan(m.fb, m.san) : m.san) + '</button>').join('') +
        '</div><button type="button" data-co="step" data-d="1" aria-label="Next move"' + (v.s < mv.length ? '' : ' disabled') + '>' + CHEV(1) + '</button></div>';
    }
  }
  const ttl = (mine ? 'Your move ' : 'The bot’s move ') + san;
  return '<section class="co-card' + enter('card', v.i + v.mode + v.k) + '" aria-label="' + esc(ttl) + '"><h3>' + esc(ttl) + '</h3>' + rows + cost +
    '<div class="co-seg" role="group" aria-label="Show on the board">' + seg + '</div><p class="co-leg">' + leg + '</p>' + lns + '</section>';
}
function openingName() {
  if (Q.start !== START) return '';
  const sans = []; let nm = '';
  for (const h of Q.hist) { sans.push(h.m.san); const k = bookKey(sans); if (BK.has(k)) nm = BK.get(k); else break; }
  return nm;
}
const RES = { w: 'you won', d: 'a draw', l: 'you lost' };
function gameCard() {
  const mine = Q.hist.filter(h => h.mine && h.j), rows = [], s = Q.ev;
  let h = '<section class="co-card' + enter('game', 1) + '" aria-label="This game"><h3>This game</h3>';
  const W = s ? Math.round(Wof(s) * 100) : 0, W0 = shown.evW == null ? 50 : shown.evW; shown.evW = W;
  if (s) h += '<div class="co-ev"><div class="co-evb" role="img" aria-label="Your winning chances ' + W + '%"><i style="--a:' + W0 + '%;width:' + W + '%"' + (W0 !== W ? ' class="mv"' : '') + '></i></div><div><b>' + evalTxt(s) + '</b> <span class="mu">' + evalWords(s) + '</span></div></div>';
  if (Q.rep && Q.rep.sum) { /* the game report above has the final numbers */ }
  else if (mine.length) {
    const acc = mine.reduce((t, x) => t + moveAcc(x.j), 0) / mine.length, cnt = {};
    for (const x of mine) cnt[x.c] = (cnt[x.c] || 0) + 1;
    rows.push(['Your accuracy', '<b>' + acc.toFixed(0) + '</b> <span class="mu">over ' + plural(mine.length, 'checked move') + '</span>']);
    rows.push(['Your moves', '<span class="co-cnts">' + ORD.filter(c => cnt[c] && CL[c]).map(c => '<span>' + badge(c) + CL[c].n + ' <b>' + cnt[c] + '</b></span>').join('') + '</span>']);
  } else if (S.coachCheck === false) rows.push(['Your moves', '<span class="mu">Turn on “Check every move I make” on the Coach page to rate them.</span>']);
  const d = mat(Q.fen, Q.you);
  rows.push(['Material', '<span title="Pawn 1, knight and bishop 3, rook 5, queen 9">' + (d ? 'You’re ' + (d > 0 ? 'up ' : 'down ') + plural(Math.abs(d), 'point') : 'Even') + '</span>']);
  const op = openingName(); if (op) rows.push(['Opening', esc(op)]);
  if (Q.kind === 'rematch' && Q.slip) {
    const sl = Q.slip, x = G.find(g => g.r.id === sl.gid), res = x && RES[x.st.res];
    rows.push(['Your game', 'vs ' + esc(sl.opp) + (sl.date ? ', ' + esc(niceDate(sl.date)) : '') + (res ? ' · ' + res : '')]);
    const no = sl.f.split(' ')[5] || '';
    rows.push(['Your mistake', 'at move ' + no + ' · ' + (Q.script ? (Q.si < sl.k ? 'coming up in ' + plural(Math.ceil((sl.k - Q.si) / 2), 'move') : 'now') : 'passed')]);
  } else if (Q.kind === 'leak' && Q.leak) {
    rows.push(['Your biggest leak', esc(TAGS[Q.leak] || Q.leak) + ' <span class="mu">· ' + plural(PR.tags[Q.leak] || 0, 'time') + ' in your games</span>']);
    rows.push(['This game', plural(Q.made.filter(c => c === Q.leak).length, 'time')]);
  } else if (Q.kind === 'opening' && Q.tree) {
    rows.push(['Moves from', plural(Q.tree.games, 'game') + ' of yours · ' + (Q.left ? 'used up, the bot plays on its own now' : 'still following them')]);
  } else if (Q.kind === 'convert' && Q.win) {
    rows.push(['In your game', 'you were ' + +(Q.win.adv / 100).toFixed(1) + ' points ahead here, and it ended in ' + (Q.win.res === 'd' ? 'a draw' : 'a loss')]);
  }
  return h + '<dl class="co-kv">' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl></section>';
}
// ' in' the first time a part of the panel shows (or shows something new), so it slides in once, not on every redraw
function enter(part, key) { const k = String(key); if (shown[part] === k) return ''; shown[part] = k; return ' in'; }
const bar = (v, cls = '') => '<div class="co-bar2' + cls + '"><i style="width:' + Math.max(2, Math.min(100, v)).toFixed(0) + '%"></i></div>';
function repCard() {
  const R = Q.rep; if (!R) return '';
  if (R.err) return '<section class="co-card"><h3>Game report</h3><p class="mu">The engine couldn’t go through this game. Try again with Play again.</p></section>';
  if (!R.sum) return '<section class="co-card' + enter('rep', 'p') + '" aria-label="Game report"><h3>Game report</h3><p class="mu sm">Going through the game: ' + R.done + ' of ' + R.n + ' positions</p><div class="co-prog"><i style="width:' + Math.round(100 * R.done / R.n) + '%"></i></div></section>';
  const { g, sum } = R, me = Q.you, op = me === 'w' ? 'b' : 'w', acc = sum.acc || {};
  let h = '<section class="co-card co-rep' + enter('rep', 'd') + '" aria-label="Game report"><h3>Game report</h3>';
  if (acc[me] != null) h += '<div class="co-acc"><div><span>You</span><b>' + acc[me].toFixed(1) + '</b>' + bar(acc[me]) + '</div><div><span>Bot</span><b>' + acc[op].toFixed(1) + '</b>' + bar(acc[op], ' th') + '</div></div>';
  const cls = ORD.filter(c => CL[c] && ((sum.cnt[me] || {})[c] || (sum.cnt[op] || {})[c]));
  if (cls.length) h += '<table class="co-rt"><thead><tr><th>Move ratings</th><th class="num">You</th><th class="num">Bot</th></tr></thead><tbody>' + cls.map(c => '<tr><td>' + badge(c) + ' ' + CL[c].n + '</td><td class="num">' + ((sum.cnt[me] || {})[c] || 0) + '</td><td class="num">' + ((sum.cnt[op] || {})[c] || 0) + '</td></tr>').join('') + '</tbody></table>';
  const ph = sum.ph && sum.ph[me];
  if (ph && ph.some(x => x != null)) h += '<h4>Your accuracy by phase</h4>' + PHASES.map((n, k) => ph[k] == null ? '' : '<div class="co-ph"><span>' + n + '</span>' + bar(ph[k]) + '<b>' + ph[k].toFixed(0) + '</b></div>').join('');
  const item = (b, mineToo) => {
    const nx = g.cls[b.k + 1], fate = mineToo || !nx ? '' : nx === 'miss' ? ' · you missed the chance' : KEY[nx] || nx === 'inaccuracy' ? ' · you didn’t take advantage' : ' · you answered well';
    return '<li><button type="button" class="co-km" data-co="look" data-i="' + b.k + '"><span><b>' + esc(numSan(b.f, sanOf(b.f, b.u))) + '</b> ' + badge(b.c) + ' <span class="mu">' + CL[b.c].n + (mineToo && b.code && TAGS[b.code] && b.code !== 'positional' ? ': ' + TAGS[b.code].toLowerCase() : '') + fate + '</span></span>' +
      (b.b ? '<span class="co-bt">' + dot('g') + 'better ' + esc(numSan(b.f, sanOf(b.f, b.b))) + '</span>' : '') + '</button></li>';
  };
  const col = b => g.moves[b.k] && g.moves[b.k].color, mineB = sum.bad.filter(b => col(b) === me).slice(0, 4), theirB = sum.bad.filter(b => col(b) === op).slice(0, 3);
  h += '<h4>Your biggest mistakes</h4>' + (mineB.length ? '<ol class="co-kml">' + mineB.map(b => item(b, true)).join('') + '</ol>' : '<p class="mu sm">None: every move of yours held up.</p>');
  if (theirB.length) h += '<h4>The bot’s mistakes</h4><ol class="co-kml">' + theirB.map(b => item(b, false)).join('') + '</ol>';
  const tags = Object.entries((g.tags || {})[me] || {}).filter(([k]) => k !== 'positional').sort((a, b) => b[1] - a[1]);
  if (tags.length) { const [k, n] = tags[0]; h += '<p class="co-work"><span>Work on: <b>' + esc((TAGS[k] || k).toLowerCase()) + '</b>' + (n > 1 ? ' (' + n + ' times this game)' : '') + '.</span>' + (TX[k] ? ' <button type="button" class="sm" data-co="tx" data-f="' + TX[k] + '">Puzzles for this</button>' : '') + '</p>'; }
  return h + '<div class="bt co-full"><button type="button" class="pri" data-co="full">Open the full review</button><span class="mu sm">The evaluation graph and a note on every move. Not saved to your library.</span></div></section>';
}
function drawPlay(quiet) {
  if (!Q) return;
  const name = (BOTS.find(b => b[0] === Q.kind) || [])[1], your = stm(Q.fen) === Q.you, v = Q.view;
  const rh = Q.ref != null && Q.hist[Q.ref], better = rh && rh.j && rh.j.best && rh.j.best !== rh.m.uci;
  $('#coTop').innerHTML = '<span class="co-who"><span class="co-av sm" aria-hidden="true">' + name[0] + '</span>' + esc(name) + ' bot · ' + (bot.style ? 'like your opponents' + (bot.elo ? ' (about ' + bot.elo + ')' : '') : bot.elo) + '</span>';
  $('#coBot').innerHTML = '<span class="co-who"><span class="co-av sm you" aria-hidden="true">Y</span>You · ' + (Q.you === 'w' ? 'White' : 'Black') + '</span>';
  const btn = Q.over ? '<button type="button" class="pri" data-co="again">Play again</button>' + (Q.kind === 'rematch' ? '<button type="button" data-co="next">Next mistake</button>' : '') + (v ? '<button type="button" data-co="unlook">Back to the final position</button>' : '')
    : Q.pause ? '<button type="button" class="pri" data-co="takeback">Take back</button>' + (Q.pause.target ? '' : '<button type="button" data-co="playon">Play on</button>')
      : v ? '<button type="button" class="pri" data-co="unlook">Back to the game</button>'
        : '<button type="button" data-co="hint"' + (your && !Q.busy ? '' : ' disabled') + '>Hint</button>' + (better ? '<button type="button" data-co="look" data-i="' + Q.ref + '">Show the better move</button>' : '') + (Q.kind === 'rematch' ? '<button type="button" data-co="next">Next mistake</button>' : '') + '<button type="button" data-co="again">Restart</button>' + (Q.hist.length ? '<button type="button" data-co="resign">Resign</button>' : '');
  const status = Q.over ? 'Game over' : Q.pause ? 'Paused: look at your last move' : v ? 'Looking at an earlier move' : Q.busy ? (your ? 'Checking your move…' : 'Thinking…') : your ? 'Your move' : 'Bot to move';
  $('#coHead').innerHTML = '<div class="tx-hd"><div><h2>' + esc(name) + '</h2><p class="mu sm">' + status + '</p></div><button type="button" class="sm" data-co="back">Back to Coach</button></div>';
  $('#coBody').innerHTML = '<div class="coach"><div class="crabrow"><div class="crab m-' + Q.mood + (quiet ? '' : ' hop') + '" role="img" aria-label="Coach crab">' + CRAB_SVG + '</div><div class="bubble"><p class="ch-tx' + enter('msg', Q.msg) + '">' + esc(Q.msg) + '</p></div></div><div class="bt">' + btn + '</div></div>' +
    (v && Q.hist[v.i] && Q.hist[v.i].j ? moveCard(v) : '') + (Q.over ? repCard() : '') + gameCard();
  // the moves; yours open on the board when clicked
  let h = '', n0 = Q.hist.length ? +(Q.hist[0].f.split(' ')[5] || 1) : 1;
  Q.hist.forEach((x, i) => {
    const w = stm(x.f) === 'w', no = +(x.f.split(' ')[5] || n0);
    if (w || i === 0) h += '<span class="no">' + no + (w ? '.' : '…') + '</span>';
    const bg = x.c && x.c !== 'good' && x.c !== 'excellent' ? badge(x.c) : '';
    const nw = i === Q.hist.length - 1 && shown.n !== Q.hist.length ? ' new' : '';
    h += x.j && (x.mine || Q.over) ? '<button type="button" class="co-m' + (x.mine ? ' me' : '') + (v && v.i === i ? ' on' : '') + nw + '" data-co="look" data-i="' + i + '" title="See this move on the board">' + esc(x.m.san) + bg + '</button>'
      : '<span class="co-m' + (x.mine ? ' me' : '') + nw + '">' + esc(x.m.san) + bg + '</span>';
  });
  shown.n = Q.hist.length;
  $('#coMoves').innerHTML = h ? '<h3 class="co-mh">Moves <span class="mu sm">· click ' + (Q.over ? 'any move' : 'one of yours') + ' to see it on the board</span></h3><div class="co-ml">' + h + '</div>' : '';
}
