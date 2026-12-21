// The crab shares the coach's board based explanation, with a short reaction.
import { term } from './chessx.js';
import { note } from './coach.js';

const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const REACT = {
  brilliant: ['Whoa, a brilliant sacrifice!', 'Brilliant! I’m doing a little dance!'],
  great: ['Great find!', 'Excellent eye: a great move.'],
  best: ['Spot on.', 'That’s the one I’d play.', 'Exactly right.'],
  excellent: ['Very nice.', 'Good stuff.'], good: ['Reasonable.', 'That works.'],
  book: ['Known territory.', 'Straight from the opening book.'],
  inaccuracy: ['Hmm, not quite.', 'A little loose.'], mistake: ['Oof, that one hurts.', 'Careful there!'],
  miss: ['So close!', 'That was a missed opportunity.'], blunder: ['Oh no!', 'That changes things.'],
  forced: ['The only legal move.'],
};
export const MOOD = { brilliant: 'wow', great: 'wow', best: 'happy', excellent: 'happy', good: 'happy', book: 'happy', forced: 'happy', inaccuracy: 'hmm', mistake: 'worried', miss: 'worried', blunder: 'shock' };

export function talk(x, rating, options = {}) {
  const text = note(x, rating, options.open);
  const end = term(x.fa);
  if (end) return { mood: end === 'mate' ? 'wow' : 'hmm', text };
  const choices = REACT[rating] || REACT.good;
  const reaction = choices[hash(x.fa + '|' + rating) % choices.length];
  return { mood: MOOD[rating] || 'happy', text: reaction + ' ' + text };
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
