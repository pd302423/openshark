// Coach text: why a move is good or bad, citing moves in notation with move numbers.
import { C, uo, sc, oth, see, swing, fork, VAL, NM, own, subj, obj, cap1, numSan, sanOf, term, flipF, lineText } from './chessx.js';
import { moveDescription, moveEffect, predictedReply, replyDescription } from './move-intent.js';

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

// What a move does, as a short phrase ("develops the knight", "wins the rook on d5"): used to say what
// should have been played, and why.
const threatened = f => {   // the side to move's pieces the other side could win right now
  const fl = flipF(f); if (!fl) return [];
  return C(fl).moves({ verbose: true }).filter(q => q.captured && q.captured !== 'k' && see(fl, q.to) >= (q.captured === 'p' ? 1 : 2)).map(q => q.to);
};
export function ideaOf(f, u) {
  const c = C(f), m = c && u && c.move(uo(u)); if (!m) return '';
  const fa = c.fen(), pc = NM[m.piece], side = m.color, no = +(f.split(' ')[5] || 1);
  if (c.in_checkmate()) return 'is checkmate';
  if (m.promotion) return 'promotes the pawn to a ' + NM[m.promotion];
  if (/[kq]/.test(m.flags)) return 'castles and gets the king safe';
  const fk = fork(f, u); if (fk) return 'forks ' + fk;
  if (m.captured) {
    const back = Math.max(0, see(fa, m.to)), net = VAL[m.captured] - back;
    if (net >= 2 || (net >= 1 && !back)) return (back ? 'wins the ' : 'takes the free ') + NM[m.captured] + ' on ' + m.to;
  }
  // a piece of ours was in danger: did this move save it?
  const before = threatened(f), after = new Set(C(fa).moves({ verbose: true }).filter(q => q.captured && q.captured !== 'k' && see(fa, q.to) >= (q.captured === 'p' ? 1 : 2)).map(q => q.to));
  for (const sq of before) {
    const p = C(f).get(sq); if (!p) continue;
    if (sq === m.from && !after.has(m.to)) return 'moves the ' + NM[p.type] + ' out of danger';
    if (sq !== m.from && !after.has(sq)) return (m.san.includes('+') ? 'gives check and ' : '') + 'protects the ' + NM[p.type] + ' on ' + sq;
  }
  if (m.captured) return 'takes the ' + NM[m.captured] + ' on ' + m.to;
  if (m.san.includes('+')) return 'gives check';
  const fl = flipF(fa);
  if (fl) { const t = C(fl).moves({ square: m.to, verbose: true }).filter(q => q.captured && q.captured !== 'k' && see(fl, q.to) >= 1)[0]; if (t) return 'attacks the ' + NM[t.captured] + ' on ' + t.to; }
  if ((m.piece === 'n' || m.piece === 'b') && no <= 12 && m.from[1] === (side === 'w' ? '1' : '8')) return 'develops the ' + pc;
  if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(m.to) && no <= 12) return 'takes space in the center';
  return m.piece === 'p' ? 'pushes the pawn to ' + m.to : 'improves the ' + pc;
}

export const TAGS = {
  'hung': 'Left a piece hanging', 'fork-allowed': 'Allowed a fork', 'material-allowed': 'Allowed a tactic',
  'mate-allowed': 'Allowed checkmate', 'mate-missed': 'Missed a mate', 'capture-missed': 'Missed free material',
  'fork-missed': 'Missed a fork', 'material-missed': 'Missed a tactic', 'positional': 'Positional or slow',
};

const HL = { tricky: 'is tricky', brilliant: 'is brilliant', great: 'is a great move', best: 'is best', excellent: 'is excellent', good: 'is good', book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder', forced: 'is forced' };
export const headline = (san, c) => san + ' ' + (HL[c] || '');

// Derive the explanation from the same legal continuation that was used
// to rate the exchange. Format the players' names only at display time.
export function tacticText(x, rating) {
  const ex = x.exchange;
  if (!ex) return '';
  const { moves, recovered } = ex;
  const label = step => numSan(step.f, step.san);
  const first = label(moves[0]);
  if (rating === 'brilliant' && sc(x.a1?.[0]).mate < 0) {
    const line = lineText(x.fa, moves.map(step => step.uci));
    return 'The ' + NM[x.sacP] + ' sacrifice forces mate. One line is ' + line + '.';
  }
  if (recovered < 0) return '';
  const back = moves[recovered];
  for (let i = 1; i < recovered; i += 2) {
    const step = moves[i], targets = fork(step.f, step.uci);
    if (!targets || back.m.from !== step.m.to) continue;
    const lead = lineText(x.fa, moves.slice(0, i).map(move => move.uci));
    return 'After ' + lead + ', ' + label(step) + ' forks ' + targets + '. ' +
      label(back) + ' wins the material back.';
  }
  return 'The ' + NM[x.sacP] + ' is only offered temporarily. After ' + first +
    ', ' + label(back) + ' recovers the material.';
}

// The full explanation shown in the coach card.
export function note(x, c, bookName) {
  const S = x.m.color, T = oth(S);
  const bp = x.a0 ? ln(x.a0[1]) : [], best = bp[0] || '';
  const bst = best ? numSan(x.f, sanOf(x.f, best)) : '';
  const tf = term(x.fa);
  if (tf === 'mate') return numSan(x.f, x.m.san) + ' is checkmate.';
  if (tf === 'stale') return 'Stalemate: the side to move has no legal move and isn’t in check, so the game is drawn.' + (x.Wb > 0.8 ? ' ' + cap1(subj(S)) + ' was winning. Best was ' + bst + '.' : '');
  if (x.uncertain) return 'The engine searches disagree about this move. Let’s check it at a greater depth before judging it.';
  if (c === 'tricky') return 'This creates a ' + (x.trickyKind || 'tactical threat') + '. The engine sees a narrow defence; the best move was ' + bst + '.';
  const tactic = tacticText(x, c);
  if (tactic) return tactic;
  const played = moveDescription(x.f, x.m.uci);
  const reply = replyDescription(x.fa, x.a1, x);
  const join = (...parts) => parts.filter(Boolean).join(' ');
  switch (c) {
    case 'book': return join(played, reply) || 'A standard opening move' + (x.bn || bookName ? ' in the ' + (x.bn || bookName) : '') + '.';
    case 'forced': return join(numSan(x.f, x.m.san) + ' is the only legal move.', reply);
    case 'brilliant': { const sA = x.a1 ? sc(x.a1[0]) : null; return 'A brilliant sacrifice. ' + cap1(own(S)) + ' ' + NM[x.sacP || x.m.piece] + ' can be taken, but taking it ' + (sA && sA.mate != null && sA.mate < 0 ? 'leads to mate.' : 'doesn’t pay off.'); }
    case 'great': {
      const next = predictedReply(x.f, [x.a0[2], x.a0[3]]);
      return join(played, next ? 'The next choice, ' + numSan(x.f, next.san) + ', leaves a much worse position.' : reply);
    }
    case 'best': return join(played, reply);
    case 'excellent': case 'good': {
      const s0 = sc(x.a0?.[0]), sA = x.a1 ? sc(x.a1[0]) : {};
      if (s0.mate > 0) return sA.mate < 0 ? 'This still mates, but ' + bst + ' is faster.' : 'Still winning, but ' + subj(S) + ' had mate in ' + s0.mate + ' with ' + bst + '.';
      const alt = predictedReply(x.f, x.a0);
      const altEffect = alt && alt.uci !== x.m.uci ? moveEffect(x.f, alt.uci) : '';
      return join(played, altEffect ? 'Another idea is ' + numSan(x.f, alt.san) + ', which ' + altEffect + '.' : reply);
    }
  }
  let w = why(x).text;
  if (!w && c === 'miss') w = 'This lets ' + obj(T) + ' off the hook after ' + own(T) + ' mistake.';
  const id = best ? ideaOf(x.f, best) : '';
  return join(w || played, !w ? reply : '', bst && !w.includes(bst) ? 'Best was ' + bst + (id ? ', which ' + id : '') + '.' : '');
}
