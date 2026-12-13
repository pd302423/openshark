// Coach text: why a move is good or bad, citing moves in notation with move numbers.
import { C, uo, sc, oth, see, swing, fork, VAL, NM, own, subj, obj, cap1, numSan, sanOf, term } from './chessx.js';

const ln = s => s ? s.split(' ') : [];

// The tactical reason behind a bad move. code is stored for stats.
export function why(x) {
  const S = x.m.color, T = oth(S);
  const s0 = x.a0 ? sc(x.a0[0]) : null, sA = x.a1 ? sc(x.a1[0]) : null;
  const rp = x.a1 ? ln(x.a1[1]) : [], bp = x.a0 ? ln(x.a0[1]) : [];
  const ref = rp.length ? numSan(x.fa, sanOf(x.fa, rp[0])) : '';
  const bst = bp.length ? numSan(x.f, sanOf(x.f, bp[0])) : '';
  if (sA && sA.mate != null && sA.mate > 0)
    return { code: 'mate-allowed', text: sA.mate === 1 ? 'This allows checkmate: ' + ref + '.' : 'This gives ' + obj(T) + ' a forced mate in ' + sA.mate + ', starting with ' + ref + '.' };
  if (s0 && s0.mate > 0 && !(sA && sA.mate != null && sA.mate < 0))
    return { code: 'mate-missed', text: cap1(subj(S)) + ' had a forced mate in ' + s0.mate + ' with ' + bst + '.' };
  if (rp.length) {
    const c = C(x.fa), r = c && c.move(uo(rp[0]));
    if (r && r.captured) {
      const g = see(x.fa, r.to) - (r.to === x.m.to && x.m.captured ? VAL[x.m.captured] : 0);
      if (g >= 2 || (g >= 1 && r.captured === 'p')) {
        const free = !c.moves({ verbose: true }).some(q => q.to === r.to && q.flags.indexOf('c') >= 0);
        return { code: 'hung', text: 'This leaves ' + own(S) + ' ' + NM[r.captured] + ' on ' + r.to + (free ? ' undefended' : ' short of defenders') + ': ' + ref + ' wins it.' };
      }
    }
    if (swing(x.fa, rp, S) <= -2) {
      const k = fork(x.fa, rp[0]);
      return k ? { code: 'fork-allowed', text: 'This allows a fork: ' + ref + ' attacks ' + k + '.' }
        : { code: 'material-allowed', text: 'This loses material after ' + ref + '.' };
    }
  }
  if (bp.length) {
    const c = C(x.f), b = c && c.move(uo(bp[0]));
    if (b && b.captured) {
      const g = see(c.fen(), b.to), net = VAL[b.captured] - Math.max(0, g);
      if (net >= 2) {
        const free = !c.moves({ verbose: true }).some(q => q.to === b.to && q.flags.indexOf('c') >= 0);
        return { code: 'capture-missed', text: cap1(subj(S)) + ' could have won ' + own(T) + ' ' + NM[b.captured] + ' on ' + b.to + (free ? ' for free' : '') + ' with ' + bst + '.' };
      }
    }
    if (swing(x.f, bp, S) >= 2) {
      const k = fork(x.f, bp[0]);
      return k ? { code: 'fork-missed', text: cap1(subj(S)) + ' missed a fork: ' + bst + ' attacks ' + k + '.' }
        : { code: 'material-missed', text: cap1(subj(S)) + ' missed ' + bst + ', which wins material.' };
    }
  }
  return { code: 'positional', text: '' };
}

export const TAGS = {
  'hung': 'Left a piece hanging', 'fork-allowed': 'Allowed a fork', 'material-allowed': 'Allowed a tactic',
  'mate-allowed': 'Allowed checkmate', 'mate-missed': 'Missed a mate', 'capture-missed': 'Missed free material',
  'fork-missed': 'Missed a fork', 'material-missed': 'Missed a tactic', 'positional': 'Positional or slow',
};

const HL = { brilliant: 'is brilliant', great: 'is a great move', best: 'is best', excellent: 'is excellent', good: 'is good', book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder', forced: 'is forced' };
export const headline = (san, c) => san + ' ' + (HL[c] || '');

// The full explanation shown in the coach card.
export function note(x, c, bookName) {
  const S = x.m.color, T = oth(S);
  const bp = x.a0 ? ln(x.a0[1]) : [], best = bp[0] || '';
  const bst = best ? numSan(x.f, sanOf(x.f, best)) : '';
  const tf = term(x.fa);
  if (tf === 'mate') return numSan(x.f, x.m.san) + ' is checkmate.';
  if (tf === 'stale') return 'Stalemate: the side to move has no legal move and isn’t in check, so the game is drawn.' + (x.Wb > 0.8 ? ' ' + cap1(subj(S)) + ' was winning. Best was ' + bst + '.' : '');
  switch (c) {
    case 'book': { const n = x.bn || bookName; return 'A standard opening move' + (n ? ' in the ' + n : '') + '.'; }
    case 'forced': return 'The only legal move.';
    case 'brilliant': { const sA = x.a1 ? sc(x.a1[0]) : null; return 'A brilliant sacrifice. ' + cap1(own(S)) + ' ' + NM[x.sacP || x.m.piece] + ' can be taken, but taking it ' + (sA && sA.mate != null && sA.mate < 0 ? 'leads to mate.' : 'doesn’t pay off.'); }
    case 'great': return 'The only good move here. Every other move ' + (x.Wb >= 0.6 ? 'gives away most of the advantage.' : 'makes things much worse.');
    case 'best': return best && x.m.uci !== best ? 'Just as good as the engine’s first choice, ' + bst + '.' : 'The engine’s top choice.';
    case 'excellent': case 'good': {
      const s0 = sc(x.a0[0]), sA = x.a1 ? sc(x.a1[0]) : {};
      if (s0.mate > 0) return sA.mate < 0 ? 'This still mates, but ' + bst + ' is faster.' : 'Still winning, but ' + subj(S) + ' had mate in ' + s0.mate + ' with ' + bst + '.';
      return c === 'excellent' ? 'Nearly as good as the best move, ' + bst + '.' : 'A decent move, but ' + bst + ' was stronger.';
    }
  }
  let w = why(x).text;
  if (!w && c === 'miss') w = 'This lets ' + obj(T) + ' off the hook after ' + own(T) + ' mistake.';
  return (w ? w + ' ' : '') + (bst && !w.includes(bst) ? 'Best was ' + bst + '.' : '');
}
