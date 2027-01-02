// A board you play on, shared by Tactics and the training bots: your moves, the bot's replies, and the
// engine's verdict on each of your moves (what went wrong, and what should have been played instead).
import { Board } from './board.js';
import { S } from './settings.js';
import { bus } from './util.js';
import { C, uo, rec, stm, kingSq, numSan, sanOf, flipF, see, VAL, getMe, setMe } from './chessx.js';
import { play, kindFor } from './sound.js';
import { listEngines, Engine } from './engine.js';
import { evx } from './analyzer.js';
import { rate, BAD } from './classify.js';
import { why, ideaOf } from './coach.js';

export function makeBoard(el, onMove, more = {}) {
  const b = new Board(el, Object.assign({ onMove, onIllegal: () => play('illegal') }, more));
  const look = () => { b.theme(S.theme); b.pieceSet(S.pieces); b.showCoords(S.coords); b.speed = S.anim; b.hlLast = S.hlLast; b.drawHl(); };
  look(); bus.on('settings', k => { if (['theme', 'pieces', 'coords', 'anim', 'hlLast'].includes(k)) look(); });
  return b;
}

let warmT = null;
// Show a position. You can move only when it is your turn (you = 'w' or 'b') and moving is allowed.
export function show(b, fen, { last = null, anim = null, you = null, lock = false } = {}) {
  const c = C(fen);
  b.setPos(fen, { last, check: c.in_check() ? kingSq(fen, stm(fen)) : null, anim });
  b.setAuto([]); b.setBadge(null);   // arrows and a rating badge belong to the position they were given for
  const d = new Map();
  if (you && !lock && stm(fen) === you && !c.game_over()) for (const m of c.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
  b.setMovable(d.size ? you : null, d);
  // Defer engine warm-up until piece animations settle so dragging stays smooth.
  clearTimeout(warmT);
  if (d.size) warmT = setTimeout(() => { warmT = null; evx(fen).catch(() => {}); }, 350);
}

// A move on a position: { m, fa, snd } or null if illegal.
export function apply(fen, from, to, promo) {
  const c = C(fen), r = c && c.move(typeof from === 'string' && from.length > 2 ? uo(from) : { from, to, promotion: promo || 'q' });
  if (!r) return null;
  const m = rec(r), fa = c.fen();
  return { m, fa, snd: kindFor(m, fa) };
}

// The engine's verdict on a move: { c (rating), code, wrong (what went wrong), should (what to play
// instead, and what it does), best, bst, a0, a1 }. side: whose move it was, so the text says "your".
export async function judge(f, m, fa) {
  const [a0, a1] = await Promise.all([evx(f), evx(fa)]);
  if (!a0) return null;
  const x = { f, fa, m, a0, a1, book: false, prev: null }, c = rate(x);
  const best = (a0[1] || '').split(' ')[0], bst = best && best !== m.uci ? numSan(f, sanOf(f, best)) : '';
  const old = getMe(); setMe(m.color);
  let wrong = '', should = '', code = '';
  try {
    if (BAD[c]) {
      const w = why(x); code = w.code;
      wrong = w.text || (c === 'miss' ? 'This lets the chance slip away.' : c === 'inaccuracy' ? numSan(f, m.san) + ' is a little loose.' : numSan(f, m.san) + ' makes your position clearly worse.');
      const id = best ? ideaOf(f, best) : '';
      if (bst && !wrong.includes(bst)) should = 'Better was ' + bst + (id ? ', which ' + id : '') + '.';
    }
  } finally { setMe(old); }
  return { c, code, wrong, should, best, bst, a0, a1, Wa: x.Wa, Wb: x.Wb, loss: x.loss };
}

/* ---------- the bots ---------- */
// Scores from a side's point of view, with mates as very large numbers.
const val = s => typeof s === 'number' ? s : (+s.slice(1) > 0 ? 100000 - +s.slice(1) : -100000 - +s.slice(1));
// can the side that just moved win something next move if left alone? (a threat, or a trap for the other side)
function makesThreat(fa) {
  const fl = flipF(fa); if (!fl) return false;
  return C(fl).moves({ verbose: true }).some(q => q.captured && q.captured !== 'k' && see(fl, q.to) >= 2);
}

export const LEVELS = [[400, 'Beginner (400)'], [600, 'Novice (600)'], [800, 'Casual (800)'], [1000, 'Club (1000)'], [1200, 'Improving (1200)'], [1500, 'Strong club (1500)'], [1800, 'Expert (1800)'], [2200, 'Master (2200)']];

// A bot of a given strength. Strong bots play the engine's choice; weaker ones sometimes pick a worse move,
// the way people at that level do. With traps, it prefers moves that set up threats of the kind you miss.
export class Bot {
  // style (optional): play like the user's real opponents, { blunder, mistake, inacc: rates per move, miss: how often they
  // don't take a piece or mate that is there for the taking }, measured from the user's analysed games (trainer.js oppStyle)
  constructor(elo, style = null) { this.elo = elo; this.style = style; this.e = null; this.q = Promise.resolve(); }
  async engine() {
    const list = await listEngines(), spec = list.find(e => e.id === S.engine) || list[0];
    if (!this.e || this.e.dead || this.e.spec.id !== spec.id) { if (this.e) this.e.kill(); this.e = Object.assign(new Engine(spec, 'bot'), { tw: spec.threads ? 2 : 1, hw: 32 }); }
    await this.e.load(); return this.e;
  }
  move(fen, o = {}) { const p = this.q.then(() => this.pick(fen, o)); this.q = p.catch(() => {}); return p; }
  // the move to play. Afterwards top is the best score the bot saw and played the score of the move it chose (both from
  // its side, null when unknown), so the Coach can tell when you gave something away or found a strong move.
  async pick(fen, o = {}) {
    this.top = null; this.vals = new Map();
    const u = await this.pick0(fen, o);
    this.played = u && this.vals.has(u) ? this.vals.get(u) : null;
    return u;
  }
  async pick0(fen, { traps = false, personality = null } = {}) {
    const c = C(fen); if (!c || c.game_over()) return null;
    const legal = c.moves({ verbose: true }), E = this.elo;
    if (this.style) return this.like(fen, legal, traps);
    // now and then a weak bot just plays something
    const wild = E < 600 ? 0.12 : E < 900 ? 0.06 : E < 1200 ? 0.025 : 0;
    if (Math.random() < wild) { const m = legal[Math.floor(Math.random() * legal.length)]; return m.from + m.to + (m.promotion || ''); }
    const e = await this.engine();
    const depth = E < 700 ? 3 : E < 1000 ? 5 : E < 1300 ? 7 : E < 1600 ? 9 : E < 1900 ? 12 : 16;
    const r = await e.search(fen, 'go depth ' + depth, E >= 2000 ? 1 : 5, null, 3000);
    const L = (r && r.lines || []).filter(l => l.pv && l.pv[0]);
    if (!L.length) { const m = legal[0]; return m.from + m.to + (m.promotion || ''); }
    const top = val(L[0].s), T = Math.max(0, (1900 - E) / 6);
    this.top = top; for (const l of L) this.vals.set(l.pv[0], val(l.s));
    if (!T && !traps && !personality) return L[0].pv[0];
    const w = L.map(l => {
      const v = val(l.s), drop = top - v;
      if (drop > 800 && E >= 800) return 0;
      let x = T ? Math.exp(-drop / T) : (drop === 0 ? 1 : 0);
      if (traps && drop <= Math.max(40, T / 2)) { const a = apply(fen, l.pv[0]); if (a && makesThreat(a.fa)) x *= 3; }
      if (personality && drop <= 80) {
        const a = apply(fen, l.pv[0]);
        if (a) {
          const m = a.m, dest = m.to || '', central = ['d4','e4','d5','e5'].includes(dest);
          if (personality === 'tempo' && (m.san?.includes('+') || (m.piece !== 'p' && m.piece !== 'k' && (m.color === 'w' ? +dest[1] >= 5 : +dest[1] <= 4)))) x *= m.san?.includes('+') ? 4 : 1.8;
          if (personality === 'position' && (central || (['n','b'].includes(m.piece) && ['c3','f3','c6','f6','d2','e2','d7','e7'].includes(dest)))) x *= 3;
          if (personality === 'tactics' && (m.captured || m.san?.includes('+'))) x *= 3;
          if (personality === 'endgame' && ((top >= 0 && m.captured === 'q') || m.piece === 'p' || m.piece === 'k')) x *= 2.6;
          if (personality === 'solid' && ((m.flags || '').includes('k') || (m.flags || '').includes('q') || (drop <= 30 && !m.captured && m.piece !== 'p'))) x *= 2.5;
          if (personality === 'gambit' && ((m.piece === 'p' && 'cdef'.includes(dest[0])) || m.captured || m.san?.includes('+'))) x *= 2.8;
          if (personality === 'knight' && m.piece === 'n') x *= (['c5','d5','e5','f5','c4','d4','e4','f4'].includes(dest) ? 4 : 2.2);
          if (personality === 'bishop' && (m.piece === 'b' || (m.piece === 'q' && Math.abs(m.from.charCodeAt(0) - dest.charCodeAt(0)) === Math.abs(+m.from[1] - +dest[1])))) x *= 2.8;
        }
      }
      return x;
    });
    let sum = w.reduce((s, x) => s + x, 0), roll = Math.random() * sum;
    if (!sum) return L[0].pv[0];
    for (let i = 0; i < L.length; i++) { roll -= w[i]; if (roll <= 0) return L[i].pv[0]; }
    return L[0].pv[0];
  }
  // Play like the user's opponents: most moves are sound, but blunders, mistakes and inaccuracies come as often as they did in
  // the user's games, and a chance the user hands over is missed as often as they missed it.
  async like(fen, legal, traps) {
    const st = this.style, e = await this.engine(), uci = m => m.from + m.to + (m.promotion || ''), any = a => a[Math.floor(Math.random() * a.length)];
    const r = await e.search(fen, 'go depth 8', 5, null, 2500);
    const L = (r && r.lines || []).filter(l => l.pv && l.pv[0]).map(l => ({ u: l.pv[0], v: val(l.s) }));
    if (!L.length) return uci(legal[0]);
    const top = L[0].v, drop = l => top - l.v;
    this.top = top; for (const l of L) this.vals.set(l.u, l.v);
    // moves that hand material over (a piece left hanging, a defender walked away): the typical slip at this level.
    // lost = what they can then take, less what the move took and what they could take already
    const grab = f => { const c = f && C(f); if (!c) return 0; let b = 0; for (const m of c.moves({ verbose: true })) if (m.flags.indexOf('c') >= 0 && m.captured !== 'k') { try { b = Math.max(b, see(f, m.to)); } catch (x) { /* a line that takes a king: not a real position */ } } return b; };
    let LOSS = null;
    const loses = () => LOSS || (LOSS = (() => { const base = C(fen).in_check() ? 0 : grab(flipF(fen)); return legal.map(m => { const a = apply(fen, uci(m)); if (!a || C(a.fa).in_checkmate()) return null; return { u: uci(m), n: grab(a.fa) - (m.captured ? VAL[m.captured] : 0) - base }; }).filter(Boolean); })());
    const loose = (lo, hi = 99) => loses().filter(x => x.n >= lo && x.n < hi).map(x => x.u);
    // a chance handed over (material or mate for the taking): missed as often as the user's opponents missed theirs
    const gift = (top >= 250 && (L.length < 2 || top - L[1].v >= 200)) || top > 50000;
    if (gift && Math.random() < st.miss) {
      const win = L[0].u, bad = new Set(loose(2)), quiet = legal.map(uci).filter(u => u !== win && !bad.has(u));
      if (quiet.length) return any(quiet);
    }
    // roll for a slip; one that found no natural move in this position is tried again over the next few moves, so the
    // bot slips as often as your opponents did overall
    // K: measured over self-play games, some slips don’t count in the review (the position was already one-sided,
    // or the engine finds a way out), so the bot tries a little more often to end up at your opponents' rates
    const K = 1.35, x = Math.random(), bl = st.blunder * K, mi = bl + st.mistake * K;
    const slip = x < bl ? 'blunder' : x < mi ? 'mistake' : x < mi + st.inacc ? 'inacc' : '';
    const want = slip || this.owe;
    if (want) {
      let u = null;
      if (want === 'inacc') { const I = L.filter(l => drop(l) >= 40 && drop(l) < 120); u = I.length ? any(I).u : null; }
      else {
        // the engine checks the moves that give material away (a loose-looking piece is sometimes defended by a tactic)
        const cand = loose(1).sort(() => Math.random() - 0.5).slice(0, 8);
        const q = cand.length ? await e.search(fen, 'go depth 8 searchmoves ' + cand.join(' '), cand.length, null, 2500) : null;
        const V = (q && q.lines || []).filter(l => l.pv && l.pv[0]).map(l => ({ u: l.pv[0], v: val(l.s) }));
        for (const l of V) this.vals.set(l.u, l.v);
        const [lo, hi] = want === 'blunder' ? [300, 1e9] : [120, 300], fit = A => A.filter(l => drop(l) >= lo && drop(l) < hi);
        const P = fit(V).length ? fit(V) : fit(L);
        u = P.length ? any(P).u : null;
      }
      if (u) { if (want === this.owe) { this.owe = null; this.oweN = 0; } return u; }
      if (!this.owe || slip) { this.owe = want; this.oweN = 0; }
      if (++this.oweN > 6) { this.owe = null; this.oweN = 0; }
    }
    // otherwise a sound move, now and then a trap of the kind the user falls for
    const ok = L.filter(l => drop(l) < 40), w = ok.map(l => { let k = Math.exp(-drop(l) / 25); if (traps) { const a = apply(fen, l.u); if (a && makesThreat(a.fa)) k *= 3; } return k; });
    let roll = Math.random() * w.reduce((t, k) => t + k, 0);
    for (let i = 0; i < ok.length; i++) { roll -= w[i]; if (roll <= 0) return ok[i].u; }
    return L[0].u;
  }
  stop() { if (this.e) { this.e.kill(); this.e = null; } }
}

// The position as text for the coach panel: "White to move" etc.
export const toMove = f => (stm(f) === 'w' ? 'White' : 'Black') + ' to move';
