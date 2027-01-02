import test from 'node:test';
import assert from 'node:assert/strict';
import chess from 'chess.js';
globalThis.Chess = chess.Chess;
const { replayMatch, legalMatchMove } = await import('../js/match-rules.js');
test('legal replay and turn validation', () => {
  assert.equal(replayMatch([]).turn, 'w');
  assert.equal(legalMatchMove([], 'e2e4'), 'e2e4');
  assert.equal(legalMatchMove([], 'e7e5'), null);
  assert.throws(() => replayMatch(['e2e4','e2e3']));
  assert.throws(() => replayMatch(['bad']));
});
test('checkmate terminates replay', () => {
  const m = ['f2f3','e7e5','g2g4','d8h4'];
  assert.equal(replayMatch(m).mate, true);
  assert.equal(legalMatchMove(m, 'e2e4'), null);
  assert.throws(() => replayMatch([...m, 'e2e4']));
});
