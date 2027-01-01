// Move ratings, accuracy, centipawn loss, game phases, time use and the per-game summary kept for stats.
import { C, sc, Wof, Wstm, Ww, cpW, term, see, flipF, sqOf, VAL, mat, pvMoves, uo, fork } from './chessx.js';
import { why } from './coach.js';
import { openingOf } from './book.js';
import { hdrOpening, tcOf } from './pgn.js';

export const CL = {
  brilliant: { n: 'Brilliant', s: '!!', c: '#1fb5a8', t: '#0e1f1d' },
  tricky: { n: 'Tricky', s: '⁉', c: '#c484ce', t: '#24142a' },
  great: { n: 'Great', s: '!', c: '#5b8fe0', t: '#0d1730' },
  best: { n: 'Best', s: '★', c: '#76b947', t: '#14210a' },
  excellent: { n: 'Excellent', s: '✓✓', c: '#9acb63', t: '#14210a' },
  good: { n: 'Good', s: '✓', c: '#a6b493', t: '#1b2212' },
  book: { n: 'Book', s: '≡', c: '#b08e68', t: '#24180b' },
  inaccuracy: { n: 'Inaccuracy', s: '?!', c: '#f0c540', t: '#2b2100' },
  mistake: { n: 'Mistake', s: '?', c: '#f2913d', t: '#2a1300' },
  miss: { n: 'Miss', s: '✕', c: '#ec6a5c', t: '#2a0b07' },
  blunder: { n: 'Blunder', s: '??', c: '#d9433b', t: '#fff' },
  forced: { n: 'Forced', s: '→', c: '#8d8a84', t: '#1a1917' },
};
export const ORD = ['brilliant', 'great', 'tricky', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder', 'forced'];
export const BAD = { inaccuracy: 1, mistake: 1, miss: 1, blunder: 1 };
export const KEY = { mistake: 1, miss: 1, blunder: 1 };
export const LISTED = { brilliant: 1, great: 1, tricky: 1, book: 1, inaccuracy: 1, mistake: 1, miss: 1, blunder: 1 };
export const FINE = { best: 1, brilliant: 1, great: 1, book: 1, forced: 1 };
export const art = c => /^[aeiou]/i.test(CL[c].n) ? 'an' : 'a';

// Chess.com-style Brilliant (!!) rules:
// 1. A sound piece sacrifice (knight, bishop, rook, queen — including promoted pieces and
//    discovered/en-prise offers, never pawns or kings).
// 2. The engine's best or nearly best move (excluding book, forced, and simple recaptures).
// 3. Does not leave the player in a bad position after the move.
// 4. The position is not already completely winning without the sacrifice (unless it is the
//    only move that forces checkmate).
// 5. Rating-scaled generosity: lower-rated players get slightly wider thresholds than
//    higher-rated players (neutral defaults when no Elo is recorded).
export function brilliantThresholds(elo) {
  const r = Number.isFinite(elo) && elo > 0 ? elo : null;
  if (r != null && r < 800) return { maxLoss: 0.05, minAfter: 0.45, maxAlt: 0.94 };
  if (r != null && r < 1000) return { maxLoss: 0.03, minAfter: 0.50, maxAlt: 0.94 };
  if (r != null && r < 1400) return { maxLoss: 0.03, minAfter: 0.50, maxAlt: 0.90 };
  if (r != null && r < 1800) return { maxLoss: 0.02, minAfter: 0.50, maxAlt: 0.90 };
  if (r != null && r < 2000) return { maxLoss: 0.02, minAfter: 0.50, maxAlt: 0.86 };
  if (r != null) return { maxLoss: 0.015, minAfter: 0.50, maxAlt: 0.86 };
  return { maxLoss: 0.02, minAfter: 0.50, maxAlt: 0.90 };
}

export function sac(x, allowEnPrise = false) {
  const { m, f, fa } = x;
  delete x.sacSq;
  const moved = m.promotion || m.piece;
  const got = m.captured ? VAL[m.captured] : 0;
  const ca = C(fa);
  if (!ca) return false;
  // Collect legally capturable targets once instead of running see() on every friendly piece.
  const attacked = new Set();
  for (const r of ca.moves({ verbose: true })) {
    if (r.captured && VAL[r.captured] >= got + 2) attacked.add(r.to);
  }
  if (!attacked.size) return false;
  if (moved !== 'p' && moved !== 'k' && attacked.has(m.to) && VAL[moved] >= got + 2) {
    const g = see(fa, m.to);
    // Allow net −1 piece sacrifices (e.g. N/B for 2 pawns, R for minor piece + pawn).
    if (got - Math.max(0, g) <= -1) { x.sacP = moved; x.sacSq = m.to; return true; }
  }
  const c0 = C(f); if (!c0 || c0.in_check()) return false;
  const cands = [];
  for (const q of attacked) {
    if (q === m.to) continue;
    const p = ca.get(q);
    if (p && VAL[p.type] >= 3) cands.push({ q, p });
  }
  if (!cands.length) return false;
  const fl = flipF(f);
  let movedWasHung = null;
  // Prefer the highest-value offered piece (e.g. queen over knight on 17...Be6).
  cands.sort((a, b) => VAL[b.p.type] - VAL[a.p.type]);
  for (const { q, p } of cands) {
    if (got - see(fa, q) > -1) continue;
    const alreadyHanging = fl && see(fl, q) >= 1;
    if (alreadyHanging) {
      if (!allowEnPrise) continue;
      if (movedWasHung === null) movedWasHung = fl ? see(fl, m.from) : 0;
      if (movedWasHung >= VAL[p.type]) continue;
      if (x.prevSacSq === q || (x.prevFa && see(x.prevFa, q) >= 1)) continue;
    }
    x.sacP = p.type; x.sacSq = q; return true;
  }
  return false;
}

// Optional PV details used purely for coach explanations ("If they take" / fork / mating line),
// never to veto a Brilliant rating.
function offeredSquare(x) {
  const { m, f, fa } = x;
  if (m.piece === 'p' || m.piece === 'k') return null;
  const cost = (VAL[m.captured] || 0) + 2;
  if (see(fa, m.to) >= cost) return { square: m.to, piece: m.piece };
  if (x.book || C(f).in_check()) return null;
  const before = flipF(f);
  const targets = C(fa).moves({ verbose: true }).filter(r => VAL[r.captured] >= cost);
  for (const r of targets) {
    if (r.to === m.to || see(fa, r.to) < cost) continue;
    if (before && see(before, r.to) >= 2) continue;
    return { square: r.to, piece: r.captured };
  }
  return null;
}

function attachExchange(x) {
  const offered = offeredSquare(x);
  if (!offered) return;
  const lines = [x.a1?.[1], x.a1?.[3]];
  if (x.a0?.[1]?.startsWith(x.m.uci + ' ')) lines.push(x.a0[1].slice(x.m.uci.length + 1));
  for (const line of lines) {
    if (!line || line.slice(2, 4) !== offered.square) continue;
    const moves = pvMoves(x.fa, line, 8);
    if (moves[0]?.m.captured !== offered.piece) continue;
    const initial = mat(x.f, x.m.color);
    const balance = moves.map(step => mat(step.fa, x.m.color) - initial);
    const recovered = balance.findIndex((v, i) => i > 0 && v >= 0 &&
      (i === balance.length - 1 || balance[i + 1] >= 0));
    x.exchange = { moves, recovered };
    return;
  }
}

function secondChoice(f, a0, best, played) {
  const other = a0[3]?.split(' ')[0];
  if (a0[2] == null || !other || other === best || other === played || !C(f).move(uo(other))) return null;
  return Wof(sc(a0[2]));
}

// Conservative proxy based on a concrete threat and two legal defence lines.
function mateThreat(f) {
  const flipped = flipF(f), c = flipped && C(flipped);
  if (!c) return false;
  return c.moves({ verbose: true }).some(m => { c.move(m); const mate = c.in_checkmate(); c.undo(); return mate; });
}
function trickyThreat(x, best) {
  if (x.book || x.recap || !x.a1 || !best || best === x.m.uci) return '';
  const from = Number(x.m.from[1]), to = Number(x.m.to[1]);
  if (x.m.color === 'w' ? to < from : to > from) return '';
  if (x.m.captured && see(x.f, x.m.to) >= 2) return '';
  const top = C(x.f), bm = top.move(uo(best)); if (!bm) return '';
  const first = x.a1[1]?.split(' ')[0], second = x.a1[3]?.split(' ')[0];
  if (!validScore(x.a1[0]) || !validScore(x.a1[2]) || !first || !second || first === second || !C(x.fa).move(uo(first)) || !C(x.fa).move(uo(second))) return '';
  if (Wof(sc(x.a1[0])) - Wof(sc(x.a1[2])) < 0.15) return '';
  if (fork(x.f, x.m.uci) && !fork(x.f, best)) return 'fork';
  if (mateThreat(x.fa) && !mateThreat(top.fen())) return 'mate threat';
  const topMove = { ...bm, uci: best };
  const alt = { f: x.f, fa: top.fen(), m: topMove };
  const probe = { ...x };
  if (!sac(alt) && sac(probe)) {
    attachExchange(probe);
    const ex = probe.exchange, initial = mat(x.f, x.m.color);
    if (ex && ex.recovered < 0 && ex.moves.length >= 6 && mat(ex.moves.at(-1).fa, x.m.color) - initial <= -2) return 'sacrifice';
  }
  return '';
}

// x = { f, fa, m, a0 (engine before), a1 (engine after), book, bn, prev, recap }
export function rate(x) {
  const { f, fa, m, a0, a1 } = x;
  delete x.uncertain; delete x.exchange; delete x.sacP; delete x.sacSq; delete x.trickyKind; delete x.base;
  const s1 = sc(a0[0]), Wb = Wof(s1), Wa = 1 - Wstm(a1, fa); x.Wb = Wb; x.Wa = Wa; x.loss = Math.max(0, Wb - Wa);
  // A named gambit or trap should not hide a clear error.
  if (x.book && x.loss < 0.05) {
    if (m.captured && m.piece !== 'p' && sac(x)) attachExchange(x);
    return 'book';
  }
  const c = C(f); if (c.moves().length === 1) return 'forced';
  const loss = x.loss, best = (a0[1] || '').split(' ')[0];
  const s2 = a0[2] != null ? sc(a0[2]) : null;
  const sA = a1 ? sc(a1[0]) : null;
  const top = m.uci === best;
  const { maxLoss, minAfter, maxAlt } = brilliantThresholds(x.elo);
  const accurate = loss < 0.02 && !x.recap;
  const nearBest = loss < maxLoss && !x.recap;
  const W2 = (accurate || nearBest || top) ? secondChoice(f, a0, best, m.uci) : null;
  // The only move that forces mate counts as brilliant even when other moves also win.
  const onlyMate = s1.mate > 0 && !(s2 && s2.mate > 0);
  const notAlreadyWinning = onlyMate || (W2 != null ? W2 < maxAlt : Wb < 0.96);
  const soundForBrilliant = nearBest || (top && !x.recap && loss < 0.06 && W2 != null && Wa - W2 >= 0.05);
  if (soundForBrilliant && Wa >= minAfter && notAlreadyWinning && sac(x, top)) {
    if (sA?.mate < 0) attachExchange(x);
    return 'brilliant';
  }
  if (top) {
    // Great needs a real, distinct alternative and a meaningful advantage
    // after the move. Do not double-reward obvious exchanges or mate in one.
    // Non-forced escapes from check (e.g. only one winning king move) qualify.
    if (accurate && W2 != null && Math.min(Wb, Wa) - W2 >= 0.15 && Wa >= 0.3 &&
        s1.mate !== 1 &&
        !(m.captured && see(f, m.to) >= 2)) return 'great';
    // A later search can disagree with the earlier top line; do not hide
    // a substantial loss merely because the move was previously top-ranked.
    if (loss < 0.02) return 'best';
    // Conflicting searches do not establish that the engine choice was bad.
    x.uncertain = true;
    const alternative = secondChoice(f, a0, best, m.uci);
    if (alternative == null) return 'good';
    const gap = alternative - Wa;
    return gap <= 0.002 ? 'best' : gap < 0.02 ? 'excellent' : 'good';
  }
  if (s1.mate > 0) {
    const still = sA && sA.mate != null && sA.mate < 0;
    if (still) { const d = -sA.mate - (s1.mate - 1); if (d > 0) return d <= 2 ? 'excellent' : 'good'; }
    else if (loss >= 0.05 && Wa >= 0.6) return 'miss';
  }
  if (loss <= 0.002) return 'best';
  if (loss >= 0.10 && x.prev && x.prev.loss >= 0.10 && Wa >= x.prev.before - 0.02) return 'miss';
  if (loss >= 0.02 && loss < 0.10) {
    x.trickyKind = trickyThreat(x, best);
    if (x.trickyKind) { x.base = loss < 0.05 ? 'good' : 'inaccuracy'; return 'tricky'; }
  }
  return loss < 0.02 ? 'excellent' : loss < 0.05 ? 'good' : loss < 0.10 ? 'inaccuracy' : loss < 0.20 ? 'mistake' : 'blunder';
}

export function bookOf(g) {
  const opening = openingOf(g);
  g.book = opening.book;
  g.bookN = g.book.filter(Boolean).length;
  g.open = hdrOpening(g.H) || opening.name;
  g.eco = g.H.ECO || opening.eco;
}
export function rateK(g, k) {
  const a0 = g.an[k], a1 = g.an[k + 1]; if (a0 === undefined || a1 === undefined || a0 === null) return;
  const m = g.moves[k];
  const elo = +(m.color === 'w' ? g.H?.WhiteElo : g.H?.BlackElo) || null;
  const prevSacSq = k >= 2 ? g.ctx[k - 2]?.sacSq || null : null;
  const prevFa = k >= 2 ? g.fens[k - 1] : null;
  const x = { f: g.fens[k], fa: g.fens[k + 1], m, a0, a1, book: !!g.book[k], bn: g.book[k], prev: null, elo, prevSacSq, prevFa, recap: k > 0 && !!g.moves[k - 1].captured && !!m.captured && m.to === g.moves[k - 1].to };
  if (k > 0 && g.loss[k - 1] != null && g.an[k - 1]) x.prev = { loss: g.loss[k - 1], before: 1 - Wof(sc(g.an[k - 1][0])) };
  g.cls[k] = rate(x); g.loss[k] = x.loss; g.ctx[k] = x;
}

const ACC_CP_CAP = 1500;
function cpClamped(a, f) {
  if (a === null) return term(f) === 'mate' ? -ACC_CP_CAP : 0;
  const s = sc(a[0]);
  return s.mate != null ? (s.mate > 0 ? ACC_CP_CAP : -ACC_CP_CAP) : Math.max(-ACC_CP_CAP, Math.min(ACC_CP_CAP, s.cp));
}
export function cpDropOf(a0, f0, a1, f1) {
  if (a0 === undefined || a1 === undefined || a0 === null) return 0;
  return Math.max(0, cpClamped(a0, f0) - (-cpClamped(a1, f1)));
}
export function moveAccuracy(drop, cpDrop = 0) {
  if (drop <= 0 && cpDrop <= 0) return 100;
  const wAcc = drop <= 0 ? 100 : Math.max(0, Math.min(100, 103.1668100711649 * Math.exp(-0.04354415386753951 * drop) - 3.166924740191411));
  const cAcc = cpDrop <= 0 ? 100 : 100 * Math.exp(-0.003 * cpDrop);
  return Math.min(wAcc, cAcc);
}
const wmean = xs => {
  if (!xs.length) return null;
  const wsum = xs.reduce((s, [, w]) => s + w, 0);
  return wsum ? xs.reduce((s, [a, w]) => s + a * w, 0) / wsum : null;
};
// Per-move accuracy from the drop in win chance (bounded by a centipawn-drop penalty so huge
// errors in decided positions aren't scored 70-85%), averaged with volatility weights.
// Book and forced moves are excluded when other moves exist.
export function accuracy(g) {
  const n = g.moves.length, W = []; g.acc = null; g.mAcc = [];
  for (let i = 0; i <= n; i++) { const w = Ww(g, i); if (w == null) return; W.push(w * 100); }
  const ws = Math.max(2, Math.min(8, Math.floor(W.length / 10))), wins = [];
  for (let i = 0; i < Math.min(ws, W.length) - 2; i++) wins.push(W.slice(0, ws));
  for (let i = 0; i + ws <= W.length; i++) wins.push(W.slice(i, i + ws));
  const sd = a => { const mu = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - mu) ** 2, 0) / a.length); };
  const all = { w: [], b: [] }, rated = { w: [], b: [] };
  for (let k = 0; k < n; k++) {
    const col = g.moves[k].color, be = col === 'w' ? W[k] : 100 - W[k], af = col === 'w' ? W[k + 1] : 100 - W[k + 1];
    const cpDrop = cpDropOf(g.an[k], g.fens[k], g.an[k + 1], g.fens[k + 1]);
    const p = [moveAccuracy(be - af, cpDrop), Math.max(0.5, Math.min(12, sd(wins[k] || [50])))];
    g.mAcc[k] = p; all[col].push(p);
    const c = g.cls && g.cls[k];
    if (c !== 'book' && c !== 'forced') rated[col].push(p);
  }
  g.acc = { w: wmean(rated.w.length ? rated.w : all.w), b: wmean(rated.b.length ? rated.b : all.b) };
}
export function acpl(g) {
  const s = { w: [0, 0], b: [0, 0] }; g.cpl = [];
  for (let k = 0; k < g.moves.length; k++) {
    const a = cpW(g, k), b = cpW(g, k + 1); if (a == null || b == null) continue;
    const col = g.moves[k].color, l = Math.max(0, col === 'w' ? a - b : b - a);
    g.cpl[k] = l; s[col][0] += l; s[col][1]++;
  }
  g.acpl = { w: s.w[1] ? Math.round(s.w[0] / s.w[1]) : null, b: s.b[1] ? Math.round(s.b[0] / s.b[1]) : null };
  const complete = completeAnalysis(g);
  g.grate = !complete ? { w: null, b: null } : { w: gameRating(g.acc?.w, g.acpl.w, s.w[1], Number(g.H?.WhiteElo)), b: gameRating(g.acc?.b, g.acpl.b, s.b[1], Number(g.H?.BlackElo)) };
}
function validScore(score) { return Number.isFinite(score) || (typeof score === 'string' && /^#-?[1-9]\d*$/.test(score)); }
export function completeAnalysis(g) {
  return Array.isArray(g.an) && g.fens.every((f, i) => g.an[i] === null ? !!term(f) : Array.isArray(g.an[i]) && validScore(g.an[i][0]));
}
export const GAME_RATING_VERSION = 5;
const RATING_ANCHORS = [
  [0, 100], [45, 100], [50, 200], [55, 350], [60, 550], [65, 750],
  [70, 1000], [75, 1250], [80, 1500], [85, 1800], [90, 2100],
  [95, 2500], [98, 2750], [100, 3000],
];
function accuracyRating(a) {
  for (let i = 1; i < RATING_ANCHORS.length; i++) {
    const [a0, r0] = RATING_ANCHORS[i - 1], [a1, r1] = RATING_ANCHORS[i];
    if (a <= a1) return r0 + (r1 - r0) * (a - a0) / (a1 - a0);
  }
  return RATING_ANCHORS[RATING_ANCHORS.length - 1][1];
}
// A relative game estimate, not calibrated player Elo.
// Anchored to accuracy across the full range (no artificial 350+ floor),
// uses a modest loss and optional player-rating adjustment, and dampens
// high estimates on short games (10–39 evaluated moves).
export function gameRating(accuracy, cpl, n, rating = null) {
  if (!Number.isFinite(accuracy) || !Number.isFinite(cpl) || !Number.isFinite(n) || n < 10) return null;
  const a = Math.max(0, Math.min(100, accuracy));
  const ramp = Math.max(0, Math.min(1, (a - 54) / 19));
  const context = Number.isFinite(rating) && rating >= 100 && rating <= 3500 ? Math.max(-100, Math.min(100, (rating - 800) * 0.1)) * ramp : 0;
  const base = accuracyRating(a) - Math.min(50, Math.max(0, cpl - 40) * 0.5) * ramp + context;
  const confidence = 0.7 + 0.3 * Math.min(1, (n - 10) / 30);
  const estimate = base > 1200 ? 1200 + (base - 1200) * confidence : base;
  return Math.max(100, Math.min(3200, Math.round(estimate / 50) * 50));
}
// Phases as lichess divides them: middlegame when pieces leave the back ranks or trades begin, endgame at 6 or fewer pieces.
const minorsMajors = f => { let n = 0; for (const ch of f.split(' ')[0]) if ('nbrqNBRQ'.includes(ch)) n++; return n; };
const sparse = f => { const r = f.split(' ')[0].split('/'), cnt = (s, up) => [...s].filter(ch => /[a-z]/i.test(ch) && (ch === ch.toUpperCase()) === up).length; return cnt(r[7], true) < 4 || cnt(r[0], false) < 4; };
export const PHASES = ['Opening', 'Middlegame', 'Endgame'];
export function phases(g) {
  let mg = -1, eg = -1;
  for (let i = 0; i < g.fens.length; i++) {
    const f = g.fens[i], n = minorsMajors(f);
    if (mg < 0 && (n <= 10 || sparse(f))) mg = i;
    if (n <= 6) { eg = i; break; }
  }
  if (eg < 0) eg = g.fens.length;
  if (mg < 0 || mg > eg) mg = eg;
  g.ph = { mg, eg };
  const xs = { w: [[], [], []], b: [[], [], []] };
  (g.mAcc || []).forEach((p, k) => {
    const c = g.cls && g.cls[k];
    if (p && c !== 'book' && c !== 'forced') xs[g.moves[k].color][phaseOf(g, k)].push(p);
  });
  g.phAcc = g.mAcc && g.mAcc.length ? { w: xs.w.map(wmean), b: xs.b.map(wmean) } : null;
}
export const phaseOf = (g, k) => k < g.ph.mg ? 0 : k < g.ph.eg ? 1 : 2;

// Clock use from %clk comments.
export function timeUse(g) {
  if (!g.moves.some(m => m.clk != null)) { g.time = null; return; }
  const tc = tcOf(g.H.TimeControl), base = tc && !tc.daily ? tc.base : null, inc = (tc && tc.inc) || 0;
  const thr = base ? Math.round(Math.min(30, Math.max(5, base * 0.1))) : 30;
  const T = { thr, base, inc, think: [], w: { used: 0, n: 0, max: 0, maxK: -1, low: 0, lowBad: 0 }, b: { used: 0, n: 0, max: 0, maxK: -1, low: 0, lowBad: 0 } };
  const last = { w: base, b: base };
  g.moves.forEach((m, k) => {
    const s = m.color; if (m.clk == null) return;
    const before = last[s];
    if (before != null) {
      const t = Math.max(0, before - m.clk + inc), o = T[s];
      o.used += t; o.n++; T.think[k] = t;
      if (t > o.max) { o.max = t; o.maxK = k; }
      if (before < thr) { o.low++; if (g.cls && KEY[g.cls[k]]) o.lowBad++; T.think[k] = t; }
    }
    last[s] = m.clk;
  });
  g.time = T;
}
export function keyMoments(g, n = 5) {
  const out = [];
  g.cls.forEach((c, k) => {
    if (!c) return;
    if (c === 'brilliant' || c === 'great' || c === 'tricky') out.push({ k, c, w: c === 'brilliant' ? 0.6 : c === 'great' ? 0.35 : 0.25 });
    else if (KEY[c]) out.push({ k, c, w: g.loss[k] || 0 });
  });
  return out.sort((a, b) => b.w - a.w).slice(0, n).sort((a, b) => a.k - b.k);
}

// Run every rating and stat for a game whose engine results (g.an) are known.
export function reviewGame(g) {
  if (!g.book) bookOf(g);
  const n = g.moves.length;
  g.cls = new Array(n).fill(null); g.loss = new Array(n).fill(null); g.ctx = [];
  for (let k = 0; k < n; k++) rateK(g, k);
  g.bookN = g.cls.filter(c => c === 'book').length;
  accuracy(g); acpl(g); phases(g); timeUse(g);
  g.tags = { w: {}, b: {} }; g.code = [];
  g.cls.forEach((c, k) => { if (c && (BAD[c] || (c === 'tricky' && g.ctx[k]?.base === 'inaccuracy')) && g.ctx[k]) { const code = why(g.ctx[k]).code, s = g.moves[k].color; g.code[k] = code; g.tags[s][code] = (g.tags[s][code] || 0) + 1; } });
  const adv = { w: -1000, b: -1000 };
  for (let i = 0; i <= n; i++) { const v = cpW(g, i); if (v == null) continue; adv.w = Math.max(adv.w, v); adv.b = Math.max(adv.b, -v); }
  g.adv = adv;
}
export const isDone = g => g.an.every(a => a !== undefined);

// Small summary stored with the game, used by the stats page.
export const SUMMARY_VERSION = 8;
export function summary(g) {
  const cnt = { w: {}, b: {} }, trickyInaccuracy = { w: 0, b: 0 };
  g.cls.forEach((c, k) => { if (c) { const side = g.moves[k].color; cnt[side][c] = (cnt[side][c] || 0) + 1; if (c === 'tricky' && g.ctx[k]?.base === 'inaccuracy') trickyInaccuracy[side]++; } });
  const r1 = v => v == null ? null : Math.round(v * 10) / 10;
  const bad = [];
  g.cls.forEach((c, k) => { if (KEY[c] && g.ctx[k]) bad.push({ k, c, f: g.fens[k], u: g.moves[k].uci, b: (g.an[k][1] || '').split(' ')[0], code: g.code[k] || '', loss: Math.round((g.loss[k] || 0) * 100) }); });
  bad.sort((a, b) => b.loss - a.loss);
  const tm = g.time ? { thr: g.time.thr, w: { used: Math.round(g.time.w.used), n: g.time.w.n, low: g.time.w.low, lowBad: g.time.w.lowBad }, b: { used: Math.round(g.time.b.used), n: g.time.b.n, low: g.time.b.low, lowBad: g.time.b.lowBad } } : null;
  return {
    v: SUMMARY_VERSION, trickyInaccuracy, acc: g.acc ? { w: r1(g.acc.w), b: r1(g.acc.b) } : null, acpl: g.acpl, cnt,
    ph: g.phAcc ? { w: g.phAcc.w.map(r1), b: g.phAcc.b.map(r1) } : null,
    tags: g.tags, time: tm, adv: g.adv, book: g.bookN || 0, bad: bad.slice(0, 30),
    moves: { w: g.moves.filter(m => m.color === 'w').length, b: g.moves.filter(m => m.color === 'b').length },
  };
}
