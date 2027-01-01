import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import chess from 'chess.js';
import { annotatedPgn, libraryPgn, meta, parseGame, splitGames } from '../js/pgn.js';

// The browser loads this version as a global in index.html.
globalThis.Chess = chess.Chess;

test('movetext results survive library import and annotated export', () => {
  for (const result of ['1-0', '0-1', '1/2-1/2', '*']) {
    const game = parseGame('1. e4 e5 ' + result);
    assert.equal(meta(game).result, result);
    const pgn = annotatedPgn({ ...game, an: [] });
    assert.ok(pgn.includes('[Result "' + result + '"]'));
    assert.ok(pgn.trimEnd().endsWith(' ' + result));
  }
  assert.equal(meta(parseGame('1. e4')).result, '*');
});

test('an explicit Result tag takes precedence over movetext', () => {
  const game = parseGame('[Result "1-0"]\n\n1. e4 e5 *');
  assert.equal(game.H.Result, '1-0');
});

test('comments and nested variations cannot supply headers or results', () => {
  const pgn = '1. e4 { [Result "1-0"] [%clk 0:04:51] } (1. d4 (1. c4 0-1) 1-0) ; 0-1\ne5';
  const game = parseGame(pgn);
  assert.equal(meta(game).result, '*');
  assert.deepEqual(game.moves.map(m => m.san), ['e4', 'e5']);
  assert.equal(game.moves[0].clk, 291);
});

test('trailing comments do not join games or split on a move inside a comment', () => {
  const pgn = '1.e4 e5 1-0 {white wins\n1. d4 was also possible}\n1.d4 d5 0-1 ; resigned\n1.c4 c5 1/2-1/2';
  const games = splitGames(pgn).map(parseGame);
  assert.deepEqual(games.map(g => g.H.Result), ['1-0', '0-1', '1/2-1/2']);
  assert.deepEqual(games.map(g => g.moves.length), [2, 2, 2]);
});

test('result text in a line comment does not end a game', () => {
  const games = splitGames('1. e4 ; 1-0\n1... e5 0-1');
  assert.equal(games.length, 1);
  assert.equal(parseGame(games[0]).H.Result, '0-1');
});

test('tagged games still split without an Event header', () => {
  const { pgn } = JSON.parse(readFileSync(new URL('../sample/opera-game.json', import.meta.url)));
  const games = splitGames(pgn + '\n[White "Second"]\n\n1.d4 *').map(parseGame);
  assert.equal(games.length, 2);
  assert.equal(games[0].moves.at(-1).san, 'Rd8#');
  assert.equal(games[1].H.White, 'Second');
});

test('a streamed import can pause inside a tag, result or comment', () => {
  const pgn = '1.e4 1-0 {game over}\n[Event "Game 1. final"]\n1.d4 0-1\n1.c4 *';
  const expected = splitGames(pgn);
  assert.equal(expected.length, 3);
  for (let i = 1; i < pgn.length; i++) {
    const parts = splitGames(pgn.slice(0, i));
    const tail = parts.pop();
    assert.deepEqual(parts.concat(splitGames(tail + pgn.slice(i))), expected, 'chunk ending at ' + i);
  }
});

test('flexible tag spacing survives any streaming boundary', () => {
  const pgn = '1.e4 e5 1-0\n[ Event "Next" ]\n[White "B\\"ob"  ]\n1.d4 d5*\ne4 c5 0-1';
  const games = splitGames(pgn);
  assert.deepEqual(games.map(s => parseGame(s).H.Result), ['1-0', '*', '0-1']);
  assert.equal(parseGame(games[1]).H.White, 'B"ob');
  for (let i = 1; i < pgn.length; ++i) {
    const parts = splitGames(pgn.slice(0, i)), tail = parts.pop();
    assert.deepEqual(parts.concat(splitGames(tail + pgn.slice(i))), games, 'split at ' + i);
  }
});

test('library export terminates resultless games and preserves comments and variations', () => {
  const records = [
    { pgn: '1.e4 e5 {0-1} (1...c5 1-0) ; keep this' },
    { pgn: '[White "Alice"]\n[Result "1-0"]\n\n1.d4 d5' },
    { pgn: '[Result "0-1"]\n\n1.c4 e5 * {ended}' },
    { pgn: '1.Nf3 d5', result: '1/2-1/2' },
  ];
  const text = libraryPgn(records);
  assert.match(text, /\{0-1\} \(1\.\.\.c5 1-0\) ; keep this\n\*/);
  assert.match(text, /1\.c4 e5 0-1 \{ended\}/);
  const games = splitGames(text).map(parseGame);
  assert.deepEqual(games.map(g => g.H.Result), ['*', '1-0', '0-1', '1/2-1/2']);
  assert.ok(games.every(g => g.moves.length === 2));
  assert.equal(libraryPgn(games.map(g => meta(g))), text);
  assert.equal(libraryPgn([]), '');
});

test('export separates an attached asterisk from a replacement result', () => {
  const pgn = libraryPgn([{ pgn: '[Result "1-0"]\n1.e4 e5*' }]);
  assert.match(pgn, /e5 1-0\n$/);
  assert.equal(parseGame(pgn).moves.length, 2);
  assert.equal(parseGame('[Result "?"]\n1.e4 e5 0-1').H.Result, '0-1');
  assert.match(annotatedPgn({ ...parseGame('1.e4'), an: [] }), /\[Result "\*"\]/);
});


test('annotated PGN preserves Tricky as a comment without inventing a NAG', () => {
  const g = parseGame('1. e4 *'); g.an = []; g.cls = ['tricky'];
  const out = annotatedPgn(g, ['d4']);
  assert.match(out, /Tricky\. Best was d4/);
  assert.doesNotMatch(out, /\$\d/);
});
