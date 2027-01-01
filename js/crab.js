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
    return { mood, text: 'Two claws up! ' + text };
  }
  if (['mistake', 'blunder', 'miss', 'inaccuracy'].includes(rating) && !text.includes(numSan(x.f, x.m.san))) {
    const move = numSan(x.f, x.m.san);
    const question = rating === 'miss' ? 'What was the chance before ' + move + '?' :
      rating === 'blunder' ? 'Can you spot the danger after ' + move + '?' : 'Take another look at ' + move + '.';
    return { mood, text: question + ' ' + text };
  }
  return { mood, text };
}

/* ---------- the crab ---------- */
// The pixel crab. Drawn on a grid in SVG units; moods are CSS classes on its box:
// happy, wow, hmm, think, worried, shock. Each mood swaps the eyes and adds an effect.
const R = (x, y, w, h, c) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + (c ? ' class="' + c + '"' : '') + '/>';
export const CRAB_SVG = '<svg viewBox="-2 -3.6 20 14.4" class="crab-svg" shape-rendering="crispEdges" aria-hidden="true">' +
  '<g class="fx think-dots">' + R(12, -1.2, .6, .6) + R(13.3, -2, .7, .7) + R(14.8, -2.9, .8, .8) + '</g>' +
  '<g class="fx bang">' + R(7.7, -3.4, .7, 1.7) + R(7.7, -1.3, .7, .7) + '</g>' +
  '<g class="fx spark">' + R(-1.4, -1.6, .5, 1.5) + R(-1.9, -1.1, 1.5, .5) + R(16.6, -2.6, .5, 1.5) + R(16.1, -2.1, 1.5, .5) + '</g>' +
  '<g class="fx sweat">' + R(15.5, -.9, .5, .5) + R(15.3, -.4, .9, .9) + '</g>' +
  '<g class="cr">' +
  '<g class="legs">' + R(4, 7.2, 1, 2.8, 'lg a') + R(6, 7.2, 1, 2.8, 'lg b') + R(9, 7.2, 1, 2.8, 'lg a') + R(11, 7.2, 1, 2.8, 'lg b') + '</g>' +
  R(0, 2.8, 2.2, 2, 'arm l') + R(13.8, 2.8, 2.2, 2, 'arm r') +
  R(2, 0, 12, 7.4, 'bd') +
  '<g class="eyes" transform="translate(0 .5)">' +
  '<g class="e e-norm">' + R(4.6, 1, 1, 1) + R(10.4, 1, 1, 1) + '</g>' +
  '<g class="e e-flat">' + R(4.4, 1.4, 1.4, .5) + R(10.2, 1.4, 1.4, .5) + '</g>' +
  '<g class="e e-big">' + R(4.3, .7, 1.6, 1.6) + R(10.1, .7, 1.6, 1.6) + R(4.5, .9, .5, .5, 'gl') + R(10.3, .9, .5, .5, 'gl') + '</g>' +
  '<g class="e e-happy">' + R(4.4, 1.5, .5, .5) + R(4.85, 1.05, .5, .5) + R(5.3, 1.5, .5, .5) + R(10.2, 1.5, .5, .5) + R(10.65, 1.05, .5, .5) + R(11.1, 1.5, .5, .5) + '</g>' +
  '</g></g></svg>';
