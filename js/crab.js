// Give the crab a coaching voice while keeping the same verified lines as the text card.
import { NM, numSan, term } from './chessx.js';
import { note } from './coach.js';
import { moveDescription } from './move-intent.js';

export const MOOD = { tricky: 'wow', brilliant: 'wow', great: 'wow', best: 'happy', excellent: 'happy', good: 'happy', book: 'happy', forced: 'happy', inaccuracy: 'hmm', mistake: 'worried', miss: 'worried', blunder: 'shock' };

export function talk(x, rating, options = {}) {
  const text = note(x, rating, options.open);
  const end = term(x.fa);
  if (end) return { mood: end === 'mate' ? 'wow' : 'hmm', text };
  if (x.uncertain) return { mood: 'hmm', text };
  const mood = MOOD[rating] || 'happy';
  const take = x.exchange?.moves[0]?.m;
  if (take?.captured && (x.exchange.recovered >= 0 || rating === 'brilliant')) {
    return { mood, text: 'Why offer the ' + NM[take.captured] + ' on ' + take.to + '? ' + text };
  }
  if (rating === 'great') return { mood, text: 'That’s a hard move to find! ' + text };
  if (rating === 'brilliant') {
    // If the opponent accepted the offer in the game, show the concrete follow-up.
    const next = options.next;
    if (next?.f === x.fa && next.m.to === x.sacSq && next.m.captured === x.sacP && !next.uncertain) {
      const reply = moveDescription(next.fa, next.a1?.[1]?.split(' ')[0]);
      if (reply) return { mood, text: 'Why give up the ' + NM[x.sacP] + ' on ' + x.sacSq +
        '? After ' + numSan(next.f, next.m.san) + ', ' + reply };
    }
    return { mood, text: 'Beautiful find! ' + text };
  }
  if (['mistake', 'blunder', 'miss', 'inaccuracy'].includes(rating) && !text.includes(numSan(x.f, x.m.san))) {
    const move = numSan(x.f, x.m.san);
    const question = rating === 'miss' ? 'What was the chance before ' + move + '?' :
      rating === 'blunder' ? 'Can you spot the danger after ' + move + '?' : 'Take another look at ' + move + '.';
    return { mood, text: question + ' ' + text };
  }
  return { mood, text };
}

// Legacy export name retained for saved settings and existing coach components.
import { coachAvatar } from './bots.js';
import { S } from './settings.js';
export const CRAB_SVG = () => coachAvatar(S.coachAvatar);
