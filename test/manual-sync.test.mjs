import test from 'node:test';
import assert from 'node:assert/strict';
import chess from 'chess.js';
import { S } from '../js/settings.js';
import { db } from '../js/store.js';
import { parseGame, meta, fastGameId } from '../js/pgn.js';
import { syncNow, manualSync, watch } from '../js/watch.js';
import { bus } from '../js/util.js';

globalThis.Chess = chess.Chess;
globalThis.matchMedia = () => ({ matches:false });
Object.defineProperty(globalThis, 'navigator', { value:{ onLine:true }, configurable:true });
S.watchAnalyse = false;
const game = n => {
  const url = 'https://www.chess.com/game/live/' + n;
  const pgn = '[Link "' + url + '"]\n[Date "2026.12.31"]\n[White "Alice"]\n[Black "Bob"]\n\n1.e4 e5 1-0';
  return { url, pgn, end_time:Date.parse('2026-12-31T23:59:00Z') / 1000 };
};
const reply = data => ({ ok:true, status:200, json:async () => data });

test('a bare username never selects a provider', async () => {
  S.me = ['Alice'];
  globalThis.fetch = () => { throw new Error('Unexpected provider request'); };
  const result = await syncNow();
  assert.equal(result.needsSetup, true);
  assert.equal(result.cloud.state, 'off');
  assert.deepEqual(result.errors, []);
});

test('manual checks cross UTC months, deduplicate, and preserve opt-out and deletions', async () => {
  const originalNow = Date.now;
  Date.now = () => Date.parse('2027-01-01T00:01:00Z');
  const calls = [];
  S.watchDisabled = true;
  const removed = meta(parseGame(game(2).pgn), 'chess.com').id;
  S.watchRemoved = [removed];
  globalThis.fetch = async (url, options) => {
    calls.push(url); assert.equal(options.cache, 'no-store');
    if (url.endsWith('/games/archives')) return reply({ archives:[] });
    if (url.endsWith('/2027/01')) return reply({ games:[] });
    if (url.endsWith('/2026/12')) return reply({ games:[game(1), game(1), game(2)] });
    throw new Error('Unexpected URL ' + url);
  };
  try {
    const first = syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(first, syncNow());
    assert.equal((await first).added, 1);
    assert.deepEqual(calls.map(u => u.slice(-7)), ['2027/01', '2026/12', 'rchives']);
    assert.equal((await syncNow()).added, 0);
    await watch.auto();
    assert.equal(S.watchOn, false);
    assert.equal(S.watchDisabled, true);
    assert.equal(await db.count(), 1);
    assert.equal(manualSync.busy, false);
  } finally { Date.now = originalNow; }
});

test('provider failures are reported and do not erase local games', async () => {
  globalThis.fetch = async () => ({ ok:false, status:429 });
  const result = await syncNow({ source:'lichess', username:'Alice' });
  assert.equal(result.added, 0);
  assert.equal(result.errors[0].source, 'lichess');
  assert.match(result.errors[0].message, /slow down/);
  assert.equal(await db.count(), 1);
});

test('a manual check can find the latest older archive without downloading all history', async () => {
  const originalNow = Date.now;
  Date.now = () => Date.parse('2027-06-15T12:00:00Z');
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    if (url.endsWith('/2027/06')) return reply({ games:[] });
    if (url.endsWith('/games/archives')) return reply({ archives:['https://api.chess.com/pub/player/alice/games/2026/12'] });
    if (url.endsWith('/2026/12')) return reply({ games:[game(3)] });
    throw new Error('Unexpected URL ' + url);
  };
  try {
    const result = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(result.added, 1);
    assert.equal(calls.length, 3);
  } finally { Date.now = originalNow; }
});

test('a cloud copy arriving during a provider check keeps its analysis', async () => {
  const originalIds = db.ids;
  const rec = meta(parseGame(game(4).pgn), 'chess.com');
  let reads = 0;
  db.ids = async function() {
    const ids = await originalIds.call(this);
    if (++reads === 2) await db.applyRemote([{ ...rec, sum:{ v:1 }, an:['saved analysis'] }]);
    return ids;
  };
  const originalNow = Date.now;
  Date.now = () => Date.parse('2027-01-01T00:01:00Z');
  globalThis.fetch = async url => reply({ games:url.endsWith('/2026/12') ? [game(4)] : [] });
  try {
    const result = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(result.sources[0].added, 0);
    assert.deepEqual((await db.get(rec.id)).an, ['saved analysis']);
  } finally { db.ids = originalIds; Date.now = originalNow; }
});


test('changing the watched account replaces an older manual selection', async () => {
  Object.assign(S, { manualSource:'chess.com', manualUser:'Old', watchSite:'chess.com', watchUser:'Old', watchOn:false });
  watch.follow('lichess', 'New');
  globalThis.fetch = async () => ({ ok:false, status:429 });
  const result = await syncNow();
  assert.deepEqual(result.selection, { source:'lichess', username:'New' });
  assert.equal(result.errors[0].source, 'lichess');
  watch.disable();
});

test('manual sync finds an older missing game even when recent games already exist', async () => {
  const now = Date.now; Date.now = () => Date.parse('2027-02-15T12:00:00Z');
  const recent = game(21), older = game(22);
  recent.end_time = Date.now() / 1000;
  older.end_time = Date.parse('2027-01-15T12:00:00Z') / 1000;
  await db.putNew([meta(parseGame(recent.pgn), 'chess.com')]);
  globalThis.fetch = async url => {
    if (url.endsWith('/2027/02')) return reply({ games:[recent] });
    if (url.endsWith('/games/archives')) return reply({ archives:['https://api.chess.com/pub/player/alice/games/2027/01'] });
    if (url.endsWith('/2027/01')) return reply({ games:[older] });
    throw new Error('Unexpected URL ' + url);
  };
  try {
    const result = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(result.added, 1);
    assert.ok(await db.get(meta(parseGame(older.pgn), 'chess.com').id));
  } finally { Date.now = now; }
});

test('fastGameId matches parseGame IDs for Chess.com and Lichess and skips missing headers', () => {
  const cc = game(99);
  assert.equal(fastGameId(cc.pgn), meta(parseGame(cc.pgn), 'chess.com').id);
  const li = '[Site "https://lichess.org/AbCdEf12/white"]\n[White "Alice"]\n[Black "Bob"]\n\n1.e4 e5 1-0';
  assert.equal(fastGameId(li), meta(parseGame(li), 'lichess').id);
  assert.equal(fastGameId('[White "Alice"]\n[Black "Bob"]\n\n1.e4 e5 1-0'), '');
});

test('recentChessCom fetches multiple months in parallel and skips reparsing known games', async () => {
  const now = Date.now; Date.now = () => Date.parse('2027-03-01T00:01:00Z');
  const seenUrls = [];
  let releaseSecond;
  const secondGate = new Promise(resolve => { releaseSecond = resolve; });
  const bothStarted = new Promise(resolve => {
    globalThis.fetch = async url => {
      seenUrls.push(url);
      if (url.endsWith('/2027/02')) { resolve(); await secondGate; return reply({ games:[] }); }
      if (url.endsWith('/2027/03')) return reply({ games:[game(1), game(300)] });
      return reply({ archives:[] });
    };
  });
  try {
    const run = syncNow({ source:'chess.com', username:'Alice' });
    await Promise.race([bothStarted, new Promise((_, rej) => setTimeout(() => rej(new Error('Months did not fetch in parallel')), 1000))]);
    releaseSecond();
    const res = await run;
    assert.equal(res.added, 1);
    assert.deepEqual(seenUrls.slice(0, 2).map(u => u.slice(-7)), ['2027/03', '2027/02']);
  } finally { Date.now = now; }
});

test('a click joins only a fresh poll of the same player and keeps the manual archive fallback', async () => {
  const originalNow = Date.now;
  let now = Date.parse('2027-01-15T12:00:00Z');
  Date.now = () => now;
  try {
    for (const [age, username, expected] of [[100, 'ALICE', 1], [10000, 'Alice', 2], [100, 'Bob', 2]]) {
      Object.assign(S, { watchOn:true, watchUser:'Alice', watchSite:'chess.com', watchSince:0, watchSeen:[] });
      const months = [], archives = [];
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      globalThis.fetch = async url => {
        if (url.endsWith('/games/archives')) { archives.push(url); return reply({ archives:[] }); }
        months.push(url);
        if (months.length === 1) await gate;
        return reply({ games:[] });
      };
      const poll = watch.check();
      now += age;
      const manual = syncNow({ source:'chess.com', username });
      assert.equal(syncNow(), manual);
      assert.equal(manualSync.busy, true);
      release();
      const [, result] = await Promise.all([poll, manual]);
      assert.deepEqual(result.errors, []);
      assert.equal(months.length, expected);
      assert.equal(archives.length, 1);
      assert.ok(archives[0].includes('/' + username.toLowerCase() + '/games/'));
      assert.equal(manualSync.busy, false);
      assert.equal(watch.busy, false);
    }
  } finally { Date.now = originalNow; watch.disable(); }
});

test('provider results arrive before a slow cloud error and remain part of the final result', async () => {
  const { sync } = await import('../js/sync.js');
  const refresh = sync.refreshRecent;
  let fail, off;
  const cloud = new Promise((resolve, reject) => { fail = reject; });
  sync.refreshRecent = () => cloud;
  globalThis.fetch = async url => reply(url.endsWith('/archives') ? { archives:[] } : { games:[game(777)] });
  const progress = new Promise(resolve => {
    off = bus.on('manual-sync', e => { if (e.running && e.result?.sources.length) resolve(e.result); });
  });
  try {
    const run = syncNow({ source:'chess.com', username:'Alice' });
    const partial = await progress;
    assert.equal(partial.cloud.state, 'checking');
    assert.equal(partial.added, 1);
    assert.equal(manualSync.busy, true);
    assert.equal(syncNow(), run);
    fail(new Error('Cloud sync timed out.'));
    const final = await run;
    assert.equal(final, manualSync.result);
    assert.equal(final.added, 1);
    assert.equal(final.cloud.state, 'error');
    assert.deepEqual(final.errors, [{ source:'OpenShark cloud', message:'Cloud sync timed out.' }]);
    assert.deepEqual(partial.errors, []);
    assert.equal(manualSync.busy, false);
    assert.equal(S.watchOn, false);
  } finally { off(); sync.refreshRecent = refresh; }
});

test('the provider timeout covers a stalled response body and releases both busy flags', async () => {
  const timeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => timeout(fn, ms === 30000 ? 10 : ms, ...args);
  globalThis.fetch = async (url, { signal }) => ({
    ok:true, status:200,
    text:() => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  });
  try {
    const result = await syncNow({ source:'lichess', username:'Alice' });
    assert.match(result.errors[0].message, /timed out/);
    assert.equal(manualSync.busy, false);
    assert.equal(watch.busy, false);
  } finally { globalThis.setTimeout = timeout; }
});
