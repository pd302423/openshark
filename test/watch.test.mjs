import test from 'node:test';
import assert from 'node:assert/strict';
import chess from 'chess.js';
import { watch } from '../js/watch.js';
import { S, DEF } from '../js/settings.js';
import { db } from '../js/store.js';
import { parseGame, meta } from '../js/pgn.js';
import { bus } from '../js/util.js';
import { analyzer } from '../js/analyzer.js';

const windowEvents = new EventTarget();
globalThis.addEventListener = windowEvents.addEventListener.bind(windowEvents);
globalThis.document = Object.assign(new EventTarget(), { hidden: false, querySelector: () => null });
globalThis.Chess = chess.Chess;
globalThis.matchMedia = query => ({ matches: query === '(pointer: coarse)' });
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true } });
const { take, sync, COARSE, mergeGame } = await import('../js/sync.js');
const analysed = [];
analyzer.add = g => analysed.push(g.id);
const today = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
function game(n) {
  const url = 'https://www.chess.com/game/live/' + n;
  const pgn = '[Link "' + url + '"]\n[Date "' + today + '"]\n[White "Alice"]\n[Black "Bob"]\n\n1.e4 e5 1-0';
  return { url, pgn, end_time: Math.floor(Date.now() / 1000) };
}
const record = n => meta(parseGame(game(n).pgn), 'chess.com');
const doc = (n, del = false) => ({
  id: record(n).id,
  data: () => ({ u: { toMillis: () => n }, del, j: JSON.stringify(record(n)) }),
});
const idle = () => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { off(); reject(new Error('No check ran')); }, 2000);
  const off = bus.on('watch', e => {
    if (e.state === 'idle') { off(); clearTimeout(timer); resolve(); }
  });
});
const reply = games => ({ ok: true, status: 200, json: async () => ({ games }) });
const tick = () => new Promise(r => setImmediate(r));
watch.init();
test.after(() => watch.disable());

test('a signed-in phone recovers an empty first setup, imports and queues its own game', async () => {
  assert.equal(COARSE, true);
  Object.assign(S, { watchAuto: true, syncOn: true });
  const calls = [];
  globalThis.fetch = async url => { calls.push(url); return reply([game(101), game(102), game(103), game(103)]); };
  await take([doc(101), doc(102, true)], { first: true, quiet: true });
  assert.equal(watch.on(), false);
  const checked = idle();
  S.me = ['ALICE'];
  bus.emit('watch-source');
  await checked;
  assert.equal(S.watchUser, 'alice');
  assert.equal(S.watchSite, 'chess.com');
  assert.ok(calls.length && calls.every(url => url.startsWith('https://api.chess.com/pub/player/alice/games/')));
  assert.equal(await db.count(), 2);
  assert.equal(await db.get(record(102).id), undefined);
  assert.deepEqual(analysed, [record(103).id]);
  assert.equal(sync.pending, 1);
  assert.deepEqual((await db.blob('sync:out')).put, [record(103).id]);
  assert.equal(await watch.check(true), 0);
  assert.equal(analysed.length, 1);
});

test('usernames arriving first also work, including a PGN with a Chess.com link', async () => {
  watch.disable();
  await db.applyRemote([], [...await db.ids()]);
  Object.assign(S, structuredClone(DEF), { me: ['alice'], syncOn: true, watchAuto: true, watchAnalyse: false });
  await watch.auto();
  assert.equal(watch.on(), false);
  const checked = idle();
  globalThis.fetch = async () => reply([game(105)]);
  const r = { ...record(104), src: 'pgn' };
  await take([{ id: r.id, data: () => ({ u: { toMillis: () => 1 }, j: JSON.stringify(r) }) }], { quiet: true });
  await checked;
  assert.equal(watch.on(), true);
  assert.ok(await db.get(record(105).id));
  assert.equal(analysed.length, 1);
});

test('checks pause when hidden, resume after reconnecting, and share overlapping requests', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply([game(106)]); };
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  windowEvents.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(calls, 0);
  document.hidden = false;
  navigator.onLine = false;
  document.dispatchEvent(new Event('visibilitychange'));
  await assert.rejects(watch.check(true), /offline/);
  navigator.onLine = true;
  const checked = idle();
  windowEvents.dispatchEvent(new Event('online'));
  await checked;
  const count = calls;
  assert.ok(count > 0);
  assert.ok(await db.get(record(106).id));
  globalThis.fetch = async () => { calls++; return reply([game(107)]); };
  assert.deepEqual(await Promise.all([watch.check(), watch.check(true)]), [1, 1]);
  assert.equal(calls, 2 * count);
  globalThis.fetch = async () => ({ status: 429 });
  await assert.rejects(watch.check(true), /slow down/);
  assert.match(S.watchErr, /slow down/);
  globalThis.fetch = async () => reply([]);
  await watch.check();
  assert.equal(S.watchErr, '');
});

test('turning checks off cancels stale imports and later snapshots respect the opt-out', async () => {
  let release;
  const response = new Promise(resolve => { release = resolve; });
  globalThis.fetch = () => response;
  const running = watch.check(true);
  watch.disable();
  release(reply([game(108)]));
  assert.equal(await running, 0);
  assert.equal(await db.get(record(108).id), undefined);
  S.watchUser = '';
  await watch.auto();
  assert.equal(watch.on(), false);
  S.watchDisabled = false;
  S.watchUser = 'alice';
  await watch.auto();
  assert.equal(watch.on(), false);
});

test('a bare mobile import cannot replace a finished analysis on another device', () => {
  const bare = { ...record(109), u: 200, targetDepth: 'deep' };
  const done = { ...record(109), u: 100, an: [[10, 'e2e4']], sum: { v: 2 }, analysedAt: 90, depth: 'quick' };
  for (const merged of [mergeGame(bare, done), mergeGame(done, bare)]) {
    assert.equal(merged.u, 200);
    assert.deepEqual(merged.an, done.an);
    assert.equal(merged.depth, 'quick');
    assert.equal(merged.targetDepth, undefined);
  }
});
