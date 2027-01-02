import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseLibrary, listGamesFrom, getGameFrom, improvementReportFrom, LibraryError } from '../library-core.mjs';
import { listGames, getGame, getReviewPgn } from '../library.mjs';

const pgn = (w, b, date = '2026.12.01') => `[White "${w}"]\n[Black "${b}"]\n[Date "${date}"]\n[Result "1-0"]\n\n1.e4 e5 1-0`;
const fixture = () => JSON.stringify({ app:'openshark', v:1, me:['Alice'], games:[
  { id:'g1', pgn:pgn('Bob','Alice'), sum:{ acc:{ w:90,b:65 }, cnt:{ w:{ blunder:9 },b:{ mistake:2 } },
    tags:{ w:{ hung:9 },b:{ 'fork-allowed':2 } }, bad:[{ k:1,c:'mistake',f:'x b - - 0 1',loss:120 }] } },
  { id:'g2', pgn:pgn('Alice','Carol','2026.12.02') },
  { id:'g3', pgn:pgn('Alice','Alice'), sum:{ acc:{ w:10 } } }
] });
test('filters and reports only the requested side with explicit coverage', () => {
  const lib = parseLibrary(fixture());
  assert.equal(listGamesFrom(lib, { limit:1 }).games.length, 1);
  assert.equal(listGamesFrom(lib, { query:'Carol' }).total, 1);
  const r = improvementReportFrom(lib);
  assert.deepEqual(r.coverage, { matched:3, analysed:1, ambiguous:1 });
  assert.equal(r.accuracy, 65);
  assert.deepEqual(r.counts, { mistake:2 });
  assert.equal(r.weaknesses[0].code, 'fork-allowed');
  assert.equal(r.examples[0].side, 'b');
  assert.equal(getGameFrom(lib, 'g1').pgn, undefined);
  assert.match(getGameFrom(lib, 'g1', { includePgn:true }).pgn, /Alice/);
  assert.throws(() => listGamesFrom(lib, { limit:101 }), LibraryError);
  assert.throws(() => getGameFrom(lib, '../secret'), LibraryError);
});
test('PGN exports have no invented analysis and malformed input is rejected', () => {
  const lib = parseLibrary(pgn('Alice','Bob'));
  assert.equal(improvementReportFrom(lib, { username:'Alice' }).accuracy, null);
  assert.throws(() => improvementReportFrom(lib), LibraryError);
  assert.throws(() => parseLibrary('{"app":"openshark",'), LibraryError);
  assert.throws(() => parseLibrary('not a game'), LibraryError);
});
test('Node adapter reads only the configured file and hides filesystem errors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openshark-mcp-'));
  const old = process.env.OPENSHARK_LIBRARY, oldUser = process.env.OPENSHARK_USERNAME;
  try {
    process.env.OPENSHARK_LIBRARY = join(dir, 'library.json');
    delete process.env.OPENSHARK_USERNAME;
    await writeFile(process.env.OPENSHARK_LIBRARY, fixture());
    assert.equal((await listGames()).total, 3);
    assert.equal((await getGame('g1')).pgn, undefined);
    assert.match(await getReviewPgn('g1'), /Alice/);
    process.env.OPENSHARK_LIBRARY = join(dir, 'missing');
    await assert.rejects(listGames(), e => e instanceof LibraryError && !e.message.includes(dir));
  } finally {
    if (old === undefined) delete process.env.OPENSHARK_LIBRARY; else process.env.OPENSHARK_LIBRARY = old;
    if (oldUser === undefined) delete process.env.OPENSHARK_USERNAME; else process.env.OPENSHARK_USERNAME = oldUser;
    await rm(dir, { recursive:true, force:true });
  }
});
