import test from 'node:test';
import assert from 'node:assert/strict';
import chess from 'chess.js';
import { S } from '../js/settings.js';
import { db } from '../js/store.js';
import { parseGame, meta, fastGameId } from '../js/pgn.js';
import { syncNow, manualSync, watch, recoverMissing } from '../js/watch.js';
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
  globalThis.fetch = async url => url.endsWith('/games/archives') ? reply({ archives:[] }) : reply({ games:url.endsWith('/2026/12') ? [game(4)] : [] });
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

test('Chess.com fetches current month before older months', async () => {
  const now = Date.now; Date.now = () => Date.parse('2027-03-01T00:01:00Z');
  const seenUrls = []; let releaseCurrent, firstStarted;
  const first = new Promise(resolve => { firstStarted = resolve; });
  const gate = new Promise(resolve => { releaseCurrent = resolve; });
  globalThis.fetch = async url => {
    seenUrls.push(url);
    if (url.endsWith('/2027/03')) { firstStarted(); await gate; return reply({ games:[game(1), game(300)] }); }
    if (url.endsWith('/2027/02')) return reply({ games:[] });
    return reply({ archives:[] });
  };
  try {
    const run = syncNow({ source:'chess.com', username:'Alice' });
    await first; assert.equal(seenUrls.length, 1); releaseCurrent();
    const res = await run;
    assert.equal(res.added, 1);
    assert.deepEqual(seenUrls.slice(0, 2).map(u => u.slice(-7)), ['2027/03', '2027/02']);
  } finally { releaseCurrent(); Date.now = now; }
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


test('a failed archive index preserves current games and reports a partial check', async () => {
  const originalNow = Date.now; Date.now = () => Date.parse('2027-02-15T12:00:00Z');
  const current = game(81); current.end_time = Date.now() / 1000;
  globalThis.fetch = async url => url.endsWith('/games/archives') ? { ok:false, status:503 } : reply({ games:[current] });
  try {
    const result = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(result.added, 1);
    assert.match(result.errors[0].message, /games could not be checked/);
    assert.ok(await db.get(meta(parseGame(current.pgn), 'chess.com').id));
  } finally { Date.now = originalNow; }
});

test('malformed successful archive is reported as a failure', async () => {
  globalThis.fetch = async url => url.endsWith('/games/archives') ? reply({ archives:[] }) : reply({ unexpected:true });
  const result = await syncNow({ source:'chess.com', username:'Alice' });
  assert.ok(result.errors.length);
  assert.match(result.errors[0].message, /invalid game archive/);
});


test('a standard game without PGN is reported, while variants are excluded', async () => {
  globalThis.fetch = async url => url.endsWith('/games/archives') ? reply({ archives:[] }) : reply({ games:[{ rules:'chess', url:'https://www.chess.com/game/live/999' }, { rules:'chess960' }] });
  const result = await syncNow({ source:'chess.com', username:'Alice' });
  assert.match(result.errors[0].message, /missing its PGN/);
});


test('explicit recovery restores ambiguous seen games but respects known deletions', async () => {
  const old = game(301), removed = game(302), oldId = meta(parseGame(old.pgn), 'chess.com').id, removedId = meta(parseGame(removed.pgn), 'chess.com').id;
  Object.assign(S, { syncOn:false, watchSite:'chess.com', watchUser:'Alice', watchSeen:[oldId, removedId], watchRemoved:[removedId], watchAnalyse:false });
  globalThis.fetch = async url => url.endsWith('/games/archives') ? reply({ archives:[] }) : reply({ games:[old, removed] });
  const result = await syncNow({ source:'chess.com', username:'Alice' });
  assert.equal(result.added, 0); assert.equal(manualSync.recoverable, 1);
  assert.equal(await db.get(oldId), undefined); // cancel leaves data untouched
  assert.equal(await recoverMissing(), 1);
  assert.ok(await db.get(oldId)); assert.equal(await db.get(removedId), undefined);
  assert.equal(await recoverMissing(), 0);
});

test('recovery cannot use a snapshot after the selected player changes', async () => {
  const entry = game(303), id = meta(parseGame(entry.pgn), 'chess.com').id;
  Object.assign(S, { syncOn:false, watchSite:'chess.com', watchUser:'Alice', watchSeen:[id], watchRemoved:[], watchAnalyse:false });
  globalThis.fetch = async url => url.endsWith('/games/archives') ? reply({ archives:[] }) : reply({ games:[entry] });
  await syncNow({ source:'chess.com', username:'Alice' });
  assert.equal(manualSync.recoverable, 1);
  S.manualUser = 'SomeoneElse';
  await assert.rejects(recoverMissing(), /selected account changed/);
  assert.equal(await db.get(id), undefined);
});


test('Chess.com rate limit and access denial remain visible and never report success', async () => {
  for (const status of [429, 403]) {
    globalThis.fetch = async () => ({ ok:false, status });
    const result = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(result.sources.length, 0);
    assert.match(result.errors[0].message, status === 429 ? /slow down/ : /403/);
  }
});

test('partial provider failure still offers explicit recovery of ambiguous games', async () => {
  const item = game(304), id = meta(parseGame(item.pgn), 'chess.com').id;
  Object.assign(S, { syncOn:false, watchSite:'chess.com', watchUser:'Alice', watchSeen:[id], watchRemoved:[], watchAnalyse:false });
  globalThis.fetch = async url => url.endsWith('/games/archives') ? { ok:false, status:503 } : reply({ games:[item] });
  const result = await syncNow({ source:'chess.com', username:'Alice' });
  assert.ok(result.errors.length); assert.equal(manualSync.recoverable, 1);
  assert.equal(await recoverMissing(), 1); assert.ok(await db.get(id));
});

test('rate limiting stops further Chess.com requests', async () => {
  let calls = 0; globalThis.fetch = async () => { calls++; return { ok:false, status:429 }; };
  const result = await syncNow({ source:'chess.com', username:'Alice' });
  assert.equal(calls, 1); assert.match(result.errors[0].message, /slow down/);
});


test('later rate limit retains current-month games and stops further requests', async () => {
  const now = Date.now; Date.now = () => Date.parse('2027-03-01T00:01:00Z');
  const current = game(305); current.end_time = Date.now() / 1000; const calls = [];
  globalThis.fetch = async url => { calls.push(url); return url.endsWith('/2027/03') ? reply({ games:[current] }) : { ok:false, status:429 }; };
  try { const r = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(r.added, 1); assert.match(r.errors[0].message, /slow down/); assert.equal(calls.length, 2);
  } finally { Date.now = now; }
});

test('slow older archive times out promptly but retains the current-month game', async () => {
  const now = Date.now, timeout = globalThis.setTimeout; Date.now = () => Date.parse('2027-03-01T00:01:00Z');
  globalThis.setTimeout = (fn, ms, ...args) => timeout(fn, ms === 5000 ? 10 : ms, ...args);
  const current = game(306); current.end_time = Date.now() / 1000;
  globalThis.fetch = async (url, { signal }) => {
    if (url.endsWith('/2027/03')) return reply({ games:[current] });
    if (url.endsWith('/games/archives')) return reply({ archives:[] });
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  try {
    const result = await syncNow({ source:'chess.com', username:'Alice' });
    assert.equal(result.added, 1); assert.match(result.errors[0].message, /timed out/);
  } finally { Date.now = now; globalThis.setTimeout = timeout; }
});
