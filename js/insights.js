// What your analysed games say about you, for the Tactics and Coach views:
//  - puzzles from your own positions: punishing your opponents' mistakes, the wins you missed, and the
//    replies your opponents had after your blunders (so you learn to see the threat);
//  - your mistakes ("slips"): where, how, and the moves that led there (the training bots replay them);
//  - facts about how you play: castling, early queen moves, captures and checks, time trouble, converting
//    won positions, and so on.
// Worked out once per game (and per analysis of it) and kept in this browser, so reopening is instant.
import { parseGame } from './pgn.js';
import { db, unpack } from './store.js';
import { reviewGame, KEY } from './classify.js';
import { meColor } from './settings.js';
import { outcome } from './library.js';
import { sc, Wof, swing, stm, oth, C, uo, fork, see, VAL, cpW } from './chessx.js';
import { gameTime } from './util.js';

const V = 6;                                 // bump when what is worked out changes
const keyOf = r => r.id + '|' + (r.analysedAt || 0) + '|' + (r.depth || '');
let mem = null, dirty = false, saveT = null;
async function cache() {
  if (mem) return mem;
  const o = await db.blob('insights').catch(() => null);
  mem = new Map(o && o.v === V ? o.items : []);
  return mem;
}
function persist() {
  dirty = true; clearTimeout(saveT);
  saveT = setTimeout(() => { if (!dirty) return; dirty = false; db.setBlob('insights', { v: V, items: [...mem] }).catch(() => {}); }, 1500);
}

const THEME = { mate: 'Checkmate', fork: 'Fork', free: 'Free material', tactic: 'Winning tactic', defend: 'Avoid your blunder' };
export const THEMES = THEME;
export const KIND = { punish: 'Punish their mistake', missed: 'A win you missed', threat: 'See their threat', defend: 'Avoid your blunder' };

// A puzzle from position i of the game: the side to move has a clear best move (much better than the
// second best) that wins material or mates. The solution is the engine line, as long as it takes to cash in.
function puzzleAt(g, i, side, kind, r, me) {
  const f = g.fens[i], a = g.an[i];
  if (!f || !a || !a[1] || stm(f) !== side) return null;
  const s1 = sc(a[0]), s2 = a[2] != null ? sc(a[2]) : null, W1 = Wof(s1), W2 = s2 ? Wof(s2) : null;
  const onlyMate = s1.mate > 0 && !(s2 && s2.mate > 0);
  if (W1 < 0.75 || !(onlyMate || (W2 != null && W1 - W2 >= 0.2))) return null;
  const pv = a[1].split(' ');
  let n = 0, mate = null;
  if (s1.mate > 0 && s1.mate <= 5 && pv.length >= 2 * s1.mate - 1) { n = s1.mate; mate = s1.mate; }
  else for (const t of [1, 2, 3]) { if (pv.length >= 2 * t && swing(f, pv.slice(0, 2 * t), side) >= 2) { n = t; break; } }
  if (!n) return null;
  if (!mate) {
    // the combination goes on while your next move is forcing (a capture or a check) and wins at least two more points
    const cc = C(f); if (!cc) return null;
    for (const u of pv.slice(0, 2 * n)) if (!cc.move(uo(u))) break;
    while (n < 4 && pv.length >= 2 * n + 2) {
      const nx = cc.move(uo(pv[2 * n])); if (!nx) break; cc.undo();
      if (!(nx.captured || /[+#]/.test(nx.san)) || swing(f, pv.slice(0, 2 * n + 2), side) < swing(f, pv.slice(0, 2 * n), side) + 2) break;
      if (!cc.move(uo(pv[2 * n])) || !cc.move(uo(pv[2 * n + 1]))) break;
      n++;
    }
  }
  const c = C(f), m1 = c && c.move(uo(pv[0])); if (!m1) return null;
  const theme = mate ? 'mate' : fork(f, pv[0]) ? 'fork' : m1.captured && VAL[m1.captured] - Math.max(0, see(c.fen(), m1.to)) >= 2 ? 'free' : 'tactic';
  // a rough difficulty, on the same scale as player ratings
  const quiet = !m1.captured && !m1.san.includes('+');
  const rating = Math.round(450 + 260 * (n - 1) + (quiet ? 280 : 0) + (theme === 'tactic' ? 120 : 0) + (mate ? 60 * (mate - 1) : 0));
  const played = g.moves[i] ? g.moves[i].uci : '';
  return { id: r.id + '|' + i + '|' + kind, gid: r.id, i, kind, theme, f, side, pf: i > 0 ? g.fens[i - 1] : null, prev: i > 0 ? g.moves[i - 1].uci : '', pv: pv.slice(0, 2 * n - 1), n, mate, rating, played, found: played === pv[0],
    date: r.date || '', opp: me === 'w' ? r.black : r.white, me };
}

// Everything for one game, or null if it isn't yours or isn't analysed.
function work(r) {
  const me = meColor(r.white, r.black); if (!me || !r.sum || !r.an) return null;
  let g; try { g = parseGame(r.pgn); g.an = unpack(r.an, g.fens.length); reviewGame(g); } catch (e) { return null; }
  if (g.H.FEN) return null;                     // games from a set-up position are left out
  const opp = oth(me), n = g.moves.length, puz = [], slips = [];
  for (let k = 0; k < n; k++) {
    const m = g.moves[k], c = g.cls[k]; if (!c || !KEY[c] || !g.ctx[k]) continue;
    if (m.color === opp) { const p = puzzleAt(g, k + 1, me, 'punish', r, me); if (p) puz.push(p); continue; }
    const code = g.code[k] || 'positional', best = (g.an[k] && g.an[k][1] || '').split(' ')[0];
    slips.push({ gid: r.id, k, f: g.fens[k], u: m.uci, san: m.san, best, c, code, loss: Math.round((g.loss[k] || 0) * 100),
      line: g.moves.slice(0, k).map(x => x.uci), date: r.date || '', opp: me === 'w' ? r.black : r.white, me, t: gameTime(r) });
    if (/missed$/.test(code)) { const p = puzzleAt(g, k, me, 'missed', r, me); if (p) puz.push(p); }
    else if (code !== 'positional') {
      const p = puzzleAt(g, k + 1, opp, 'threat', r, me); if (p) puz.push(p);
      // the position before your blunder: find any safe move (checked by the engine when you play it)
      if (g.an[k] && Wof(sc(g.an[k][0])) >= 0.35) puz.push({ id: r.id + '|' + k + '|defend', gid: r.id, i: k, kind: 'defend', theme: 'defend', f: g.fens[k], side: me, pf: k > 0 ? g.fens[k - 1] : null, prev: k > 0 ? g.moves[k - 1].uci : '', pv: best ? [best] : [], n: 1, mate: null,
        rating: 700 + Math.round((g.loss[k] || 0) * 400), played: m.uci, found: false, date: r.date || '', opp: me === 'w' ? r.black : r.white, me, code });
    }
  }
  // how you play
  const mine = g.moves.filter(m => m.color === me), ks = g.moves.findIndex(m => m.color === me && /[kq]/.test(m.flags) && m.piece === 'k');
  const st = {
    me, res: outcome(r, me), t: gameTime(r), speed: r.speed || '', eco: r.eco || '', open: r.opening || '', n: mine.length,
    acc: r.sum.acc ? r.sum.acc[me] : null, ph: r.sum.ph ? r.sum.ph[me] : null, tags: (r.sum.tags || {})[me] || {}, cnt: (r.sum.cnt || {})[me] || {},
    castle: ks >= 0 ? Math.floor(ks / 2) + 1 : 0, castleSide: ks >= 0 ? (g.moves[ks].flags.includes('k') ? 'k' : 'q') : '',
    queenEarly: mine.slice(0, 8).filter(m => m.piece === 'q').length,
    caps: mine.filter(m => m.captured).length, checks: mine.filter(m => m.san.includes('+')).length,
    pawnEarly: mine.slice(0, 10).filter(m => m.piece === 'p').length,
    adv: g.adv ? g.adv[me] : null, oppAdv: g.adv ? g.adv[opp] : null, term: r.term || '',
    low: r.sum.time ? r.sum.time[me].low : 0, lowBad: r.sum.time ? r.sum.time[me].lowBad : 0,
    first: g.moves[me === 'w' ? 0 : 1] ? g.moves[me === 'w' ? 0 : 1].san : '', reply: me === 'b' && g.moves[0] ? g.moves[0].san : '',
  };
  // a won position you didn't win: the first time you were 3 points or more ahead, on your move
  let win = null;
  if (outcome(r, me) !== 'w') for (let i = 10; i < g.fens.length; i++) {
    const v = cpW(g, i); if (v == null || stm(g.fens[i]) !== me) continue;
    if ((me === 'w' ? v : -v) >= 300) { win = { gid: r.id, i, f: g.fens[i], adv: me === 'w' ? v : -v, date: r.date || '', opp: me === 'w' ? r.black : r.white, me, res: outcome(r, me) }; break; }
  }
  return { puz, slips, st, win };
}

// All your analysed games, worked out (newest first). onProgress(done, total) while it runs.
export async function gatherAll(records, onProgress) {
  const C0 = await cache(), out = [], todo = records.filter(r => r.sum && meColor(r.white, r.black));
  let t0 = performance.now(), done = 0;
  for (const r of todo) {
    const k = keyOf(r);
    let v = C0.get(k);
    if (v === undefined) { v = work(r); C0.set(k, v); persist(); }
    if (v) out.push(Object.assign({ r }, v));
    done++;
    if (performance.now() - t0 > 30) { if (onProgress) onProgress(done, todo.length); await new Promise(res => setTimeout(res)); t0 = performance.now(); }
  }
  // forget games that were deleted or re-analysed
  const live = new Set(todo.map(keyOf)); for (const k of [...C0.keys()]) if (!live.has(k)) { C0.delete(k); persist(); }
  return out.sort((a, b) => b.st.t - a.st.t);
}

/* ---------- your play style, from many games ---------- */
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const avg = xs => { const v = xs.filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
export function profile(G) {
  const S = G.map(x => x.st), n = S.length;
  if (!n) return null;
  const moves = S.reduce((s, x) => s + x.n, 0) || 1;
  const res = { w: 0, d: 0, l: 0 }; for (const x of S) if (x.res) res[x.res]++;
  const tags = {}; for (const x of S) for (const [k, v] of Object.entries(x.tags)) tags[k] = (tags[k] || 0) + v;
  const ph = [0, 1, 2].map(i => avg(S.map(x => x.ph ? x.ph[i] : null)));
  const castled = S.filter(x => x.castle), late = castled.filter(x => x.castle > 12).length;
  const winning = S.filter(x => x.adv != null && x.adv >= 300), thrown = winning.filter(x => x.res !== 'w');
  const losing = S.filter(x => x.oppAdv != null && x.oppAdv >= 300), saved = losing.filter(x => x.res !== 'l');
  const lowGames = S.filter(x => x.low > 0), lowBad = S.reduce((s, x) => s + x.lowBad, 0);
  const blunders = S.reduce((s, x) => s + (x.cnt.blunder || 0), 0), mistakes = S.reduce((s, x) => s + (x.cnt.mistake || 0) + (x.cnt.miss || 0), 0);
  // openings: by the name, your results and accuracy in each
  const op = new Map();
  for (const x of S) {
    const name = (x.open || x.eco || 'Unknown opening').split(':')[0].replace(/\s+(Variation|Defense|Defence|Opening|Game|Attack)$/i, m => m).trim();
    const k = x.me + '|' + name, o = op.get(k) || { name, side: x.me, n: 0, w: 0, d: 0, l: 0, acc: [] };
    o.n++; if (x.res) o[x.res]++; if (x.acc != null) o.acc.push(x.acc); op.set(k, o);
  }
  const openings = [...op.values()].map(o => Object.assign(o, { score: (o.w + o.d / 2) / o.n, acc: avg(o.acc) })).sort((a, b) => b.n - a.n);
  const P = {
    n, res, moves, tags, ph, blunders, mistakes, openings,
    acc: avg(S.map(x => x.acc)), perGameBlunders: blunders / n,
    castleRate: pct(castled.length, n), castleAvg: avg(castled.map(x => x.castle)), lateCastle: pct(late, castled.length || 1),
    queenEarly: pct(S.filter(x => x.queenEarly >= 2).length, n),
    capRate: Math.round(100 * S.reduce((s, x) => s + x.caps, 0) / moves), checkRate: Math.round(100 * S.reduce((s, x) => s + x.checks, 0) / moves),
    pawnEarly: avg(S.map(x => x.pawnEarly)),
    winning: winning.length, thrown: thrown.length, losing: losing.length, saved: saved.length,
    lowGames: lowGames.length, lowBad,
    flagged: S.filter(x => x.res === 'l' && /time/i.test(x.term)).length,
  };
  P.traits = traits(P);
  return P;
}

// A few words for how you play, each with the numbers behind it.
function traits(P) {
  const out = [];
  if (P.capRate >= 24 || P.checkRate >= 9) out.push({ k: 'Attacker', why: 'You capture or give check often (' + P.capRate + '% of your moves capture, ' + P.checkRate + '% give check). You like to force the play.' });
  else if (P.capRate <= 15 && P.checkRate <= 5) out.push({ k: 'Quiet manoeuvrer', why: 'Few of your moves are captures or checks (' + P.capRate + '% and ' + P.checkRate + '%). You prefer to build up slowly.' });
  else out.push({ k: 'All-rounder', why: 'You mix quiet moves and forcing ones (' + P.capRate + '% captures, ' + P.checkRate + '% checks).' });
  if (P.queenEarly >= 30) out.push({ k: 'Early queen', why: 'In ' + P.queenEarly + '% of your games you move the queen twice or more in your first 8 moves. It can be chased around while your other pieces wait.' });
  if (P.castleRate < 60) out.push({ k: 'King in the middle', why: 'You castle in only ' + P.castleRate + '% of your games. An uncastled king is the easiest target there is.' });
  else if (P.lateCastle >= 40) out.push({ k: 'Late castler', why: 'When you castle, it is after move 12 in ' + P.lateCastle + '% of games (on average move ' + Math.round(P.castleAvg) + ').' });
  else out.push({ k: 'Safe king', why: 'You castle in ' + P.castleRate + '% of your games, on average by move ' + Math.round(P.castleAvg || 0) + '.' });
  if (P.winning >= 3 && P.thrown / P.winning >= 0.35) out.push({ k: 'Lets wins slip', why: 'You were clearly winning (3 points or more ahead) in ' + P.winning + ' games but won only ' + (P.winning - P.thrown) + ' of them.' });
  if (P.losing >= 3 && P.saved / P.losing >= 0.35) out.push({ k: 'Fighter', why: 'You were clearly losing in ' + P.losing + ' games and still saved ' + P.saved + ' of them.' });
  if (P.lowGames >= 3 && P.lowBad >= 3) out.push({ k: 'Time trouble', why: 'You got low on time in ' + P.lowGames + ' games and made ' + P.lowBad + ' big mistakes while short of time.' });
  if (P.flagged >= 2) out.push({ k: 'Flags', why: 'You lost ' + P.flagged + ' games on time.' });
  const [o, m, e] = P.ph;
  if (o != null && m != null && e != null) {
    const best = Math.max(o, m, e), worst = Math.min(o, m, e), nm = ['opening', 'middlegame', 'endgame'];
    if (best - worst >= 5) out.push({ k: 'Strongest in the ' + nm[[o, m, e].indexOf(best)], why: 'Your accuracy: opening ' + o.toFixed(0) + ', middlegame ' + m.toFixed(0) + ', endgame ' + e.toFixed(0) + '. The ' + nm[[o, m, e].indexOf(worst)] + ' is where you lose most.' });
  }
  return out;
}
