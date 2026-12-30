// Short explanations of observable changes on the board. A PV is only used
// after replaying its first move legally in the supplied position.
import { C, uo, pvMoves, flipF, sqOf, oth, NM, VAL, moveNo, numSan } from './chessx.js';

export function predictedReply(fen, analysis) {
  if (!fen || typeof analysis?.[1] !== 'string') return null;
  return pvMoves(fen, analysis[1], 1)[0] || null;
}

const cache = new Map();
const captures = c => c ? c.moves({ verbose: true }).filter(m => m.captured && m.captured !== 'k') : [];
const flipped = fen => { const f = flipF(fen); return f ? C(f) : null; };
const home = side => side === 'w' ? '1' : '8';
const center = sq => ['d4', 'e4', 'd5', 'e5'].includes(sq);
const pieceOn = (p, sq) => NM[p] + ' on ' + sq;

// Does the route from a slider to a destination pass through the vacated square?
function through(from, to, vacated) {
  const x = s => s.charCodeAt(0) - 97, y = s => +s[1];
  const dx = x(to) - x(from), dy = y(to) - y(from);
  if ((!dx && !dy) || (dx && dy && Math.abs(dx) !== Math.abs(dy))) return false;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  for (let a = x(from) + sx, b = y(from) + sy; a !== x(to) || b !== y(to); a += sx, b += sy)
    if (a === x(vacated) && b === y(vacated)) return true;
  return false;
}

// Test a possible recapture by replacing a friendly target with an enemy
// piece. Legal move generation rejects pinned defenders and exposed kings.
function supports(fen, from, to, side) {
  if (!fen) return false;
  const c = C(fen); if (!c || !c.get(to) || c.get(to).type === 'k') return false;
  c.remove(to);
  if (!c.put({ type:'n', color:oth(side) }, to)) return false;
  return c.moves({ square:from, verbose:true }).some(m => m.to === to && m.captured);
}

// Keep the target with its explanation so a reply can refer back to it.
// Legal captures exclude pinned attackers and moves that expose the king.
function describe(fen, uci) {
  const key = fen + '|' + uci;
  if (cache.has(key)) return cache.get(key);
  const before = C(fen), after = C(fen), m = after && uci && after.move(uo(uci));
  if (!before || !m) return null;
  const finish = (phrase, detail = {}) => {
    if (cache.size >= 2000) cache.clear();
    const result = { phrase, ...detail };
    cache.set(key, result); return result;
  };
  if (after.in_checkmate()) return finish('delivers checkmate');
  if (m.flags.includes('k')) return finish('castles kingside and brings the rook toward the center');
  if (m.flags.includes('q')) return finish('castles queenside and brings the rook to the d-file');
  if (m.promotion) return finish('promotes the pawn to a ' + NM[m.promotion]);
  if (after.in_check()) return finish('checks the king' + (m.captured ? ' and takes the ' + NM[m.captured] : ''));

  const side = m.color, fa = after.fen(), develop = ['n', 'b'].includes(m.piece) &&
    m.from[1] === home(side) && moveNo(fen) <= 12;
  const start = develop ? 'develops the ' + NM[m.piece] : '';
  const oppBefore = before.in_check() ? null : flipped(fen);
  const oldAttacks = captures(oppBefore), newAttacks = captures(after);
  const escaped = oldAttacks.some(q => q.to === m.from) && !newAttacks.some(q => q.to === m.to);
  if (escaped && !m.captured) return finish('moves the ' + NM[m.piece] + ' out of attack to ' + m.to);

  const saved = oldAttacks.filter(q => q.to !== m.from && !newAttacks.some(n => n.to === q.to))
    .map(q => ({ sq:q.to, p:after.get(q.to) }))
    .filter(q => q.p && q.p.color === side && q.p.type !== 'k')
    .sort((a, b) => VAL[b.p.type] - VAL[a.p.type])[0];
  const moverBoard = flipped(fa);
  const oldTargets = new Set(before.moves({ square:m.from, verbose:true }).filter(q => q.captured).map(q => q.to));
  const target = captures(moverBoard).filter(q => q.from === m.to && !oldTargets.has(q.to))
    .sort((a, b) => VAL[b.captured] - VAL[a.captured])[0];
  const attack = target ? 'attacks the ' + pieceOn(target.captured, target.to) : '';
  if (start && attack) return finish(start + ' and ' + attack, { attacks:target.to });
  if (saved) return finish((m.captured ? 'takes the ' + NM[m.captured] + ' and ' : start ? start + ' and ' : '') +
    'removes the immediate attack on the ' + pieceOn(saved.p.type, saved.sq));
  if (attack) return finish((m.captured ? 'takes the ' + NM[m.captured] + ' and ' : '') + attack, { attacks:target.to });
  if (m.captured) return finish('takes the ' + NM[m.captured] + ' on ' + m.to);

  // A stationary slider gains a legal route through the square just vacated.
  const routes = moverBoard ? moverBoard.moves({ verbose:true }).filter(q =>
    q.from !== m.to && ['b', 'r', 'q'].includes(q.piece) && !after.get(q.to) && through(q.from, q.to, m.from)) : [];
  routes.sort((a, b) => Number(b.piece === 'b') - Number(a.piece === 'b') || Number(center(b.to)) - Number(center(a.to)) ||
    Number(['4', '5'].includes(b.to[1])) - Number(['4', '5'].includes(a.to[1])));
  const route = routes[0];
  if (route) {
    const opening = 'opens a route for the ' + pieceOn(route.piece, route.from) + ' toward ' + route.to;
    if (m.piece === 'p' && center(m.to)) return finish('takes central space and ' + opening);
    if (start) return finish(start + ' and ' + opening);
    return finish(opening);
  }
  // The moved piece may now defend a friendly piece it did not defend before.
  const defended = sqOf(fa, side).map(sq => ({ sq, p:after.get(sq) }))
    .filter(o => o.sq !== m.to && o.p && o.p.type !== 'k' &&
      (VAL[o.p.type] >= 3 || newAttacks.some(q => q.to === o.sq)) &&
      supports(flipF(fa), m.to, o.sq, side) && !supports(fen, m.from, o.sq, side))
    .sort((a, b) => Number(newAttacks.some(q => q.to === b.sq)) - Number(newAttacks.some(q => q.to === a.sq)) ||
      VAL[b.p.type] - VAL[a.p.type])[0];
  if (defended) return finish((start ? start + ' and ' : '') + 'defends the ' + pieceOn(defended.p.type, defended.sq), { defends:defended.sq });
  if (start) return finish(start + (center(m.to) ? ' toward the center' : ''));
  if (m.piece === 'p' && center(m.to)) return finish('takes space in the center with the pawn');
  return finish('moves the ' + NM[m.piece] + ' from ' + m.from + ' to ' + m.to, { quiet:true });
}

export const moveEffect = (fen, uci) => describe(fen, uci)?.phrase || '';

export function moveDescription(fen, uci) {
  const step = predictedReply(fen, [null, uci]);
  const effect = step && moveEffect(fen, step.uci);
  return effect ? numSan(fen, step.san) + ' ' + effect + '.' : '';
}

export function replyDescription(fen, analysis, played = null) {
  const [step, next] = analysis?.[1] ? pvMoves(fen, analysis[1], played ? 2 : 1) : [];
  if (!step) return '';
  const side = step.m.color === 'w' ? 'White' : 'Black', move = numSan(fen, step.san);
  if (step.san.endsWith('#')) return move + ' ends the game in checkmate.';
  // Mention a concrete follow-up only when the legal PV uses the route
  // through the square that the played move just vacated.
  if (next && played.m && next.m.from !== played.m.to && ['b', 'r', 'q'].includes(next.m.piece) && through(next.m.from, next.m.to, played.m.from)) {
    const kind = next.m.piece === 'b' ? 'diagonal' : 'line';
    return 'If ' + side + ' plays ' + move + ', ' + numSan(next.f, next.san) + ' uses the opened ' + kind + '.';
  }
  if (played?.m?.flags?.includes('b') && step.m.flags.includes('b') &&
      center(step.m.to) && step.m.to[0] === played.m.to[0]) {
    return side + ' can meet it with ' + move + ', blocking the pawn’s advance.';
  }
  if (played?.m?.to === step.m.to && step.m.captured && !step.m.promotion) {
    return side + ' can ' + (played.m.captured ? 'recapture' : 'take it') + ' with ' + move + '.';
  }
  const effect = describe(fen, step.uci);
  if (effect?.defends && played?.f && describe(played.f, played.m.uci)?.attacks === effect.defends)
    return side + ' can defend it with ' + move + '.';
  if (!effect || effect.quiet) return side + ' can play ' + move + '.';
  return side + ' can reply with ' + move + ', which ' + effect.phrase + '.';
}
