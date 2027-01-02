// Casual matches are replayed locally from the initial position before any move is displayed or sent.
// This validates chess legality on this device. The server enforces participant and turn transitions.
import { C, uo } from './chessx.js';

export function replayMatch(moves = []) {
  if (!Array.isArray(moves) || moves.length > 1200) throw new Error('Invalid match move list.');
  const c = C(), history = [];
  for (const u of moves) {
    if (typeof u !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u) || c.game_over())
      throw new Error('Invalid match history.');
    const m = c.move(uo(u));
    if (!m) throw new Error('Invalid match history.');
    history.push(m.san);
  }
  return { fen:c.fen(), turn:c.turn(), over:c.game_over(), mate:c.in_checkmate(),
    draw:c.in_draw(), history };
}

export function legalMatchMove(moves, uci) {
  const c = C();
  const state = replayMatch(moves);
  if (state.over || typeof uci !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  c.load(state.fen);
  const m = c.move(uo(uci));
  return m ? m.from + m.to + (m.promotion || '') : null;
}

