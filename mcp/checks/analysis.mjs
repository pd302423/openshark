import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectGame, parseInput, InputError, publicMessage } from '../game.mjs';
import { reviewGame } from '../analysis.mjs';

test('inspect returns legal positions and concrete turning points', () => {
  const previous = globalThis.Chess;
  const r = inspectGame({ pgn:'1.f3 e5 2.g4 Qh4# 0-1', ply:3 });
  assert.equal(globalThis.Chess, previous);
  assert.equal(r.result, '0-1');
  assert.equal(r.position.sideToMove, 'b');
  assert.ok(r.position.legalMoves.some(m => m.san === 'Qh4#'));
  assert.equal(r.turningPoints.at(-1).kind, 'checkmate');
  assert.throws(() => inspectGame({ pgn:'1.e4', ply:2 }), InputError);
});

test('rejects invalid, multiple and oversized games safely', () => {
  for (const pgn of ['', '1.e5', '1.e4 e5 1-0 2.Nf3', '1.e4 e5 2.Qz9', '1.e4 1-0\n\n1.d4 0-1', 'x'.repeat(32769), 'Nf3 Nf6 Ng1 Ng8 '.repeat(41)])
    assert.throws(() => parseInput(pgn), InputError);
  assert.equal(publicMessage(new Error('/private/path')), 'The analysis could not be completed. Try again.');
});

test('local Stockfish produces real legal lines and OpenShark grades', async () => {
  const first = reviewGame({ pgn:'1.f3 e5 2.g4 Qh4# 0-1' });
  await assert.rejects(reviewGame({ pgn:'1.e4 e5' }), InputError);
  const r = await first;
  assert.equal(r.moves.length, 4);
  assert.equal(r.moves[3].move, '2... Qh4#');
  assert.ok(r.moves.every(m => m.classification && m.bestMove && m.bestLine.length));
  assert.ok(r.moves.every(m => m.depth > 0 && m.depth <= 12));
  assert.ok(Number.isFinite(r.summary.acc.w));
  assert.deepEqual(r.summary.gameEstimate, { w:null, b:null });
});

test('recognizes the central fork trick as book with the bundled opening index', async () => {
  const r = await reviewGame({ pgn:'1.e4 e5 2.Nc3 Bc5 3.Nf3 Nc6 4.Nxe5 Nxe5 5.d4 Bd6 6.dxe5 Bxe5 *' });
  assert.equal(r.moves[6].classification, 'book');
  assert.equal(r.moves[7].classification, 'book');
  assert.match(r.opening, /Central Fork Trick/);
});
