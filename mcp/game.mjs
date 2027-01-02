import chess from 'chess.js';
import { parseGame, splitGames } from '../js/pgn.js';
import { C, numSan, mat } from '../js/chessx.js';
import { openingOf } from '../js/book.js';

// The browser helpers resolve Chess globally. Keep that compatibility binding
// scoped to synchronous calls so embedding applications retain their globals.
export function withChess(fn) {
  const had = Object.hasOwn(globalThis, 'Chess'), previous = globalThis.Chess;
  globalThis.Chess = chess.Chess;
  try { return fn(); } finally { if (had) globalThis.Chess = previous; else delete globalThis.Chess; }
}
export const MAX_PLIES = 160;
export class InputError extends Error {}
// Reject moves after a result marker, including legal moves that a permissive
// PGN reader might otherwise append to the game.
function hasTrailingMoves(pgn) {
  const tokens = /\[\s*\w+\s*"(?:[^"\\]|\\.)*"\s*\]|\{[^}]*\}?|;[^\n]*|[()]|\*|[^\s{}();*\[]+/g;
  let depth = 0, ended = false;
  for (const [word] of pgn.matchAll(tokens)) {
    if (word === '(') { depth++; continue; }
    if (word === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth || word.startsWith('{') || word.startsWith(';')) continue;
    if (ended && !/^\$\d+$/.test(word)) return true;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) ended = true;
  }
  return false;
}
export function parseInput(pgn, { maxPlies = MAX_PLIES } = {}) {
  if (typeof pgn !== 'string' || !pgn.trim() || pgn.length > 32768) throw new InputError('Provide one PGN of at most 32,768 characters.');
  if (splitGames(pgn).length !== 1) throw new InputError('Provide exactly one game.');
  if (hasTrailingMoves(pgn)) throw new InputError('Remove moves after the game result.');
  let game;
  try { game = withChess(() => parseGame(pgn)); } catch { throw new InputError('The PGN could not be read. Check the starting position, variant and moves.'); }
  if (game.moves.length > maxPlies) throw new InputError(`Games are limited to ${maxPlies} plies.`);
  return game;
}
export const publicMessage = e => e instanceof InputError ? e.message : 'The analysis could not be completed. Try again.';
export const shortName = s => typeof s === 'string' && s ? s.slice(0, 120) : null;

export function inspectGame({ pgn, ply } = {}) {
  return withChess(() => inspectPosition({ pgn, ply }));
}
function inspectPosition({ pgn, ply }) {
  const g = parseInput(pgn);
  if (ply !== undefined && (!Number.isInteger(ply) || ply < 0 || ply > g.moves.length)) throw new InputError('Ply must be between 0 and the number of moves.');
  const moves = g.moves.map((m, k) => ({ ply:k + 1, san:m.san, uci:m.uci, color:m.color }));
  const turningPoints = g.moves.flatMap((m, k) => {
    const kind = m.san.includes('#') ? 'checkmate' : m.captured ? 'capture' : m.san.includes('+') ? 'check' : m.promotion ? 'promotion' : null;
    return kind ? [{ ply:k + 1, move:numSan(g.fens[k], m.san), kind, materialChange:mat(g.fens[k + 1], m.color) - mat(g.fens[k], m.color) }] : [];
  }).slice(0, 40);
  const out = { white:shortName(g.H.White), black:shortName(g.H.Black), result:g.H.Result || '*', opening:openingOf(g)?.name || null, moves, turningPoints };
  if (ply !== undefined) {
    const fen = g.fens[ply], c = C(fen);
    out.position = { ply, fen, sideToMove:c.turn(), legalMoves:c.moves({ verbose:true }).map(m => ({ san:m.san, uci:m.from + m.to + (m.promotion || '') })) };
  }
  return out;
}
