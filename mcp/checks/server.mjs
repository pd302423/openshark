import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHttpHandler } from '../http.mjs';
import { readFileSync } from 'node:fs';
const pgn = '[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n1.e4 e5 1-0';

test('local MCP reads saved analysis by ID and inline export', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openshark-review-')), file = join(dir, 'games.json');
  const sample = JSON.parse(readFileSync(new URL('../../sample/opera-game.json', import.meta.url)));
  await writeFile(file, JSON.stringify({ app:'openshark', v:1, games:[{ id:'opera', ...sample }] }));
  const transport = new StdioClientTransport({ command:process.execPath, args:[fileURLToPath(new URL('../stdio.mjs', import.meta.url))], env:{ ...process.env, OPENSHARK_LIBRARY:file }, stderr:'pipe' });
  const client = new Client({ name:'test', version:'1.0.0' });
  try {
    await client.connect(transport);
    for (const input of [{ gameId:'opera' }, { review:JSON.stringify({ app:'openshark-review', v:1, ...sample }) }]) {
      const r = await client.callTool({ name:'openshark_saved_review', arguments:{ ...input, offset:30, limit:3 } });
      assert.notEqual(r.isError, true);
      assert.equal(r.structuredContent.moves[0].grade, 'brilliant');
    }
  } finally { await client.close(); await rm(dir, { recursive:true, force:true }); }
});

test('stdio exposes local tools through the official MCP protocol', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openshark-mcp-')), file = join(dir, 'games.json');
  await writeFile(file, JSON.stringify({ app:'openshark', v:1, me:['Alice'], games:[{ id:'g1', pgn }] }));
  const transport = new StdioClientTransport({ command:process.execPath, args:[fileURLToPath(new URL('../stdio.mjs', import.meta.url))], env:{ ...process.env, OPENSHARK_LIBRARY:file }, stderr:'pipe' });
  const client = new Client({ name:'test', version:'1.0.0' });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(t => t.name);
    assert.deepEqual(names.sort(), ['openshark_get_game','openshark_improvement_report','openshark_list_games','openshark_review_game','openshark_saved_review']);
    const list = await client.callTool({ name:'openshark_list_games', arguments:{} });
    assert.equal(list.structuredContent.total, 1);
    const game = await client.callTool({ name:'openshark_get_game', arguments:{id:'g1'} });
    assert.equal(game.structuredContent.white, 'Alice');
    const missing = await client.callTool({ name:'openshark_get_game', arguments:{id:'unknown'} });
    assert.equal(missing.isError, true); assert.ok(!JSON.stringify(missing).includes(dir));
  } finally { await client.close(); await rm(dir, { recursive:true, force:true }); }
});

test('HTTP requires bearer token, blocks untrusted origins, and exposes no local library tools', async () => {
  const token = 'example-token-with-at-least-32-characters';
  const listener = http.createServer(createHttpHandler({ token }));
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${listener.address().port}/mcp`;
  try {
    assert.equal((await fetch(url, { method:'POST', headers:{ 'content-type':'application/json' }, body:'{}' })).status, 401);
    assert.equal((await fetch(url, { method:'POST', headers:{ 'content-type':'application/json', authorization:'Bearer ' + token, origin:'https://untrusted.example' }, body:'{}' })).status, 403);
    const client = new Client({ name:'test', version:'1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit:{ headers:{ authorization:'Bearer ' + token } } }));
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), ['openshark_review_game']);
    const reviewed = await client.callTool({ name:'openshark_review_game', arguments:{ pgn } });
    assert.equal(reviewed.structuredContent.engine, 'Stockfish 19 Lite WASM');
    assert.equal(reviewed.structuredContent.moves.length, 2);
    await client.close();
    const tooLarge = await fetch(url, { method:'POST', headers:{ 'content-type':'application/json', authorization:'Bearer ' + token }, body:'x'.repeat(150000) });
    assert.equal(tooLarge.status, 413);
  } finally { await new Promise(resolve => listener.close(resolve)); }
});
