import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../site-worker.mjs';

const rpc = async (method, params, id = 1) => {
  const r = await handleRequest(new Request('https://example.test/mcp', {
    method:'POST', body:JSON.stringify({ jsonrpc:'2.0', id, method, params })
  }));
  return r.json();
};
const invoke = async (name, args) => (await rpc('tools/call', { name, arguments:args })).result;
test('discovery, legacy initialization, tools and notifications', async () => {
  assert.deepEqual((await rpc('server/discover')).result.supportedVersions, ['2026-07-28']);
  assert.equal((await rpc('initialize')).result.serverInfo.name, 'openshark');
  assert.equal((await rpc('ping')).result.constructor, Object);
  assert.ok((await rpc('tools/list')).result.tools.some(t => t.name === 'saved_game_review'));
  const r = await handleRequest(new Request('https://example.test/mcp', {
    method:'POST', body:JSON.stringify({ jsonrpc:'2.0', method:'notifications/initialized' })
  }));
  assert.equal(r.status, 202);
  assert.equal((await rpc('unknown')).error.code, -32601);
});
test('legal replay, invalid moves and bounded inputs', async () => {
  const result = await invoke('inspect_game', { pgn:'1.e4 e5 2.Nf3 Nc6 *', ply:3 });
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.dataSource, 'basic_move_replay');
  assert.equal(result.structuredContent.position.sideToMove, 'b');
  assert.ok(result.structuredContent.position.legalMoves.length);
  for (const args of [{ pgn:'1.e5 *' }, { pgn:'1.e4 *', ply:2 }, { pgn:'1.e4 *', path:'/etc/passwd' }])
    assert.equal((await invoke('inspect_game', args)).isError, true);
});
test('reports distinguish saved analysis and unanalysed PGNs', async () => {
  const pgn = '[White "Alice"]\n[Black "Bob"]\n\n1.e4 e5 *';
  const library = JSON.stringify({ app:'openshark', v:1, me:['Alice'], games:[
    { id:'abc', pgn, sum:{ acc:{ w:80,b:20 }, cnt:{ w:{ mistake:1 },b:{ blunder:5 } } } }
  ] });
  const report = await invoke('improvement_report', { library });
  assert.equal(report.structuredContent.accuracy, 80);
  assert.equal(report.structuredContent.dataSource, 'saved_review_summaries');
  const raw = await invoke('improvement_report', { library:pgn, username:'Alice' });
  assert.equal(raw.structuredContent.accuracy, null);
  const review = await invoke('saved_game_review', { library, id:'abc' });
  assert.equal(review.structuredContent.dataSource, 'saved_review_summary');
});
test('guide and HTTP errors', async () => {
  const guide = await handleRequest(new Request('https://example.test/'));
  assert.match(await guide.text(), /Inspect sample/);
  assert.equal((await handleRequest(new Request('https://example.test/mcp'))).status, 405);
  const bad = await handleRequest(new Request('https://example.test/mcp', { method:'POST', body:'{' }));
  assert.equal((await bad.json()).error.code, -32700);
  const large = await handleRequest(new Request('https://example.test/mcp', { method:'POST', body:'x'.repeat(1000001) }));
  assert.equal(large.status, 413);
});
