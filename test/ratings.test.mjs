import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import chess from 'chess.js';
import { parseGame, meta } from '../js/pgn.js';
import { openingAt, openingOf } from '../js/book.js';
import { positionKey, pvMoves, rec } from '../js/chessx.js';
import { rate, reviewGame, summary, moveAccuracy, accuracy, ORD, SUMMARY_VERSION, GAME_RATING_VERSION } from '../js/classify.js';
import { wp } from '../js/chessx.js';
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

test('4.Nxe5 stays book with the fork explanation and counts as a piece sacrifice off-book', () => {
  const g = review(examples[0]);
  assert.equal(g.cls[6], 'book');
  assert.equal(g.eco, 'C46');
  assert.match(note(g.ctx[6], 'book'), /d4 forks Black’s bishop on c5 and knight on e5.*dxe5 wins the material back/);
  assert.equal(rate(fork()), 'brilliant');
  assert.equal(rate({ ...fork(), book: true }), 'book');
  assert.equal(rate({ ...fork(), book: true, a0: [70, 'c3a4'], a1: [300, 'c6e5'] }), 'blunder');
});

test('Chess.com Brilliant rule handles en-prise sacrifices, already-winning guards, and rating scaling', () => {
  // Byrne-Fischer 17... Be6 leaves the queen on b6 en prise as the top engine move.
  const bf = review(examples[3]);
  assert.equal(bf.moves[33].san, 'Be6');
  assert.equal(bf.cls[33], 'brilliant');
  assert.equal(bf.ctx[33].sacP, 'q');
  assert.equal(bf.ctx[33].sacSq, 'b6');

  // Repeating the same already-hanging pieces on consecutive moves does not double-award Brilliant.
  assert.equal(rate({ ...bf.ctx[33], prevFa: bf.fens[34] }), 'best');

  // Already completely winning without a second PV line is excluded (unless only forced mate).
  const x = fork();
  assert.equal(rate({ ...x, a0: [1000, 'f3e5'], a1: [-1000, 'c6e5'] }), 'best');

  // Rating scaling: lower-rated players get slightly wider thresholds than higher-rated players.
  const marginal = { ...x, a0: [90, 'c3a4', 25, 'c3d5'], a1: [-45, 'c6e5'] };
  assert.equal(rate({ ...marginal, elo: 600 }), 'brilliant');
  assert.equal(rate({ ...marginal, elo: 2200 }), 'good');

  // A player in a bad position after the move does not earn Brilliant even at low rating.
  const losing = { ...x, a0: [-200, 'f3e5', -250, 'c3a4'], a1: [200, 'c6e5'] };
  assert.equal(rate({ ...losing, elo: 600 }), 'best');

  // Discovered sacrifice triggered by a pawn move counts; a bare pawn offer does not.
  const disc = '4k3/8/8/8/8/5b2/4P3/3QK3 w - - 0 1';
  const discGame = parseGame('[FEN "' + disc + '"]\n1. e3');
  assert.equal(rate({
    f: discGame.fens[0], fa: discGame.fens[1], m: discGame.moves[0],
    a0: [100, 'e2e3', 0, 'e1f2'], a1: [-100, 'f3d1'],
    book: false, recap: false, elo: 1200,
  }), 'brilliant');
  const pawnOnly = '4k3/8/8/3p4/8/8/4P3/4K3 w - - 0 1';
  const pawnGame = parseGame('[FEN "' + pawnOnly + '"]\n1. e4');
  assert.equal(rate({
    f: pawnGame.fens[0], fa: pawnGame.fens[1], m: pawnGame.moves[0],
    a0: [50, 'e2e4', 0, 'e1d2'], a1: [-50, 'd5e4'],
    book: false, recap: false, elo: 600,
  }), 'best');
});

test('the Opera Game sacrifices and the Evergreen queen sacrifice survive', () => {
  const g = review(read('../sample/opera-game.json'));
  assert.equal(g.moves[18].san, 'Nxb5');
  assert.equal(g.cls[18], 'brilliant');
  assert.equal(g.moves[30].san, 'Qb8+');
  assert.equal(g.cls[30], 'brilliant');
  assert.match(note(g.ctx[30], g.cls[30]), /Nxb8 17\. Rd8#/);
  assert.equal(g.cls[32], 'best');
  assert.equal(review(examples[1]).cls[40], 'brilliant');

  // Net −1 knight-for-2-pawns sacrifice (13. Nxg6 fxg6 14. Qxg6+) counts as Brilliant.
  const nxg6 = parseGame('[WhiteElo "615"][BlackElo "604"]\n1. e4 c6 2. d4 d5 3. Nc3 e6 4. f4 Bb4 5. Bd3 Bxc3+ 6. bxc3 Ne7 7. Nf3 O-O 8. O-O h6 9. f5 exf5 10. exf5 Nxf5 11. Ne5 Re8 12. Qh5 g6 13. Nxg6');
  assert.equal(rate({
    f: nxg6.fens[24], fa: nxg6.fens[25], m: nxg6.moves[24],
    a0: [684, 'e5g6 d8f6', 417, 'h5h3 h6h5'], a1: [-727, 'd8f6 g6e5'],
    book: false, recap: false, elo: 615,
  }), 'brilliant');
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

  // Non-forced escape from check (e.g. 10...Kh8 in beyondsucks vs pd302423) earns Great.
  const chkGame = parseGame('1. e4 e5 2. f4 d5 3. fxe5 dxe4 4. Bc4 Nc6 5. Qf3 Nh6 6. g4 Bd6 7. Nh3 O-O 8. g5 Bxe5 9. gxh6 gxh6 10. Qg2+ Kh8');
  assert.equal(rate({
    f: chkGame.fens[19], fa: chkGame.fens[20], m: chkGame.moves[19],
    a0: [292, 'g8h8', -240, 'e5g7'], a1: [-360, ''], book: false, recap: false,
  }), 'great');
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

test('accuracy excludes book/forced moves, omits +1/harmonic inflation, and wp avoids ±1000 clamp', () => {
  assert.equal(SUMMARY_VERSION, 8);
  assert.equal(GAME_RATING_VERSION, 5);
  assert.ok(ORD.includes('forced'));
  assert.ok(wp(1500) > wp(1000));
  assert.ok(wp(-1500) < wp(-1000));
  assert.equal(moveAccuracy(0), 100);
  assert.ok(Math.abs(moveAccuracy(20) - 40.0) < 0.2);
  // Huge centipawn drops in decided positions are penalized even when win% barely moves.
  assert.ok(moveAccuracy(4.6, 681) < 15);
  assert.ok(moveAccuracy(10.5, 759) < 12);

  // Build a 30-move game (60 plies): 10 book moves (20 plies), then 3 blunders (0 -> -250),
  // 3 mistakes (0 -> -115), 3 inaccuracies (0 -> -60), and 11 quiet moves.
  const seq = [];
  for (let i = 0; i < 15; i++) seq.push('Nf3', 'Nf6', 'Ng1', 'Ng8');
  const g = parseGame(seq.reduce((out, m, i) => out + (i % 2 === 0 ? (i / 2 + 1) + '. ' : '') + m + ' ', '').trim());
  const pairs = [
    ...Array(10).fill([0, 0]),
    ...Array(3).fill([-250, 0]),
    ...Array(3).fill([-115, 0]),
    ...Array(3).fill([-60, 0]),
    ...Array(11).fill([0, 0]),
  ];
  const wCps = [0, ...pairs.flat()];
  g.an = wCps.map((cp, i) => [i % 2 === 0 ? cp : -cp, '']);
  g.cls = g.moves.map((_, k) => k < 20 ? 'book' : 'best');
  accuracy(g);
  assert.ok(g.acc.w < 68, `Expected blunder-filled game accuracy < 68, got ${g.acc.w.toFixed(1)}`);

  // If every move for a side is book/forced, fall back to all moves so accuracy is not null.
  g.cls = g.moves.map(() => 'book');
  accuracy(g);
  assert.ok(Number.isFinite(g.acc.w));
});
test('Tricky requires a fork and a distinct, much worse legal defence', () => {
  const f = '4k3/8/3q3r/8/3N4/8/8/4K3 w - - 0 1';
  const c = new Chess(f), m = rec(c.move({ from: 'd4', to: 'f5' }));
  const x = { f, fa: c.fen(), m, a0: [100, 'e1f2'], a1: [0, 'e8f7', -300, 'e8d8'] };
  assert.equal(rate(x), 'tricky');
  for (const change of [{book:true}, {recap:true}, {a1:[0,'e8f7']}, {a1:[0,'e8f7',-300,'a1a8']}, {a1:[0,'e8f7',-10,'e8d8']}, {a0:[100,'d4f5']}, {a0:[500,'e1f2']}])
    assert.notEqual(rate({ ...x, ...change }), 'tricky');
});


test('Tricky recognises a real mate threat or supported material investment', () => {
  const f = '7k/p7/5K2/8/6Q1/8/8/8 w - - 0 1', c = new Chess(f), m = rec(c.move({ from: 'g4', to: 'g5' }));
  const mate = { f, fa: c.fen(), m, a0: [100, 'f6e5'], a1: [0, 'h8h7', -300, 'a7a6'] };
  assert.equal(rate(mate), 'tricky');
  assert.equal(mate.trickyKind, 'mate threat');
  assert.equal(mate.base, 'inaccuracy');
  const x = { ...fork(), a0: [100, 'c3a4'], a1: [-66, 'c6e5 f1e2 g8f6 e1g1 e8g8 d2d3 d7d6 c1e3', -400, 'c5f2 e1f2 c6e5'] };
  assert.equal(rate(x), 'tricky');
  assert.equal(x.trickyKind, 'sacrifice');
  assert.equal(rate({ ...x, recap: true }), 'good');
});


test('Tricky keeps its underlying inaccuracy without doubling category totals', () => {
  const g = parseGame('[FEN "7k/p7/5K2/8/6Q1/8/8/8 w - - 0 1"]\n1. Qg5 *');
  g.an = [[100, 'f6e5'], [0, 'h8h7', -300, 'a7a6']];
  reviewGame(g);
  const sum = summary(g);
  assert.equal(g.cls[0], 'tricky');
  assert.equal(g.ctx[0].base, 'inaccuracy');
  assert.equal(sum.trickyInaccuracy.w, 1);
  assert.equal(sum.cnt.w.tricky, 1);
  assert.equal(sum.cnt.w.inaccuracy || 0, 0);
  assert.equal(Object.values(sum.cnt.w).reduce((a, b) => a + b, 0), 1);
});
