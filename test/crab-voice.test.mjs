import test from 'node:test';
import assert from 'node:assert/strict';
import { spokenText } from '../js/crab-voice.js';

test('spoken chess notation reads squares, captures, check, castling and promotions', () => {
  assert.equal(spokenText('2. Nf3 attacks e5.'), 'knight to F three attacks E five.');
  assert.equal(spokenText('16... Nxb8 17. Rd8#.'), 'knight takes B eight then rook to D eight, checkmate.');
  assert.equal(spokenText('exd5 O-O-O+'), 'E takes D five then castles queenside, check');
  assert.equal(spokenText('O-O or axb8=N#'), 'castles kingside or A takes B eight, promotes to a knight, checkmate');
  assert.equal(spokenText('Nbd2, R1e2 and Qh4xe1.'), 'knight from B to D two, rook from one to E two and queen from H four takes E one.');
});

test('speech leaves prose and scores intact and avoids saying check twice', () => {
  assert.equal(spokenText('17. Rd8# is checkmate.'), 'rook to D eight is checkmate.');
  assert.equal(spokenText('Bxd7+ checks the king.'), 'bishop takes D seven checks the king.');
  assert.equal(spokenText('Accuracy 91.5. Mate in 3. White had 2 chances.'), 'Accuracy 91.5. Mate in 3. White had 2 chances.');
});
