import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { savedReview } from '../saved-review.mjs';
import { handleRequest } from '../site-worker.mjs';
import { InputError, parseInput } from '../game.mjs';
import { reviewExport } from '../../js/review-export.js';

const sample = JSON.parse(readFileSync(new URL('../../sample/opera-game.json', import.meta.url)));
const review = { app:'openshark-review', v:1, id:'opera', depth:'standard', ...sample };
test('saved review preserves score perspective, legal lines and pagination', () => {
  const first = savedReview(review, { limit:2 });
  assert.equal(first.total, 33);
  assert.equal(first.nextOffset, 2);
  assert.equal(first.moves[0].color, 'w');
  assert.equal(first.moves[1].color, 'b');
  assert.equal(first.moves[0].after.value, -first.moves[1].before.value);
  assert.ok(first.moves[0].coaching && first.moves[0].lines.length);
  assert.equal(savedReview(review, { offset:32 }).nextOffset, null);
  assert.throws(() => savedReview({ ...review, an:[0] }), InputError);
  const bad = structuredClone(review); bad.an[0][1] = 'a1a8';
  assert.throws(() => savedReview(bad), InputError);
  const zero = structuredClone(review); zero.an[0][0] = 0;
  assert.deepEqual(savedReview(zero, { limit:1 }).moves[0].before, { kind:'cp', value:0 });
  const missing = structuredClone(review); missing.an[0] = 0;
  assert.throws(() => savedReview(missing), InputError);
});
test('hosted MCP reads the exported analysis', async () => {
  const response = await handleRequest(new Request('https://example.test/mcp', {
    method:'POST', body:JSON.stringify({ jsonrpc:'2.0', id:1, method:'tools/call',
      params:{ name:'read_saved_review', arguments:{ review:JSON.stringify(review), offset:30, limit:3 } } })
  }));
  const r = (await response.json()).result;
  assert.equal(r.isError, false);
  assert.equal(r.structuredContent.moves.length, 3);
  assert.equal(r.structuredContent.moves[0].grade, 'brilliant');
});
test('portable export preserves numeric depth, mate scores and terminal positions', () => {
  const game = parseInput('[White "A"]\n[Black "B"]\n\n1.f3 e5 2.g4 Qh4# 0-1');
  game.an = [[0,'f2f3'], [0,'e7e5'], ['#-2','g2g4'], ['#1','d8h4'], null];
  game.rec = { id:'mate', depth:18, engine:'Stockfish', analysedAt:123 };
  const exported = JSON.parse(JSON.stringify(reviewExport(game)));
  const result = savedReview(exported, { limit:4 });
  assert.equal(result.depth, 18);
  assert.deepEqual(result.moves[1].after, { kind:'mate', value:2 });
  assert.deepEqual(result.moves[3].before, { kind:'mate', value:1 });
  assert.deepEqual(result.moves[3].after, { kind:'mate', value:0, winner:'b' });
  assert.equal(exported.analysedAt, 123);
});
test('existing saved_game_review tool returns bounded full analysis when present', async () => {
  const run = async (games, options = {}) => {
    const response = await handleRequest(new Request('https://example.test/mcp', {
      method:'POST', body:JSON.stringify({ jsonrpc:'2.0', id:1, method:'tools/call',
        params:{ name:'saved_game_review', arguments:{
          library:JSON.stringify({ app:'openshark', v:1, games }), id:'opera', ...options
        } } })
    }));
    const result = (await response.json()).result;
    assert.equal(result.isError, false);
    return result.structuredContent;
  };
  const record = { id:'opera', ...sample, sum:{ bad:[{ k:30, c:'blunder', loss:42 }] } };
  const first = await run([record]);
  assert.equal(first.game.id, 'opera');
  assert.equal(first.dataSource, 'saved_review_summary');
  assert.equal(first.mistakes[0].classification, 'blunder');
  assert.equal(first.analysis.moves.length, 12);
  assert.equal(first.analysis.nextOffset, 12);
  const last = await run([record], { offset:30, limit:3 });
  assert.equal(last.analysis.moves[0].grade, 'brilliant');
  assert.equal(last.analysis.nextOffset, null);
  const pgnOnly = await run([{ id:'opera', pgn:sample.pgn }]);
  assert.equal(pgnOnly.analysis, null);
  assert.equal(pgnOnly.dataSource, 'no_saved_review');
  const malformed = await run([{ ...record, an:[0] }]);
  assert.equal(malformed.analysis, null);
  assert.match(malformed.analysisStatus, /could not be read/);
  assert.equal(malformed.mistakes.length, 1);
});
