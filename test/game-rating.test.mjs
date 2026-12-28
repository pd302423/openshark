import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import chess from 'chess.js';
import { gameRating, reviewGame } from '../js/classify.js';
import { parseGame } from '../js/pgn.js';

globalThis.Chess = chess.Chess;

test('accuracy drives the game estimate without an inflated low-end floor', () => {
  assert.equal(gameRating(0, 0, 40), 100);
  assert.equal(gameRating(45, 40, 40), 100);
  assert.equal(gameRating(50, 40, 40), 200);
  assert.equal(gameRating(55, 40, 40), 350);
  assert.equal(gameRating(55, 100, 40), 300);
  assert.equal(gameRating(55, 150, 40), 250);
  assert.equal(gameRating(73, 40, 40), 1150);
  assert.equal(gameRating(73, 0, 40), 1150);
  assert.deepEqual([80, 85, 90, 95, 98, 100].map(a => gameRating(a, 30, 40)), [1500, 1800, 2100, 2500, 2750, 3000]);
  for (const n of [10, 20, 40, 100]) for (const loss of [0, 15, 30, 40, 100, 300, 600]) {
    const v = gameRating(73, loss, n);
    assert.ok(v >= 850 && v <= 1150, `${n} moves, ${loss} loss: ${v}`);
  }
  for (const loss of [0, 40, 60, 100, 300]) {
    const scores = Array.from({ length: 101 }, (_, a) => gameRating(a, loss, 40));
    assert.ok(scores.every((v, i) => v >= 100 && v <= 3200 && v % 50 === 0 && (!i || v >= scores[i - 1])));
  }
  assert.ok(gameRating(73, 200, 40) < gameRating(73, 100, 40));
  assert.ok(gameRating(73, 100, 40) < gameRating(73, 40, 40));
});

test('short games have less upside and missing inputs have no estimate', () => {
  assert.ok(gameRating(95, 30, 10) < gameRating(95, 30, 40));
  assert.equal(gameRating(95, 30, 40), gameRating(95, 30, 100));
  for (const args of [[null, 30, 40], [NaN, 30, 40], [73, null, 40], [73, 30, 9], [73, 30, NaN]])
    assert.equal(gameRating(...args), null);
});

test('review computes each side from its existing accuracy and evaluated moves', () => {
  const sample = JSON.parse(readFileSync(new URL('../sample/opera-game.json', import.meta.url), 'utf8'));
  const g = parseGame(sample.pgn); g.an = sample.an; reviewGame(g);
  for (const side of ['w', 'b']) {
    const n = g.cpl.filter((v, i) => v != null && g.moves[i].color === side).length;
    assert.ok(g.grate[side] != null);
    assert.equal(g.grate[side], gameRating(g.acc[side], g.acpl[side], n));
  }
});
