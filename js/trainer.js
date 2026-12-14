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
import { C, stm, numSan, sanOf, oth } from './chessx.js';
import { play } from './sound.js';
import { CRAB_SVG } from './crab.js';
import { TAGS } from './coach.js';
import { CL, KEY } from './classify.js';
import { parseGame } from './pgn.js';
import { gatherAll, profile } from './insights.js';
import { makeBoard, show, apply, judge, Bot, LEVELS } from './practice.js';
import { evx } from './analyzer.js';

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
const pick = a => a[Math.floor(Math.random() * a.length)];

export const trainer = {
  get game() { return Q; },
  init(o) {
    getGames = o.games;
    board = makeBoard($('#coBoard'), userMove);
    $('#vCoach').addEventListener('click', onClick);
    $('#vCoach').addEventListener('change', e => {
      if (e.target.id === 'coElo') setS('botElo', +e.target.value);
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
  const elo = level();
  return '<section class="card co-bots"><h3>Practise with bots</h3><div class="co-set"><label>Bot strength<select id="coElo">' + LEVELS.map(([v, n]) => '<option value="' + v + '"' + (v === elo ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label>You play<select id="coSide">' + [['r', 'Either colour'], ['w', 'White'], ['b', 'Black']].map(([v, n]) => '<option value="' + v + '"' + ((S.botSide || 'r') === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label class="co-ck"><input type="checkbox" id="coCheck"' + (S.coachCheck !== false ? ' checked' : '') + '> Check every move I make</label></div>' +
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
  else if (a === 'playon') { if (Q) { Q.pause = null; botMove(); } }
  else if (a === 'next' && Q) begin(Q.kind, Object.assign({}, Q.opt, { skip: Q.slip && Q.slip.gid + '|' + Q.slip.k }));
  else if (a === 'hint' && Q && !Q.over) hint();
}
function stop() { if (bot) { bot.stop(); bot = null; } Q = null; }
const sideFor = () => S.botSide === 'w' || S.botSide === 'b' ? S.botSide : Math.random() < 0.5 ? 'w' : 'b';
const fenAfter = moves => { const c = C(START); for (const u of moves) if (!c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) break; return c.fen(); };

function begin(kind, opt = {}) {
  if (bot) bot.stop();
  bot = new Bot(kind === 'convert' ? Math.max(level(), 1500) : level());
  Q = { kind, opt, you: 'w', fen: START, hist: [], last: null, msg: '', mood: 'happy', busy: false, pause: null, over: null, gen: 0, script: null, si: 0, slip: null, tree: null, made: [] };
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
  Q.mood = 'happy';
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
async function userMove(from, to, promo) {
  if (!Q || Q.over || Q.busy || Q.pause || stm(Q.fen) !== Q.you) { if (Q) show(board, Q.fen, { last: Q.last, you: Q.you, lock: true }); return; }
  const a = apply(Q.fen, from, to, promo);
  if (!a) { show(board, Q.fen, { last: Q.last, you: Q.you }); play('illegal'); return; }
  const f0 = Q.fen, my = ++Q.gen, h = { f: f0, m: a.m, fa: a.fa, mine: true, c: null };
  Q.hist.push(h); Q.fen = a.fa; Q.last = a.m;
  show(board, a.fa, { last: a.m, anim: { move: a.m }, lock: true }); play(a.snd);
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
  if (j.c === 'inaccuracy') return 'A little loose. ' + (j.should || '');
  return pick([san + ' is fine.', 'Good: ' + san + '.', san + ' works.']);
}
function pauseFor(f0, a, j) {
  Q.pause = { f0, m: a.m, j };
  const usual = Q.leak && j.code === Q.leak ? ' That’s your most common mistake: ' + (TAGS[j.code] || '').toLowerCase() + ' (' + plural(PR.tags[j.code] || 0, 'time') + ' in your games).' : '';
  const again = Q.made.filter(c => c === j.code && j.code !== 'positional').length ? ' You already did this once in this game.' : '';
  Q.made.push(j.code);
  say(j.c === 'blunder' ? 'shock' : 'worried', numSan(f0, a.m.san) + ' is ' + (j.c === 'miss' ? 'a miss' : 'a ' + j.c) + '. ' + j.wrong + ' ' + (j.should || '') + usual + again + ' Take it back and try again, or play on.');
  drawPlay();
}
function atTarget(f0, a, j) {
  const s = Q.slip, key = s.gid + '|' + s.k, d = drills[key] || { n: 0, rep: 0, fix: 0 };
  d.n++; d.t = Date.now();
  const same = a.m.uci === s.u, bad = j && (KEY[j.c] || j.c === 'inaccuracy');
  Q.script = null;
  if (same || bad) {
    d.rep++;
    Q.pause = { f0, m: a.m, j, target: true };
    say(same ? 'shock' : 'worried', (same ? 'You did it again! In the game you played ' + numSan(f0, a.m.san) + ' here too. ' : 'Not this either. ') + (j && j.wrong ? j.wrong + ' ' : '') + (j && j.should ? j.should + ' ' : '') + 'Take it back and find a better move.');
  } else {
    if (!(drills[key] && drills[key].fix)) d.fix = 1;
    say('wow', 'Fixed! In the game you played ' + numSan(f0, sanOf(f0, s.u)) + ' here: ' + (TAGS[s.code] || 'a ' + s.c).toLowerCase() + '. ' + numSan(f0, a.m.san) + (j && (j.c === 'best' || j.c === 'great') ? ' is the best move.' : ' keeps you safe.') + ' Play on against me, or go to your next mistake.');
    botMove();
  }
  drills[key] = d; saveDrills();
  drawPlay();
}
async function botMove() {
  if (!Q || Q.over) return;
  const my = Q.gen, f = Q.fen;
  if (C(f).game_over()) return end();
  Q.busy = true; drawPlay();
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
  show(board, a.fa, { last: a.m, anim: { move: a.m }, you: Q.you }); play(a.snd);
  if (why) { const first = Q.hist.length <= 1 ? Q.msg + ' ' : ''; say('happy', first + (/^one/.test(why) || /^\d/.test(why) ? numSan(f, a.m.san) + ': ' + why : why), true); }
  if (Q.script && Q.slip && Q.si === Q.slip.k) say('hmm', 'This is the position where you went wrong against ' + Q.slip.opp + '. Take your time.', true);
  if (C(Q.fen).game_over()) return end();
  drawPlay();
}
function takeBack() {
  if (!Q || !Q.pause) return;
  const p = Q.pause; Q.pause = null; Q.gen++;
  Q.hist.pop(); Q.fen = p.f0; Q.last = Q.hist.length ? Q.hist[Q.hist.length - 1].m : null;
  if (p.target) { Q.script = Q.slip.line; Q.si = Q.slip.k; }
  show(board, Q.fen, { last: Q.last, you: Q.you });
  say('hmm', 'Your move again. ' + (p.j && p.j.bst ? 'Think about what ' + (p.j.code && /allowed|hung/.test(p.j.code) ? 'your opponent threatens' : 'you can win') + ' first.' : 'Look for a safer move.'));
}
function hint() {
  if (Q.busy || stm(Q.fen) !== Q.you) return;
  say('think', 'Let me look…', true);
  evx(Q.fen).then(a => {
    if (!Q || !a || !a[1]) return;
    const u = a[1].split(' ')[0];
    board.setAuto([{ u, c: '#5dbb46', o: 0.8, w: 14 }]);
    say('hmm', 'Try ' + numSan(Q.fen, sanOf(Q.fen, u)) + '.');
  });
}
function end() {
  const c = C(Q.fen), you = Q.you;
  let r = 'Draw.';
  if (c.in_checkmate()) r = stm(Q.fen) === you ? 'Checkmate. The bot wins this one.' : 'Checkmate! You win.';
  else if (c.in_stalemate()) r = 'Stalemate: a draw.';
  else if (c.insufficient_material()) r = 'Not enough material left: a draw.';
  else if (c.in_threefold_repetition()) r = 'The same position three times: a draw.';
  const mine = Q.hist.filter(h => h.mine && h.c), bad = mine.filter(h => KEY[h.c]), bl = mine.filter(h => h.c === 'blunder');
  Q.over = r;
  say(c.in_checkmate() && stm(Q.fen) !== you ? 'wow' : 'hmm', r + (mine.length ? ' You made ' + plural(bad.length, 'mistake') + (bl.length ? ' (' + plural(bl.length, 'blunder') + ')' : '') + ' in ' + plural(mine.length, 'checked move') + '.' : ''));
  show(board, Q.fen, { last: Q.last, lock: true });
}

/* ---------- drawing the game ---------- */
function say(mood, text, quiet) { if (!Q) return; Q.mood = mood; Q.msg = text; drawPlay(quiet); }
function drawPlay(quiet) {
  if (!Q) return;
  const name = (BOTS.find(b => b[0] === Q.kind) || [])[1], your = stm(Q.fen) === Q.you;
  $('#coTop').innerHTML = '<span class="co-who"><span class="co-av sm" aria-hidden="true">' + name[0] + '</span>' + esc(name) + ' bot · ' + bot.elo + '</span>';
  $('#coBot').innerHTML = '<span class="co-who"><span class="co-av sm you" aria-hidden="true">Y</span>You · ' + (Q.you === 'w' ? 'White' : 'Black') + '</span>';
  const btn = Q.over ? '<button type="button" class="pri" data-co="again">Play again</button>' + (Q.kind === 'rematch' ? '<button type="button" data-co="next">Next mistake</button>' : '')
    : Q.pause ? '<button type="button" class="pri" data-co="takeback">Take back</button>' + (Q.pause.target ? '' : '<button type="button" data-co="playon">Play on</button>')
      : '<button type="button" data-co="hint"' + (your && !Q.busy ? '' : ' disabled') + '>Hint</button>' + (Q.kind === 'rematch' ? '<button type="button" data-co="next">Next mistake</button>' : '') + '<button type="button" data-co="again">Restart</button>';
  $('#coHead').innerHTML = '<div class="tx-hd"><div><h2>' + esc(name) + '</h2><p class="mu sm">' + (Q.over ? 'Game over' : Q.pause ? 'Paused: look at your last move' : Q.busy ? (your ? 'Checking your move…' : 'Thinking…') : your ? 'Your move' : 'Bot to move') + '</p></div><button type="button" class="sm" data-co="back">Back to Coach</button></div>';
  $('#coBody').innerHTML = '<div class="coach"><div class="crabrow"><div class="crab m-' + Q.mood + (quiet ? '' : ' hop') + '" role="img" aria-label="Coach crab">' + CRAB_SVG + '</div><div class="bubble"><p class="ch-tx">' + esc(Q.msg) + '</p></div></div><div class="bt">' + btn + '</div></div>';
  // the moves, with the rating of each of yours
  let h = '', n0 = Q.hist.length ? +(Q.hist[0].f.split(' ')[5] || 1) : 1;
  Q.hist.forEach((x, i) => {
    const w = stm(x.f) === 'w', no = +(x.f.split(' ')[5] || n0);
    if (w || i === 0) h += '<span class="no">' + no + (w ? '.' : '…') + '</span>';
    h += '<span class="co-m' + (x.mine ? ' me' : '') + '">' + esc(x.m.san) + (x.c && CL[x.c] && x.c !== 'good' && x.c !== 'excellent' ? '<span class="bg" style="--c:' + CL[x.c].c + ';--t:' + CL[x.c].t + '" title="' + CL[x.c].n + '">' + CL[x.c].s + '</span>' : '') + '</span>';
  });
  $('#coMoves').innerHTML = h ? '<div class="co-ml">' + h + '</div>' : '';
}
