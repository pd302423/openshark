import test from 'node:test';
import assert from 'node:assert/strict';
import { boundedBackoff, guardedMail, singleFlightCooldown } from '../js/request-guard.js';
import { validSyncUsernames } from '../js/sync-limits.js';

function memoryStorage() {
  const values = new Map();
  return { getItem: k => values.get(k) || null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
}

test('mail requests share an in-flight send and enforce a per-kind cooldown', async () => {
  let now = 1_000, calls = 0, release;
  const storage = memoryStorage();
  const send = () => { calls++; return new Promise(resolve => { release = resolve; }); };
  const a = guardedMail('test-verify', send, { now: () => now, storage });
  const b = guardedMail('test-verify', send, { now: () => now, storage });
  assert.strictEqual(a, b);
  await Promise.resolve();
  assert.equal(calls, 1);
  release('sent');
  assert.equal(await a, 'sent');
  await assert.rejects(guardedMail('test-verify', send, { now: () => now, storage }), /wait 60 seconds/);
  now += 60_000;
  const next = guardedMail('test-verify', async () => { calls++; return 'again'; }, { now: () => now, storage });
  assert.equal(await next, 'again');
  assert.equal(calls, 2);
});

test('failed mail sends get a short retry delay and do not silently retry', async () => {
  let now = 2_000, calls = 0;
  const storage = memoryStorage();
  await assert.rejects(guardedMail('test-reset', async () => { calls++; throw Error('offline'); }, { now: () => now, storage }), /offline/);
  await assert.rejects(guardedMail('test-reset', async () => { calls++; }, { now: () => now, storage }), /wait 5 seconds/);
  assert.equal(calls, 1);
  now += 5_000;
  await guardedMail('test-reset', async () => { calls++; }, { now: () => now, storage });
  assert.equal(calls, 2);
});

test('full checks share one request, cool down success, and back off after failure', async () => {
  let now = 10_000, calls = 0, release;
  const run = singleFlightCooldown({ cooldown: 10_000, retryDelay: n => boundedBackoff(n, { base: 5_000, cap: 20_000 }), now: () => now });
  const a = run(() => { calls++; return new Promise(resolve => { release = resolve; }); });
  const b = run(() => { calls++; });
  assert.strictEqual(a, b);
  await Promise.resolve();
  assert.equal(calls, 1);
  release('done');
  assert.equal(await a, 'done');
  await assert.rejects(run(() => { calls++; }), /wait 10 seconds/);
  now += 10_000;
  await assert.rejects(run(() => { calls++; throw Error('offline'); }), /offline/);
  await assert.rejects(run(() => { calls++; }), /wait 5 seconds/);
  assert.equal(calls, 2);
  now += 5_000;
  assert.equal(await run(() => { calls++; return 'recovered'; }), 'recovered');
  assert.equal(boundedBackoff(20), 300_000);
});

test('cloud username limits match the Firestore prefs shape without changing local data', () => {
  assert.equal(validSyncUsernames([]), true);
  assert.equal(validSyncUsernames(Array.from({ length:20 }, (_, i) => 'player' + i)), true);
  assert.equal(validSyncUsernames(['x'.repeat(128)]), true);
  assert.equal(validSyncUsernames(Array.from({ length:21 }, (_, i) => 'player' + i)), false);
  assert.equal(validSyncUsernames(['x'.repeat(129)]), false);
  assert.equal(validSyncUsernames(['']), true);
});
