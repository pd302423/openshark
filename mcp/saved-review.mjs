import { parseInput, withChess, InputError } from './game.mjs';
import { reviewGame, summary, isDone } from '../js/classify.js';
import { sc, pvMoves, term } from '../js/chessx.js';
import { note } from '../js/coach.js';

// Return scores from the mover's perspective. Mate values retain their
// engine distance and are signed by the winning side.
function score(a, sign = 1) {
  if (a == null || a === 0) return null;
  const s = sc(a[0]);
  return s.mate != null ? { kind:'mate', value:sign * s.mate } : { kind:'cp', value:sign * s.cp };
}
export function savedReview(raw, { offset = 0, limit = 12 } = {}) {
  const bad = message => { throw new InputError(message); };
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 20)
    bad('Use a nonnegative offset and a limit from 1 to 20.');
  let r;
  try { r = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { bad('Invalid review JSON.'); }
  if (!r || r.app !== 'openshark-review' || r.v !== 1) bad('Expected an OpenShark review export.');
  const g = parseInput(r.pgn, { maxPlies:512 });
  if (!Array.isArray(r.an) || r.an.length !== g.fens.length) bad('Analysis must cover every position.');
  return withChess(() => {
    for (let i = 0; i < r.an.length; i++) {
      const a = r.an[i];
      if (a === null) {
        if (!term(g.fens[i])) bad('Unexpected terminal position.');
        continue;
      }
      if (!Array.isArray(a) || ![2, 4].includes(a.length)) bad('Incomplete analysis.');
      for (let j = 0; j < a.length; j += 2) {
        const v = a[j], pv = a[j + 1];
        if (!(Number.isFinite(v) && Math.abs(v) <= 100000 || typeof v === 'string' && /^#-?\d{1,3}$/.test(v)) ||
            typeof pv !== 'string' || pv.length > 80) bad('Invalid engine score or line.');
        const tokens = pv.trim() ? pv.trim().split(/\s+/) : [];
        if (tokens.length > 10 || tokens.some(u => !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) ||
            pvMoves(g.fens[i], tokens, 10).length !== tokens.length) bad('Illegal engine line.');
      }
    }
    g.an = r.an;
    if (!isDone(g)) bad('Finish analysis before exporting.');
    reviewGame(g);
    const moves = g.moves.slice(offset, offset + limit).map((m, j) => {
      const k = offset + j, a = g.an[k], x = g.ctx[k], c = g.cls[k];
      const line = a ? pvMoves(g.fens[k], a[1], 10) : [];
      const lines = a ? [0, 2].filter(i => i < a.length).map(i => ({
        score:score([a[i]]), moves:pvMoves(g.fens[k], a[i + 1], 10).map(s => ({ san:s.san, uci:s.uci }))
      })) : [];
      const after = g.an[k + 1] === null && term(g.fens[k + 1]) === 'mate'
        ? { kind:'mate', value:0, winner:m.color } : score(g.an[k + 1], -1);
      return { ply:k + 1, color:m.color, san:m.san, uci:m.uci, fen:g.fens[k],
        before:score(a), after, grade:c, loss:g.loss[k] ?? null, lines,
        bestLine:line.map(s => ({ san:s.san, uci:s.uci })),
        coaching:c && x ? note(x, c, g.open) : null };
    });
    return { dataSource:'saved_openshark_analysis', id:typeof r.id === 'string' ? r.id.slice(0, 32) : g.id,
      engine:typeof r.engine === 'string' ? r.engine.slice(0, 80) : null,
      depth:typeof r.depth === 'string' ? r.depth.slice(0, 30) : Number.isFinite(r.depth) ? r.depth : null,
      white:g.H.White?.slice(0, 120), black:g.H.Black?.slice(0, 120), opening:g.open || null,
      scorePerspective:'Each before/after score is from the mover’s perspective. Loss is a change in estimated win probability.',
      summary:summary(g), total:g.moves.length, offset, nextOffset:offset + limit < g.moves.length ? offset + limit : null, moves };
  });
}
