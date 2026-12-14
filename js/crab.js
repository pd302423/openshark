// The coach crab: a character beside the coach card who comments on every move.
// What it says is built from the position itself: what the move does (develops, castles, wins
// material, forks, pins, pushes a passed pawn ...), its rating and the tactical reason behind it, what
// the engine preferred, and how the game stands afterwards. The wording is picked from several
// variants by the position, so different positions read differently, and the same one always the same.
import { C, uo, sc, oth, see, fork, flipF, VAL, NM, own, subj, obj, cap1, numSan, sanOf, term, getMe } from './chessx.js';
import { why, note } from './coach.js';

const FL = 'abcdefgh';
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
// pick one variant; `salt` keeps two picks for the same position independent
const pick = (arr, seed, salt = 0) => arr[(hash(seed + '|' + salt)) % arr.length];
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const be = s => getMe() ? 'are' : 'is';            // "you are" / "they are" / "White is"
const pieces = f => { let n = 0; for (const ch of f.split(' ')[0]) if ('nbrqNBRQ'.includes(ch)) n++; return n; };
const queens = f => /q/i.test(f.split(' ')[0]);

/* ---------- what a move does ---------- */
function pinOf(c, sq, side) {
  const p = c.get(sq); if (!p || !'bqr'.includes(p.type)) return null;
  const dirs = [];
  if (p.type !== 'r') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  if (p.type !== 'b') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  for (const [dx, dy] of dirs) {
    let x = FL.indexOf(sq[0]) + dx, y = +sq[1] + dy, first = null;
    while (x >= 0 && x < 8 && y >= 1 && y <= 8) {
      const s = FL[x] + y, q = c.get(s);
      if (q) {
        if (q.color === side) break;
        if (!first) first = { sq: s, t: q.type };
        // only pins that matter: a piece (not a pawn) in front of something worth more, or anything in front of the king
        else { if (q.type === 'k' || (first.t !== 'p' && VAL[q.type] > VAL[first.t])) return { sq: first.sq, t: first.t, to: q.type === 'k' ? 'king' : NM[q.type] }; break; }
      }
      x += dx; y += dy;
    }
  }
  return null;
}
function passed(c, sq, side) {
  const f = FL.indexOf(sq[0]), r = +sq[1];
  for (let x = Math.max(0, f - 1); x <= Math.min(7, f + 1); x++)
    for (let y = side === 'w' ? r + 1 : r - 1; side === 'w' ? y <= 8 : y >= 1; y += side === 'w' ? 1 : -1) {
      const q = c.get(FL[x] + y); if (q && q.type === 'p' && q.color !== side) return false;
    }
  return true;
}
const fileOpen = (c, file, side) => { let own = 0, all = 0; for (let y = 1; y <= 8; y++) { const q = c.get(file + y); if (q && q.type === 'p') { all++; if (q.color === side) own++; } } return all === 0 ? 'open' : own === 0 ? 'half-open' : ''; };

// The features of a move, most telling first: [{ k: kind, v: values for the sentence }]
export function features(x) {
  const { f, fa, m } = x, side = m.color, them = oth(side), c1 = C(fa), out = [];
  const no = +(f.split(' ')[5] || 1), mg = pieces(fa) > 6, opening = no <= 12 && pieces(fa) >= 12;
  const pc = NM[m.piece], sq = m.to, v = { san: numSan(f, m.san), pc, sq, file: sq[0] };
  if (m.promotion) out.push({ k: 'promote', v: Object.assign({ np: NM[m.promotion] }, v) });
  if (m.flags.includes('k')) out.push({ k: 'castleK', v }); else if (m.flags.includes('q')) out.push({ k: 'castleQ', v });
  if (m.captured) {
    const got = VAL[m.captured], back = Math.max(0, see(fa, sq)), cv = Object.assign({ cp: NM[m.captured] }, v);
    if (x.recap) out.push({ k: 'recapture', v: cv });
    else if (got - back >= 2) out.push({ k: back ? 'winMat' : 'winFree', v: cv });
    else if (got >= 3 && Math.abs(got - VAL[m.piece]) <= 1) out.push({ k: 'trade', v: cv });
    else out.push({ k: 'capture', v: cv });
  }
  const fk = fork(f, m.uci); if (fk) out.push({ k: 'fork', v: Object.assign({ list: fk }, v) });
  const pin = c1 && pinOf(c1, sq, side); if (pin) out.push({ k: 'pin', v: Object.assign({ tp: NM[pin.t], tsq: pin.sq, to: pin.to }, v) });
  if (m.san.includes('+')) out.push({ k: 'check', v });
  // a threat: something of theirs the moved piece can now win
  const fl = flipF(fa);
  if (fl && !fk) {
    const ts = C(fl).moves({ square: sq, verbose: true }).filter(q => q.captured && q.captured !== 'k').map(q => ({ q, g: see(fl, q.to) })).filter(o => o.g >= 1).sort((a, b) => b.g - a.g);
    if (ts.length >= 2) out.push({ k: 'double', v: Object.assign({ list: ts.slice(0, 2).map(o => 'the ' + NM[o.q.captured] + ' on ' + o.q.to).join(' and ') }, v) });
    else if (ts[0]) out.push({ k: 'threat', v: Object.assign({ tp: NM[ts[0].q.captured], tsq: ts[0].q.to }, v) });
  }
  if (m.piece === 'p') {
    if (c1 && passed(c1, sq, side) && (side === 'w' ? +sq[1] >= 5 : +sq[1] <= 4)) out.push({ k: 'passer', v });
    else if (['d4', 'e4', 'd5', 'e5'].includes(sq) && no <= 15) out.push({ k: 'center', v });
    else if (mg && 'fgh'.includes(sq[0]) && c1) { const ks = side === 'w' ? ['g1', 'h1'] : ['g8', 'h8']; if (ks.some(s => { const q = c1.get(s); return q && q.type === 'k' && q.color === side; })) out.push({ k: 'shelter', v }); }
  }
  if ((m.piece === 'n' || m.piece === 'b') && opening && m.from[1] === (side === 'w' ? '1' : '8')) out.push({ k: 'develop', v });
  if (m.piece === 'q' && no <= 6 && !m.captured) out.push({ k: 'earlyQueen', v });
  if (m.piece === 'r' && c1) {
    if (sq[1] === (side === 'w' ? '7' : '2')) out.push({ k: 'rook7', v });
    else { const o = fileOpen(c1, sq[0], side); if (o && m.from[0] !== sq[0]) out.push({ k: 'rookFile', v: Object.assign({ how: o }, v) }); }
  }
  if (m.piece === 'k' && !/[kq]/.test(m.flags)) out.push({ k: !queens(fa) || !mg ? 'kingActive' : 'kingWalk', v });
  if (!'pk'.includes(m.piece) && !m.captured && (side === 'w' ? +sq[1] < +m.from[1] : +sq[1] > +m.from[1])) out.push({ k: 'retreat', v });
  out.push({ k: m.piece === 'p' ? 'pawnQuiet' : 'quiet', v });
  return out;
}

const SAY = {
  promote: ['The pawn made it! It becomes a {np}.', '{san}: promotion, and a brand-new {np} joins the game.', 'All the way down the board. Hello, new {np}!'],
  castleK: ['Castling short tucks the king away and brings the rook into play.', '{san} gets the king safe on the kingside.', 'King safety first: {san} is a good habit.'],
  castleQ: ['Castling long puts the rook straight onto the d-file.', '{san} sends the king to the queenside and wakes up the rook.', 'Queenside castling: a sharper choice, the kings may race now.'],
  recapture: ['{san} takes back the {cp}.', 'Recapturing on {sq}, as expected.', 'The {cp} comes off and the material is level again.'],
  winMat: ['{san} wins material: the {cp} on {sq} falls.', 'That nets a {cp}. Material counts!', '{san} picks up the {cp}, and the trade comes out ahead.'],
  winFree: ['{san} grabs a {cp} for free.', 'A free {cp} on {sq}. Thank you very much!', 'Nobody was guarding the {cp} on {sq}. Snap!'],
  trade: ['{san} trades pieces on {sq}.', 'A fair swap: {pc} for {cp}.', 'Trading down with {san} simplifies things.'],
  capture: ['{san} captures on {sq}.', 'The {cp} on {sq} is taken.', 'Material changes hands on {sq}.'],
  fork: ['A fork! {san} hits {list} at once.', '{san} attacks {list} in one go. Only one can be saved.', 'Double attack: {list} are both in trouble after {san}.'],
  pin: ['{san} pins the {tp} on {tsq} to the {to}.', 'The {tp} on {tsq} is stuck now: it shields the {to}.', 'Pinned! The {tp} on {tsq} can’t move without exposing the {to}.'],
  check: ['Check! The king has to answer {san}.', '{san} gives check and keeps the initiative.', 'A check to make the king think.'],
  double: ['{san} attacks {list} at the same time.', 'Two targets at once: {list}.', '{san} eyes {list}. Both can’t be covered easily.'],
  threat: ['{san} goes after the {tp} on {tsq}.', 'Now the {tp} on {tsq} is under attack.', '{san} puts pressure on the {tp} on {tsq}.'],
  passer: ['The passed pawn on {sq} keeps marching.', '{san} pushes the passed pawn closer to promotion.', 'That pawn on {sq} has a clear road ahead. Dangerous!'],
  center: ['{san} stakes a claim in the center.', 'Pawns in the center give the pieces room to breathe.', '{san} grabs central space.'],
  shelter: ['{san} loosens the pawns in front of the king.', 'Careful: {san} opens up the king a little.', 'Pawn moves near the castled king can leave holes.'],
  develop: ['{san} develops the {pc} toward the center.', 'Another piece joins the game with {san}.', 'Getting the {pc} out early: good opening play.'],
  earlyQueen: ['The queen comes out early. It can become a target.', '{san} brings the queen out before the minor pieces.', 'An early queen sortie. Watch out for gains of time against it.'],
  rook7: ['A rook on the seventh rank! That’s where rooks love to be.', '{san} lands the rook on the seventh, eyeing the pawns.', 'Rook to the seventh: maximum pressure.'],
  rookFile: ['{san} puts the rook on the {how} {file}-file.', 'Rooks belong on {how} files, and {san} finds one.', 'The rook takes the {how} {file}-file.'],
  kingActive: ['In the endgame the king is a fighter: {san} brings it forward.', '{san} activates the king. Endgame technique!', 'The king joins the action with {san}.'],
  kingWalk: ['{san} moves the king with queens on the board. Brave!', 'A king walk in the middlegame is risky business.', '{san} steps the king, but it’s still a dangerous place out there.'],
  retreat: ['{san} pulls the {pc} back to regroup.', 'A step back with the {pc}. Sometimes that’s right.', '{san} retreats the {pc} to a safer square.'],
  quiet: ['{san} quietly improves the {pc}.', 'A calm move: {san}.', '{san} repositions the {pc}.'],
  pawnQuiet: ['{san} gains a little space.', 'A pawn move: {san}.', '{san} adjusts the pawn structure.'],
};
const REACT = {
  brilliant: ['Whoa, a brilliant sacrifice!', 'Shell-shocking! That’s brilliant!', 'My claws are clapping! Brilliant!'],
  great: ['Great find!', 'That’s the only good move, and it was found!', 'Excellent eye: a great move.'],
  best: ['Spot on.', 'That’s the one I’d play.', 'Exactly right.', 'Best move!'],
  excellent: ['Very nice.', 'Solid choice.', 'Good stuff.'],
  good: ['Fine move.', 'Reasonable.', 'That works.'],
  book: ['Straight from the opening book.', 'Theory!', 'A known opening move.'],
  inaccuracy: ['Hmm, not quite.', 'A little loose.', 'Not the most precise.'],
  mistake: ['Oof, that one hurts.', 'Careful there!', 'That’s a mistake.'],
  miss: ['So close!', 'A chance slipped away.', 'That was a missed opportunity.'],
  blunder: ['Oh no!', 'Yikes!', 'My shell just cracked. A blunder!'],
  forced: ['No choice there.', 'The only legal move.', 'Forced, so nothing to think about.'],
};
const BEST = ['Better was {bst}.', '{bst} was the move here.', 'I’d have played {bst}.', 'Look at {bst} instead.'];

// How things stand after the move, from the mover's side; and a turnaround if there was one.
function standing(x, seed) {
  const s = x.m.color, Wa = x.Wa, Wb = x.Wb, sA = x.a1 ? sc(x.a1[0]) : null, who = cap1(subj(s));
  if (sA && sA.mate != null && sA.mate < 0) return pick(['And there’s a forced mate on the board now.', 'Mate is coming!'], seed, 7);
  if (Wb != null && Wb >= 0.8 && Wa < 0.6) return pick(['That throws away a winning position.', 'And the big advantage is gone.'], seed, 7);
  if (Wb != null && Wb >= 0.45 && Wa < 0.2) return pick(['The game turns around here.', 'Now ' + subj(s) + ' ' + be(s) + ' losing.'], seed, 7);
  if (Wa >= 0.9) return pick([who + ' ' + be(s) + ' winning now.', who + ' ' + be(s) + ' clearly on top.'], seed, 7);
  if (Wa >= 0.7) return pick([who + ' ' + be(s) + ' better here.', 'A nice edge for ' + obj(s) + '.'], seed, 7);
  if (Wa >= 0.4) return pick(['The position is about level.', 'Still a balanced game.'], seed, 7);
  if (Wa >= 0.15) return pick(['Things are getting difficult for ' + obj(s) + '.', obj(s) === 'you' ? 'You’re worse here, but it’s not over.' : who + ' ' + be(s) + ' worse here.'], seed, 7);
  return pick(['It’s looking grim for ' + obj(s) + '.', who + ' ' + be(s) + ' in serious trouble.'], seed, 7);
}

export const MOOD = { brilliant: 'wow', great: 'wow', best: 'happy', excellent: 'happy', good: 'happy', book: 'happy', forced: 'happy', inaccuracy: 'hmm', mistake: 'worried', miss: 'worried', blunder: 'shock' };

// The crab's words for a rated move. x = the move's context from classify, c = its rating.
export function talk(x, c, o = {}) {
  const seed = x.fa + '|' + c, s = x.m.color, F = features(x), main = F[0], san = numSan(x.f, x.m.san);
  const bp = x.a0 && x.a0[1] ? x.a0[1].split(' ')[0] : '', bst = bp ? numSan(x.f, sanOf(x.f, bp)) : '';
  const line = k => fill(pick(SAY[k.k], seed, k.k), k.v);
  const tf = term(x.fa);
  if (tf === 'mate') return { mood: getMe() && s !== getMe() ? 'worried' : 'wow', text: pick(['Checkmate! ' + san + ' ends the game.', san + ' is checkmate. What a finish!', 'And that’s mate. Game over!'], seed) };
  if (tf === 'stale') return { mood: x.Wb > 0.8 ? 'shock' : 'hmm', text: 'Stalemate! The king has no safe move and isn’t in check, so it’s a draw.' + (x.Wb > 0.8 ? ' ' + cap1(subj(s)) + ' ' + (getMe() ? 'were' : 'was') + ' winning. ' + fill(pick(BEST, seed, 3), { bst }) : '') };
  if (tf === 'draw') return { mood: 'hmm', text: pick(['And it’s a draw.', 'The game ends in a draw here.'], seed) };
  const out = [pick(REACT[c] || REACT.good, seed, 1)];
  if (c === 'brilliant') {
    const sA = x.a1 ? sc(x.a1[0]) : null;
    out.push(cap1(own(s)) + ' ' + NM[x.sacP || x.m.piece] + ' can be taken, but ' + (sA && sA.mate != null && sA.mate < 0 ? 'taking it leads to mate.' : 'taking it doesn’t pay off.'));
    out.push(standing(x, seed));
  } else if (c === 'great') {
    out.push(line(main));
    out.push(pick(['Every other move ' + (x.Wb >= 0.6 ? 'gives away most of the advantage.' : 'makes things much worse.'), 'Nothing else holds up nearly as well.'], seed, 2));
  } else if (c === 'book') {
    const n = x.bn || o.open;
    out.push(n ? pick(['This is the {n}.', 'We’re in the {n}.', 'Known territory: the {n}.'], seed, 2).replace('{n}', n) : line(main));
    if (n && F[0].k !== 'quiet' && F[0].k !== 'pawnQuiet') out.push(line(main));
  } else if (c === 'forced') {
    out.push(['promote', 'castleK', 'castleQ', 'recapture'].includes(F[0].k) ? line(main) : standing(x, seed));
  } else if (c === 'best' || c === 'excellent' || c === 'good') {
    out.push(line(main));
    const second = F.find((f, i) => i > 0 && !['quiet', 'pawnQuiet', 'retreat', 'capture'].includes(f.k));
    if (second && hash(seed) % 2) out.push(line(second));
    else if (hash(seed) % 3 === 0 || x.Wa >= 0.85 || x.Wa <= 0.2) out.push(standing(x, seed));
    if (x.a0 && sc(x.a0[0]).mate > 0) out.push(note(x, c));
    else if (c === 'good' && bst && bp !== x.m.uci) out.push(pick(['{bst} was a bit stronger.', 'Slightly better was {bst}.'], seed, 4).replace('{bst}', bst));
  } else {
    // inaccuracy, mistake, miss, blunder: the reason first, then what was better
    const w = why(x);
    if (w.text) out.push(w.text);
    else if (c === 'miss') out.push('This lets ' + obj(oth(s)) + ' off the hook after ' + own(oth(s)) + ' mistake.');
    else out.push(fill(pick(['{san} doesn’t do enough here.', '{san} lets the advantage slip.', '{san} is too slow.'], seed, 5), { san }));
    if (bst && !(w.text || '').includes(bst)) out.push(fill(pick(BEST, seed, 3), { bst }));
    const st = standing(x, seed); if (c === 'blunder' || c === 'mistake' || /turns|gone|throws/.test(st)) out.push(st);
  }
  return { mood: c === 'forced' && x.Wa < 0.15 ? 'worried' : MOOD[c] || 'happy', text: out.join(' ') };
}

/* ---------- the crab ---------- */
// An original crab drawn for this app. Moods (CSS classes): happy, wow, hmm, worried, shock, think.
export const CRAB_SVG = '<svg viewBox="0 0 120 100" class="crab-svg" aria-hidden="true">' +
  '<g class="legs" stroke="#a4512f" stroke-width="4" stroke-linecap="round" fill="none">' +
  '<path d="M34 70 Q20 74 16 86"/><path d="M38 76 Q28 84 26 94"/><path d="M86 70 Q100 74 104 86"/><path d="M82 76 Q92 84 94 94"/></g>' +
  '<g class="arm l"><path d="M32 60 Q18 56 16 42" stroke="#a4512f" stroke-width="5" fill="none" stroke-linecap="round"/>' +
  '<g class="claw"><path class="jaw lo" d="M16 44 Q4 40 6 28 Q14 34 20 36 Z" fill="#d97757" stroke="#a4512f" stroke-width="2" stroke-linejoin="round"/>' +
  '<path class="jaw up" d="M16 40 Q6 30 14 20 Q22 28 22 36 Z" fill="#d97757" stroke="#a4512f" stroke-width="2" stroke-linejoin="round"/></g></g>' +
  '<g class="arm r"><path d="M88 60 Q102 56 104 42" stroke="#a4512f" stroke-width="5" fill="none" stroke-linecap="round"/>' +
  '<g class="claw"><path class="jaw lo" d="M104 44 Q116 40 114 28 Q106 34 100 36 Z" fill="#d97757" stroke="#a4512f" stroke-width="2" stroke-linejoin="round"/>' +
  '<path class="jaw up" d="M104 40 Q114 30 106 20 Q98 28 98 36 Z" fill="#d97757" stroke="#a4512f" stroke-width="2" stroke-linejoin="round"/></g></g>' +
  '<path d="M50 50 L46 30 M70 50 L74 30" stroke="#a4512f" stroke-width="4" stroke-linecap="round"/>' +
  '<ellipse cx="60" cy="66" rx="34" ry="21" fill="#d97757" stroke="#a4512f" stroke-width="2.5"/>' +
  '<ellipse cx="60" cy="72" rx="22" ry="10" fill="#eba083" opacity=".55"/>' +
  '<g class="eyes"><circle cx="46" cy="26" r="9" fill="#fff" stroke="#a4512f" stroke-width="2"/><circle cx="74" cy="26" r="9" fill="#fff" stroke="#a4512f" stroke-width="2"/>' +
  '<g class="pu"><circle cx="47" cy="27" r="4.2" fill="#2a2320"/><circle cx="75" cy="27" r="4.2" fill="#2a2320"/><circle cx="48.5" cy="25.3" r="1.3" fill="#fff"/><circle cx="76.5" cy="25.3" r="1.3" fill="#fff"/></g>' +
  '<path class="lid" d="M37 22 Q46 14 55 22 M65 22 Q74 14 83 22" stroke="#a4512f" stroke-width="3" fill="none" stroke-linecap="round"/></g>' +
  '<g class="cheek" fill="#ff9a8a" opacity=".7"><ellipse cx="42" cy="66" rx="5" ry="3"/><ellipse cx="78" cy="66" rx="5" ry="3"/></g>' +
  '<g class="mouth" stroke="#5a1e12" stroke-width="2.6" fill="none" stroke-linecap="round">' +
  '<path class="m smile" d="M51 63 Q60 71 69 63"/>' +
  '<path class="m grin" d="M49 61 Q60 76 71 61 Z" fill="#5a1e12"/>' +
  '<path class="m flat" d="M52 66 Q60 64 68 66"/>' +
  '<path class="m frown" d="M52 69 Q60 62 68 69"/>' +
  '<ellipse class="m oh" cx="60" cy="66" rx="5" ry="6.5" fill="#5a1e12"/></g>' +
  '<g class="sweat"><path d="M86 30 Q90 38 86 41 Q82 38 86 30 Z" fill="#8fd0ff"/></g>' +
  '<g class="spark" fill="#ffd34d"><path d="M14 10 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z"/><path d="M104 6 l1.5 4 4 1.5 -4 1.5 -1.5 4 -1.5 -4 -4 -1.5 4 -1.5z"/></g>' +
  '</svg>';
