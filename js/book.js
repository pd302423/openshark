// The generated index is shipped with the app. Rebuilding it needs chess.js,
// but looking up an opening never needs an engine or a network connection.
import { positions } from './book-data.js';
import { positionKey } from './chessx.js';

const byPosition = new Map(positions.map(([key, ply, eco, name]) => [key, { ply, eco, name }]));
const limit = positions.reduce((n, row) => Math.max(n, row[1]), 0);

export function openingAt(fen, ply) {
  if (!fen || ply > limit) return null;
  const hit = byPosition.get(positionKey(fen));
  // Repeating a position later in a game must not earn another book badge.
  return hit && hit.ply === ply ? hit : null;
}

// Look through gaps in the move order. A later position can transpose back
// into theory even when one of the earlier positions was unrecognised.
export function openingOf(g) {
  const book = [];
  let last = null;
  if (!g.H.FEN) {
    for (let i = 1; i < g.fens.length && i <= limit; i++) {
      const hit = openingAt(g.fens[i], i);
      if (hit) { book[i - 1] = hit.name; last = hit; }
    }
  }
  return { book, name: last?.name || '', eco: last?.eco || '' };
}
