import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import chess from 'chess.js';
import { parseGame, meta } from '../js/pgn.js';
import { openingAt, openingOf } from '../js/book.js';
import { positionKey, pvMoves } from '../js/chessx.js';
import { rate, reviewGame, summary } from '../js/classify.js';
import { note } from '../js/coach.js';

globalThis.Chess = chess.Chess;
const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const examples = read('fixtures/stockfish.json');
function review({ pgn, an }) {
  const g = parseGame(pgn);
  g.an = an;
  reviewGame(g);
  return g;
}

test('recorded Stockfish lines remain legal and ratings stable across complete games', () => {
  const positions = new Set();
  for (const example of examples) {
    const g = review(example);
    assert.equal(g.an.length, g.fens.length);
    assert.deepEqual(g.cls, example.ratings.split(' '), example.name);
    g.moves.forEach((m, i) => {
      positions.add(positionKey(g.fens[i]));
      for (const line of [g.an[i][1], g.an[i][3]].filter(Boolean))
        assert.equal(pvMoves(g.fens[i], line, 10).length, line.split(' ').length, example.name + ' ' + i);
    });
    assert.equal(summary(g).book, g.cls.filter(c => c === 'book').length);
  }
  assert.ok(positions.size >= 150);
});

// The screenshot, with a separate depth-21 search of both positions.
function fork() {
  const g = parseGame('1.e4 e5 2.Nc3 Bc5 3.Nf3 Nc6 4.Nxe5');
  return { f: g.fens[6], fa: g.fens[7], m: g.moves[6],
    a0: [70, 'f3e5 c6e5 d2d4 c5d6 d4e5 d6e5 f1d3 d7d6', 25, 'c3a4 c5d6'],
    a1: [-66, 'c6e5 d2d4 c5d6 d4e5 d6e5 f1d3 d7d6 e1g1', -94, 'c5f2 e1f2 c6e5'] };
}

test('4.Nxe5 is a temporary offer even without the book', () => {
  const g = review(examples[0]);
  assert.equal(g.cls[6], 'book');
  assert.equal(g.eco, 'C46');
  assert.match(note(g.ctx[6], 'book'), /d4 forks Black’s bishop on c5 and knight on e5.*dxe5 wins the material back/);
  const x = fork();
  assert.equal(rate(x), 'best');
  assert.equal(x.exchange.moves[x.exchange.recovered].m.san, 'dxe5');
  assert.equal(rate({ ...fork(), book: true }), 'book');
  assert.equal(rate({ ...fork(), book: true, a0: [70, 'c3a4'], a1: [300, 'c6e5'] }), 'blunder');
});

test('short or illegal evidence is inconclusive, a lasting investment can earn Brilliant', () => {
  const x = { ...fork(), a0: [70, 'f3e5', 25, 'c3a4'] };
  for (const pv of ['c6e5', 'c6e5 d2d4 c5d6', 'c6e5 a1a8', 'c5d6'])
    assert.equal(rate({ ...x, a1: [-66, pv] }), 'best');
  // Controlled scores isolate the material test from the actual fork choice.
  const accepted = 'c6e5 f1e2 g8f6 e1g1 e8g8 d2d3 d7d6 c1e3';
  assert.equal(pvMoves(x.fa, accepted, 8).length, 8);
  assert.equal(rate({ ...x, a1: [-66, accepted] }), 'brilliant');
  assert.equal(rate({ ...x, a0: [70, 'f3e5'], a1: [-66, accepted] }), 'best');
  assert.equal(rate({ ...x, a1: [100, accepted] }), 'good');
});

test('the Opera Game mating sacrifice and the Evergreen queen sacrifice survive', () => {
  const g = review(read('../sample/opera-game.json'));
  assert.equal(g.moves[30].san, 'Qb8+');
  assert.equal(g.cls[30], 'brilliant');
  assert.match(note(g.ctx[30], g.cls[30]), /Nxb8 17\. Rd8#/);
  assert.equal(g.cls[32], 'best');
  assert.equal(review(examples[1]).cls[40], 'brilliant');
});

test('Great needs a legal, distinct second choice and a durable gap', () => {
  const x = review(examples[1]).ctx[24];
  assert.equal(rate(x), 'great');
  for (const line of ['', x.m.uci, 'a1a8'])
    assert.equal(rate({ ...x, a0: [x.a0[0], x.a0[1], -500, line] }), 'best');
  assert.equal(rate({ ...x, recap: true }), 'best');
  const uncertain = { ...x, a1: [200, x.a1[1]] };
  assert.equal(rate(uncertain), 'best');
  assert.match(note(uncertain, 'best'), /searches disagree/);
});

test('search disagreement compares a legal alternative without assigning an error', () => {
  for (const [score, expected] of [[0, 'best'], [5, 'excellent'], [30, 'good']]) {
    const x = { ...fork(), a0: [200, 'f3e5', score, 'c3a4'], a1: [0, ''] };
    assert.equal(rate(x), expected);
    assert.match(note(x, expected), /searches disagree/);
  }
  for (const line of ['', 'f3e5', 'a1a8']) {
    const x = { ...fork(), a0: [200, 'f3e5', 0, line], a1: [0, ''] };
    assert.equal(rate(x), 'good');
    assert.match(note(x, 'good'), /searches disagree/);
  }
});

test('non-top moves use the Best and Excellent loss bands', () => {
  for (const [score, expected] of [[1, 'best'], [3, 'excellent'], [21, 'excellent'], [22, 'good']]) {
    const x = { ...fork(), a0: [0, 'c3a4'], a1: [score, ''] };
    assert.equal(rate(x), expected, `after score ${score}`);
  }
});

test('opening lookup handles transpositions, repetitions, and custom starts', () => {
  const a = parseGame('1.e4 e5 2.Nc3 Bc5 3.Nf3 Nc6 4.Nxe5');
  const b = parseGame('1.e4 e5 2.Nf3 Nc6 3.Nc3 Bc5 4.Nxe5');
  assert.equal(meta(a).opening, meta(b).opening);
  assert.match(meta(b).opening, /Central Fork/);
  assert.equal(openingAt(a.fens[7], 11), null);
  assert.equal(openingOf(parseGame('[FEN "' + a.fens[6] + '"]\n4.Nxe5')).name, '');
});

test('keys keep side, castling and legal en passant rights, ignoring counters and pinned captures', () => {
  const ep = '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2';
  assert.notEqual(positionKey(ep), positionKey(ep.replace('d6', '-')));
  const pinned = ep.replace('4k3', 'k3r3');
  assert.equal(positionKey(pinned), positionKey(pinned.replace('d6', '-')));
  const f = new Chess().fen();
  assert.notEqual(positionKey(f), positionKey(f.replace('KQkq', 'Kq')));
  assert.notEqual(positionKey(f), positionKey(f.replace(' w ', ' b ')));
  assert.equal(positionKey(f), positionKey(f.replace('0 1', '8 12')));
});
