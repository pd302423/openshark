// Tactics: puzzles made from your own games. Punish your opponents' mistakes, find the wins you missed,
// see the replies your blunders allowed, and find safe moves where you blundered. Every answer is
// checked by the engine (another move that wins just as well counts), every wrong try says what went
// wrong, and every solution says what the moves do. Puzzles you get wrong come back later, until you
// solve them: after a few puzzles, then a day, three days, a week, three weeks.
import { task, skel } from './load.js';
import { $, esc, bus, plural, niceDate, clamp, fmtClock } from './util.js';
import { S, meColor } from './settings.js';
import { db } from './store.js';
import { C, stm, numSan, sanOf, oth, uo, captured, mat, GL } from './chessx.js';
import { pieceUrl } from './board.js';
import { parseGame } from './pgn.js';
import { play, kindFor } from './sound.js';
import { CRAB_SVG } from './crab.js';
import { TAGS, ideaOf } from './coach.js';
import { gatherAll, KIND, THEMES } from './insights.js';
import { makeBoard, show, apply, judge } from './practice.js';

let board = null, all = [], st = null, P = null, getGames = () => [], onOpen = null, filt = 'all', stale = true, loading = null, gen = 0;
const STEP = [5 * 60e3, 864e5, 3 * 864e5, 7 * 864e5, 21 * 864e5];   // when a puzzle comes back, by how often you have solved it since missing it
const FILTERS = [['all', 'All puzzles'], ['punish', 'Punish their mistakes'], ['missed', 'Wins you missed'], ['threat', 'See their threat'], ['defend', 'Avoid your blunders'], ['mate', 'Checkmates'], ['fork', 'Forks'], ['free', 'Free material'], ['long', 'Multi-move']];
// does puzzle p belong under filter k ('long': you have to find more than one move)
const fits = (p, k) => k === 'all' || p.kind === k || p.theme === k || (k === 'long' && p.n > 1);
const pick = (a, s) => a[Math.abs([...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) % a.length];

async function loadState() {
  if (st) return st;
  const o = await db.blob('tactics').catch(() => null);
  st = Object.assign({ rating: 0, n: 0, ok: 0, streak: 0, best: 0, hist: [], box: {}, since: 0 }, o || {});
  if (!st.rating) {   // start near your game rating
    const me = getGames().filter(r => meColor(r.white, r.black)).sort((a, b) => (b.added || 0) - (a.added || 0))[0];
    const elo = me ? +(meColor(me.white, me.black) === 'w' ? me.welo : me.belo) : 0;
    st.rating = clamp(Math.round((elo || 800) / 50) * 50, 400, 2200);
  }
  return st;
}
const saveState = () => db.setBlob('tactics', st).catch(() => {});

export const tactics = {
  get current() { return P ? { p: P.p, step: P.step, f: P.f, pv: P.pv, done: P.done } : null; },
  init(o) {
    getGames = o.games; onOpen = o.open;
    board = makeBoard($('#txBoard'), onMove);
    $('#vTactics').addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    $('#vTactics').addEventListener('change', e => { if (e.target.id === 'txFilt') { filt = e.target.value; next(); } });
    bus.on('library', () => { stale = true; });
  },
  async show(want) {
    if (want) filt = want;
    await loadState();
    if (stale || !all.length) await refresh();
    if (!P || P.done && !P.p) next(); else draw();
  },
};

async function refresh() {
  if (loading) return loading;
  loading = (async () => {
    stale = false;
    const t = task('Finding puzzles');
    if (!all.length) body('<p class="mu" id="txLoad">Finding puzzles in your games…</p>' + skel('tactics'));
    try {
      const G = await gatherAll(getGames(), (d, n) => { t.set(d / n); const el = $('#txLoad'); if (el) el.textContent = 'Finding puzzles in your games… ' + Math.round(100 * d / n) + '%'; });
      all = G.flatMap(x => x.puz);
    } finally { t.done(); }
  })().finally(() => { loading = null; });
  return loading;
}

/* ---------- choosing the next puzzle ---------- */
function pool() { return all.filter(p => fits(p, filt)); }
function choose() {
  const now = Date.now(), L = pool(), curId = P && P.p && P.p.id;
  if (!L.length) return null;
  const due = L.filter(p => st.box[p.id] && st.box[p.id].lvl < 4 && st.box[p.id].due <= now && p.id !== curId).sort((a, b) => st.box[a.id].due - st.box[b.id].due);
  const fresh = L.map((p, i) => ({ p, i })).filter(o => !st.box[o.p.id]);
  if (due.length && (st.since >= 3 || !fresh.length)) { st.since = 0; return due[0]; }
  if (fresh.length) {
    // close to your puzzle rating; ones you missed in the game and newer games first; a little chance
    const score = o => Math.abs(o.p.rating - st.rating) / 150 + (o.p.found ? 1.2 : 0) + o.i / L.length + Math.random() * 0.8;
    fresh.sort((a, b) => score(a) - score(b));
    st.since++;
    return fresh[0].p;
  }
  // everything seen: the ones due soonest
  return L.filter(p => p.id !== curId).sort((a, b) => (st.box[a.id] || {}).due - (st.box[b.id] || {}).due)[0] || L[0];
}

function next() {
  gen++;
  const p = choose();
  if (!p) { P = null; bars(); draw(); return; }
  start(p);
}
function start(p) {
  const my = ++gen;
  P = { p, f: p.f, step: 0, pv: p.pv.slice(), failed: false, hint: 0, done: false, last: null, last0: null, trail: [], vi: null, mood: 'think', msg: intro(p), busy: false, shown: false, counted: false, t0: Date.now() };
  board.flip(p.side);
  // the move that led here, played on the board
  if (p.pf && p.prev) {
    const a = apply(p.pf, p.prev);
    show(board, p.pf, { lock: true });
    setTimeout(() => { if (my !== gen) return; P.last = P.last0 = a ? a.m : null; bars(); show(board, p.f, { last: P.last, anim: a ? { move: a.m } : null, you: p.side }); if (a) play(a.snd); }, 450);
  } else show(board, p.f, { you: p.side });
  bars(p.pf && p.prev ? p.pf : p.f);
  draw();
}
function intro(p) {
  const side = p.side === 'w' ? 'White' : 'Black', prev = p.pf && p.prev ? numSan(p.pf, sanOf(p.pf, p.prev)) : '';
  if (p.kind === 'punish') return (prev ? 'Your opponent just played ' + prev + '. ' : '') + 'Make them pay: find the best move for ' + side + '.';
  if (p.kind === 'missed') return 'You had a winning move here in your game. Find it! You are ' + side + '.';
  if (p.kind === 'threat') return (prev ? 'You played ' + prev + ' here, and it was a blunder. ' : '') + 'Now play as your opponent (' + side + '): what wins?';
  return 'In your game you played ' + numSan(p.f, sanOf(p.f, p.played)) + ' here, a blunder. Find a safe move instead.';
}

/* ---------- your moves ---------- */
async function onMove(from, to, promo) {
  if (!P || P.done || P.busy || stm(P.f) !== P.p.side) { if (P) show(board, P.f, { last: P.last, you: P.p.side }); return; }
  const a = apply(P.f, from, to, promo);
  if (!a) { show(board, P.f, { last: P.last, you: P.p.side }); play('illegal'); return; }
  const f0 = P.f, my = gen;
  P.wrongM = null;
  show(board, a.fa, { last: a.m, anim: { move: a.m }, lock: true }); play(a.snd);
  if (P.p.kind === 'defend') return defend(f0, a, my);
  if (a.m.uci === P.pv[P.step] || C(a.fa).in_checkmate()) return good(a);
  // another move may win just as well: ask the engine
  P.busy = true; say('think', 'Checking ' + numSan(f0, a.m.san) + '…');
  const j = await judge(f0, a.m, a.fa).catch(() => null);
  if (my !== gen) return;
  P.busy = false;
  if (j && ['best', 'great', 'brilliant', 'excellent'].includes(j.c) && j.Wa >= 0.7) {
    P.pv = P.pv.slice(0, P.step).concat([a.m.uci], j.a1 && j.a1[1] ? j.a1[1].split(' ') : []).slice(0, P.p.pv.length);
    return good(a, true);
  }
  wrong(f0, a, j);
}
function good(a, alt) {
  const my = gen;
  P.trail.push({ f: P.f, fa: a.fa, m: a.m });
  P.f = a.fa; P.last = a.m; P.step++;
  if (P.step >= P.pv.length || !P.pv[P.step] || C(P.f).game_over()) return solved(alt);
  say('happy', alt ? 'That works too! Keep going.' : pick(['Good! Keep going.', 'Yes! What’s next?', 'Correct. Keep going.'], P.f));
  setTimeout(() => {
    if (my !== gen) return;
    const r = apply(P.f, P.pv[P.step]); if (!r) return solved(alt);
    P.trail.push({ f: P.f, fa: r.fa, m: r.m });
    P.f = r.fa; P.last = r.m; P.step++;
    show(board, P.f, { last: r.m, anim: { move: r.m }, you: P.p.side }); play(r.snd); bars();
    if (P.step >= P.pv.length) solved(alt); else draw(true);
  }, 500);
}
function wrong(f0, a, j) {
  const my = gen;
  if (!P.failed) { P.failed = true; result(0); }
  // say what is wrong with your move, without giving the answer away
  const HINT = { 'mate-missed': 'There’s a forced mate here.', 'capture-missed': 'You can win material here.', 'fork-missed': 'Look for a fork.', 'material-missed': 'There’s a way to win material.' };
  const w = j && j.wrong ? (HINT[j.code] || (j.bst && j.wrong.includes(j.bst) ? '' : j.wrong)) : '';
  const t = [numSan(f0, a.m.san) + ' isn’t it.', w, 'Try again, or press Solution to see the answer.'].filter(Boolean).join(' ');
  say('worried', t);
  play('wrong'); P.wrongM = a.m;
  // the wrong move slides back (← does it at once)
  setTimeout(() => { if (my !== gen || !P || P.done || !P.wrongM) return; P.wrongM = null; show(board, P.f, { last: P.last, you: P.p.side, anim: { move: { from: a.m.to, to: a.m.from }, slow: true } }); }, 1100);
}
async function defend(f0, a, my) {
  P.busy = true; say('think', 'Checking ' + numSan(f0, a.m.san) + '…');
  const j = await judge(f0, a.m, a.fa).catch(() => null);
  if (my !== gen) return;
  P.busy = false;
  if (j && ['best', 'great', 'brilliant', 'excellent', 'good'].includes(j.c)) { P.trail.push({ f: P.f, fa: a.fa, m: a.m }); P.f = a.fa; P.last = a.m; P.step = 1; return solved(a.m.uci !== P.pv[0], j); }
  if (a.m.uci === P.p.played) {
    if (!P.failed) { P.failed = true; result(0); }
    say('shock', 'That’s the same move you played in the game! ' + (j && j.wrong ? j.wrong + ' ' : '') + 'Try something else.');
    play('wrong'); P.wrongM = a.m;
    setTimeout(() => { if (my === gen && P && !P.done && P.wrongM) { P.wrongM = null; show(board, P.f, { last: P.last, you: P.p.side, anim: { move: { from: a.m.to, to: a.m.from }, slow: true } }); } }, 1100);
    return;
  }
  wrong(f0, a, j);
}

/* ---------- the end of a puzzle ---------- */
function result(score) {
  if (P.counted) return; P.counted = true;
  const p = P.p, exp = 1 / (1 + Math.pow(10, (p.rating - st.rating) / 400)), K = st.n < 20 ? 40 : 24;
  const before = st.rating;
  st.rating = Math.max(100, Math.round(st.rating + K * (score - exp)));
  P.delta = st.rating - before;
  st.n++; if (score === 1) { st.ok++; st.streak++; st.best = Math.max(st.best, st.streak); } else st.streak = 0;
  st.hist = st.hist.concat([{ id: p.id, s: score, t: Date.now() }]).slice(-60);
  const b = st.box[p.id];
  if (score < 1) st.box[p.id] = { lvl: 0, due: Date.now() + STEP[0], miss: ((b && b.miss) || 0) + 1 };
  else if (b && b.lvl < 4) st.box[p.id] = { lvl: b.lvl + 1, due: Date.now() + STEP[Math.min(4, b.lvl + 1)], miss: b.miss };
  else st.box[p.id] = { lvl: 4, due: Date.now() + 60 * 864e5, miss: (b && b.miss) || 0 };
  saveState();
}
function solved(alt, j) {
  P.done = true; P.vi = null; bars();
  result(P.failed || P.shown ? 0 : P.hint ? 0.5 : 1);
  show(board, P.f, { last: P.last, lock: true });
  const p = P.p, first = P.pv[0], id = first ? ideaOf(p.f, first) : '';
  let t = P.failed || P.shown ? 'There it is.' : pick(['Solved!', 'Well done!', 'You found it!', 'Excellent!'], p.id) + (alt ? ' (another winning way)' : '');
  if (p.kind === 'defend') {
    // the safe move and what it does, then what went wrong in the game
    const u = P.last && P.last.uci, mv = u ? numSan(p.f, sanOf(p.f, u)) : '', mid = u ? ideaOf(p.f, u) : '';
    const was = TAGS[p.code] && p.code !== 'positional' ? 'which ' + TAGS[p.code].toLowerCase() : 'a blunder';
    t = (P.shown ? 'A safe move here is ' + mv + (mid ? ', which ' + mid : '') + '.' : (P.failed ? 'Safe at last: ' : 'Safe! ') + mv + (mid ? ' ' + mid : ' keeps everything protected') + '.') +
      ' In the game you played ' + numSan(p.f, sanOf(p.f, p.played)) + ', ' + was + '.' + (j && j.bst && u !== first ? ' The engine’s first choice was ' + j.bst + '.' : '');
  }
  else t += ' ' + explain(p.f, P.pv.slice(0, P.step)) + ' ' + source(p);
  say(P.failed || P.shown ? 'hmm' : 'wow', t.trim());
}
// "15. Nd5 forks the queen and the rook. After 15... Qd8, 16. Nxe7+ wins the rook on e7."
function explain(f, pv) {
  const c = C(f), out = []; let pend = '';
  for (let i = 0; i < pv.length; i++) {
    const fb = c.fen(), r = c.move(uo(pv[i])); if (!r) break;
    const san = numSan(fb, r.san);
    if (i % 2 === 0) { const id = ideaOf(fb, pv[i]); out.push((pend ? 'After ' + pend + ', ' : '') + san + (id ? ' ' + id : '') + '.'); pend = ''; }
    else pend = san;
  }
  return out.join(' ');
}
function source(p) {
  const when = p.date ? ' (' + niceDate(p.date) + ')' : '', vs = 'your game vs ' + p.opp + when;
  if (p.kind === 'punish') return p.found ? 'You found this in ' + vs + '.' : 'In ' + vs + ' you played ' + numSan(p.f, sanOf(p.f, p.played)) + ' instead.';
  if (p.kind === 'missed') return 'In ' + vs + ' you played ' + numSan(p.f, sanOf(p.f, p.played)) + ' instead.';
  if (p.kind === 'threat') return 'From ' + vs + (p.found ? ': they found it.' : ': they missed it, luckily for you.');
  return 'From ' + vs + '.';
}

/* ---------- buttons ---------- */
function onClick(e) {
  const b = e.target.closest('[data-tx]'); if (!b) return;
  const a = b.dataset.tx;
  if (a === 'next') next();
  else if (a === 'retry' && P) start(P.p);
  else if (a === 'hint' && P && !P.done) {
    P.hint++;
    const u = P.pv[P.step], c = C(P.f), pc = u && c.get(u.slice(0, 2));
    if (P.hint === 1 && pc) say('hmm', 'Hint: look at your ' + { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[pc.type] + ' on ' + u.slice(0, 2) + '.');
    else if (u) { board.setAuto([{ u, c: '#5dbb46', o: 0.85, w: 15 }]); say('hmm', 'Hint: ' + numSan(P.f, sanOf(P.f, u)) + '.'); }
    draw(true);
  } else if (a === 'solution' && P && !P.done) showSolution();
  else if (a === 'game' && P && onOpen) onOpen({ id: P.p.gid, ply: P.p.i - 1 });
  else if (a === 'library') location.hash = 'library';
  else if (a === 'settings') $('#bSettings').click();
}
function showSolution() {
  const my = gen; P.shown = true; P.busy = true;
  if (!P.counted) result(0);
  const step = () => {
    if (my !== gen) return;
    const u = P.pv[P.step]; if (!u) { P.busy = false; return solved(); }
    const r = apply(P.f, u); if (!r) { P.busy = false; return solved(); }
    P.trail.push({ f: P.f, fa: r.fa, m: r.m });
    P.f = r.fa; P.last = r.m; P.step++; bars();
    show(board, P.f, { last: r.m, anim: { move: r.m }, lock: true }); play(r.snd);
    setTimeout(step, 700);
  };
  step();
}

/* ---------- drawing ---------- */
function body(h) { $('#txBody').innerHTML = h; }
// how many moves of yours the puzzle takes
const moves = p => p.kind === 'defend' ? 1 : Math.ceil(p.pv.length / 2);

/* ---------- ← and →: take back your move while solving; step through the moves once it is over ---------- */
function onKey(e) {
  if (!P || $('#vTactics').hidden || e.ctrlKey || e.metaKey || e.altKey || (e.target.closest && e.target.closest('input,textarea,select,dialog[open]')) || (board.pr && !board.pr.hidden)) return;
  const k = e.key;
  if (!P.done) { if (k === 'ArrowLeft') { e.preventDefault(); undo(); } return; }
  const n = P.trail.length, v = P.vi == null ? n : P.vi;
  const to = k === 'ArrowLeft' ? v - 1 : k === 'ArrowRight' ? v + 1 : k === 'Home' ? 0 : k === 'End' ? n : null;
  if (to == null) return;
  e.preventDefault(); viewAt(Math.max(0, Math.min(n, to)), v);
}
// back to before your last move (and the reply to it)
function undo() {
  if (P.busy) return;
  if (P.wrongM) {   // a wrong try still on the board: it slides back now
    const m = P.wrongM; P.wrongM = null; gen++;
    show(board, P.f, { last: P.last, you: P.p.side, anim: { move: { from: m.to, to: m.from }, slow: true } }); play('move');
    say('hmm', 'Taken back. Your move.'); return;
  }
  let j = P.trail.length - 1; while (j >= 0 && P.trail[j].m.color !== P.p.side) j--;
  if (j < 0) return;
  const t = P.trail[j]; gen++;
  P.trail.length = j; P.f = t.f; P.step = j; P.last = j ? P.trail[j - 1].m : P.last0;
  board.setAuto([]);
  show(board, P.f, { last: P.last, you: P.p.side, anim: { move: { from: t.m.to, to: t.m.from }, slow: true } }); play('move'); bars();
  say('hmm', 'Taken back. Your move.');
}
// once the puzzle is over: position v (0 = the puzzle's start, n = the end), the move sliding forward or slowly back
function viewAt(v, from) {
  if (v === from) return;
  P.vi = v; const fwd = v > from, t = fwd ? P.trail[v - 1] : P.trail[from - 1];
  const f = v ? P.trail[v - 1].fa : P.p.f, last = v ? P.trail[v - 1].m : P.last0;
  show(board, f, { last, lock: true, anim: Math.abs(v - from) === 1 ? (fwd ? { move: t.m } : { move: { from: t.m.to, to: t.m.from }, slow: true }) : null });
  play(fwd && Math.abs(v - from) === 1 ? kindFor(t.m, t.fa) : 'move'); bars(f);
}

/* ---------- the players, above and below the board, as in Review ---------- */
const PGN = new Map();   // the game each puzzle came from, read once, for the clocks
function bars(fen) {
  const top = $('#txTop'), bot = $('#txBot'); if (!top || !bot) return;
  if (!P) { top.innerHTML = bot.innerHTML = ''; return; }
  const p = P.p, r = getGames().find(x => x.id === p.gid), f = fen || (P.vi != null && P.trail.length ? (P.vi ? P.trail[P.vi - 1].fa : p.f) : P.f);
  let g = PGN.get(p.gid);
  if (g === undefined && r) { try { g = parseGame(r.pgn); } catch (e) { g = null; } PGN.set(p.gid, g); if (PGN.size > 30) PGN.delete(PGN.keys().next().value); }
  const cap = captured(f), diff = mat(f, 'w'), ply = p.i + Math.max(0, P.vi != null ? P.vi : P.trail.length);
  const clock = col => { if (!g || !g.moves.some(m => m.clk != null)) return null; for (let j = Math.min(ply, g.moves.length) - 1; j >= 0; j--) if (g.moves[j].color === col && g.moves[j].clk != null) return g.moves[j].clk; return null; };
  for (const [el, col] of [[top, oth(p.side)], [bot, p.side]]) {
    const nm = r ? (col === 'w' ? r.white : r.black) : col === p.me ? 'You' : p.opp, elo = r ? (col === 'w' ? r.welo : r.belo) : '';
    const took = cap[oth(col)], adv = col === 'w' ? diff : -diff, pc = oth(col), t = clock(col);
    const icons = took.map(q => S.pieces === 'symbols' ? '<i class="cp sym ' + pc + '">' + GL[q] + '</i>' : '<i class="cp ' + pc + '" style="background-image:url(' + pieceUrl(S.pieces, pc + q) + ')"></i>').join('');
    el.innerHTML = '<span class="av ' + col + '"></span><b class="nm">' + esc(nm || (col === 'w' ? 'White' : 'Black')) + '</b>' + (elo && elo !== '?' ? '<span class="el">' + esc(String(elo)) + '</span>' : '') +
      '<span class="cps">' + icons + (adv > 0 ? '<span class="adv">+' + adv + '</span>' : '') + '</span>' +
      (t != null ? '<span class="clk' + (stm(f) === col ? ' on' : '') + '">' + fmtClock(t) + '</span>' : '');
  }
}
function say(mood, text) { if (!P) return; P.mood = mood; P.msg = text; draw(true); }
function draw(quick) {
  $('#vTactics').classList.toggle('no-puzzle', !P && !loading);
  const solvedN = st ? st.ok : 0, pct = st && st.n ? Math.round(100 * st.ok / st.n) : 0;
  const last = st ? st.hist.slice(-20) : [];
  $('#txHead').innerHTML = '<div class="tx-hd"><div><h2>Tactics</h2><p class="mu sm">Puzzles from your own games</p></div>' +
    '<div class="tx-rt" title="Your puzzle rating"><b>' + (st ? st.rating : '–') + '</b><span>' + (P && P.delta ? '<i class="' + (P.delta > 0 ? 'up' : 'dn') + '">' + (P.delta > 0 ? '+' : '') + P.delta + '</i>' : 'rating') + '</span></div></div>' +
    '<div class="tx-st"><span><b>' + (st ? st.streak : 0) + '</b> streak</span><span><b>' + solvedN + '</b> solved</span><span><b>' + pct + '%</b> first try</span><span><b>' + all.length + '</b> puzzles</span></div>' +
    (last.length ? '<div class="tx-hist" aria-label="Your last puzzles">' + last.map(h => '<i class="' + (h.s === 1 ? 'ok' : h.s ? 'half' : 'no') + '"></i>').join('') + '</div>' : '') +
    '<label class="tx-f">Puzzles<select id="txFilt">' + FILTERS.map(([k, n]) => '<option value="' + k + '"' + (filt === k ? ' selected' : '') + '>' + esc(n) + ' (' + all.filter(p => fits(p, k)).length + ')</option>').join('') + '</select></label>';
  if (loading && !all.length) return;
  if (!P) {
    const anyMe = S.me && S.me.length, anyAn = getGames().some(r => r.sum);
    body('<div class="coach"><div class="crabrow"><div class="crab m-hmm" role="img" aria-label="Coach avatar">' + CRAB_SVG() + '</div><div class="bubble"><p class="ch-tx">' +
      (!anyMe ? 'Tell me your chess.com or lichess username in Settings, so I know which side you played. Then I can make puzzles from your games.'
        : !anyAn ? 'Puzzles are made from your analysed games. Analyse some in the Library (Batch analysis analyses many at once), then come back.'
          : filt !== 'all' ? 'No puzzles of this kind in your games yet. Pick another kind above.' : 'No puzzles in your analysed games yet. Analyse more games and come back.') + '</p></div></div>' +
      '<div class="bt">' + (!anyMe ? '<button type="button" class="pri" data-tx="settings">Open Settings</button>' : '<button type="button" class="pri" data-tx="library">Go to the Library</button>') + '</div></div>');
    board.setPos('8/8/8/8/8/8/8/8 w - - 0 1', {}); board.setMovable(null, new Map());
    return;
  }
  const p = P.p, kindBadge = '<span class="tx-k">' + esc(KIND[p.kind]) + (p.kind !== 'defend' ? ' · ' + esc(THEMES[p.theme]) : '') + '</span>';
  const turn = '<p class="tx-turn"><i class="' + (stm(P.f) === 'w' ? 'w' : 'b') + '"></i>' + (P.done ? (P.failed || P.shown ? 'Puzzle over' : 'Solved') : (stm(P.f) === p.side ? 'Your move' : 'Their move') + (moves(p) > 1 ? ' · move ' + Math.min(moves(p), Math.floor(P.step / 2) + 1) + ' of ' + moves(p) : '') + ' · you are ' + (p.side === 'w' ? 'White' : 'Black')) + '</p>';
  const btn = P.done
    ? '<button type="button" class="pri" data-tx="next">Next puzzle</button>' + (P.failed || P.shown ? '<button type="button" data-tx="retry">Try it again</button>' : '') + '<button type="button" data-tx="game">Open the game</button>'
    : '<button type="button" data-tx="hint">Hint</button><button type="button" data-tx="solution">Solution</button><button type="button" data-tx="next">Skip</button>';
  body('<div class="coach">' + kindBadge + turn + '<div class="crabrow"><div class="crab m-' + P.mood + (quick ? '' : ' hop') + '" role="img" aria-label="Coach avatar">' + CRAB_SVG() + '</div><div class="bubble"><p class="ch-tx">' + esc(P.msg) + '</p></div></div><div class="bt">' + btn + '</div></div>' +
    '<p class="mu sm tx-src">Puzzle rating about ' + p.rating + ' · ' + esc(p.opp ? 'from your game vs ' + p.opp : '') + (p.date ? ', ' + esc(niceDate(p.date)) : '') + '</p>');
}
