import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import chess from 'chess.js';
import { parseGame } from '../js/pgn.js';
import { reviewGame } from '../js/classify.js';
import { note } from '../js/coach.js';
import { talk } from '../js/crab.js';
import { predictedReply, moveEffect, moveDescription, replyDescription } from '../js/move-intent.js';

globalThis.Chess = chess.Chess;
const examples = JSON.parse(readFileSync(new URL('./fixtures/stockfish.json', import.meta.url)));
const review = sample => {
  const g = parseGame(sample.pgn);
  g.an = sample.an;
  reviewGame(g);
  return g;
};

test('reply is the first legal move in this position, or absent', () => {
  const g = parseGame('1.e4 e5 2.Nf3 Nc6');
  assert.equal(predictedReply(g.fens[3], [0, 'b8c6 g1f3']).san, 'Nc6');
  assert.equal(predictedReply(g.fens[3], [0, 'a1a8']), null);
  assert.equal(predictedReply(g.fens[3], null), null);
  assert.equal(predictedReply(g.fens[3], [0, '']), null);
});

test('opening moves explain concrete space, attack and defense', () => {
  const g = parseGame('1.e4 e5 2.Nf3 Nc6 3.Bc4');
  assert.match(moveDescription(g.fens[0], 'e2e4'), /takes central space.*bishop on f1/);
  assert.match(moveDescription(g.fens[2], 'g1f3'), /develops the knight and attacks the pawn on e5/);
  assert.match(moveDescription(g.fens[3], 'b8c6'), /develops the knight and defends the pawn on e5/);
  assert.match(replyDescription(g.fens[3], [0, 'b8c6 d2d4'], { m:g.moves[2] }), /2\.\.\. Nc6.*defends the pawn on e5/);
});

test('quiet moves explain protection and a legal continuation using an opened line', () => {
  const evergreen = review(examples[1]);
  assert.match(note(evergreen.ctx[8], evergreen.cls[8]), /removes the immediate attack on the pawn on d2/);
  const g = parseGame('1.e4 e5 2.Bc4');
  assert.match(replyDescription(g.fens[1], [0, 'e7e5 f1c4'], { m:g.moves[0] }), /2\. Bc4 uses the opened diagonal/);
  assert.doesNotMatch(replyDescription(g.fens[1], [0, 'e7e5 a1a8'], { m:g.moves[0] }), /opened diagonal/);
});

test('a pinned piece is not described as attacking a target it cannot capture', () => {
  const fen = '4r1k1/8/8/8/8/7q/4R3/4K3 w - - 0 1';
  const effect = moveEffect(fen, 'e2e3');
  assert.ok(effect);
  assert.doesNotMatch(effect, /attacks the queen on h3/);
});

test('crab preserves tactical explanations and mistake alternatives', () => {
  const fork = review(examples[0]);
  assert.match(talk(fork.ctx[6], fork.cls[6]).text, /d4 forks Black’s bishop on c5 and knight on e5.*dxe5 wins the material back/);
  const opera = review(JSON.parse(readFileSync(new URL('../sample/opera-game.json', import.meta.url))));
  assert.match(talk(opera.ctx[30], opera.cls[30]).text, /queen sacrifice forces mate.*Nxb8 17\. Rd8#/);
  const evergreen = review(examples[1]);
  assert.match(talk(evergreen.ctx[32], evergreen.cls[32]).text, /knight on f6.*gxf6.*Best was 17\. Ng3/);
});

test('crab connects threats to their defense and explains accepted sacrifices without repeating the rating', () => {
  const opera = review(JSON.parse(readFileSync(new URL('../sample/opera-game.json', import.meta.url))));
  const line = k => talk(opera.ctx[k], opera.cls[k], { next:opera.ctx[k + 1] }).text;
  assert.match(line(2), /attacks the pawn on e5\. Black can defend it with 2\.\.\. Nc6/);
  assert.match(line(18), /knight on b5\? After 10\.\.\. cxb5, 11\. Bxb5\+ checks the king/);
  assert.match(line(30), /queen on b8\?.*forces mate/);
  assert.equal(line(31).match(/only legal move/gi).length, 1);
  assert.doesNotMatch(talk({ ...opera.ctx[2], uncertain:true }, 'best').text, /spot on|exactly right|best move/i);
});
