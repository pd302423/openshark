import test from 'node:test';
import assert from 'node:assert/strict';
import chess from 'chess.js';
import { parseGame, meta } from '../js/pgn.js';
import { reviewGame } from '../js/classify.js';
import { db, unpack } from '../js/store.js';
import { bus } from '../js/util.js';
import { S } from '../js/settings.js';
import { analyzer } from '../js/analyzer.js';
import { engineFor, PRESETS } from '../js/engine.js';

globalThis.Chess = chess.Chess;
globalThis.self = { crossOriginIsolated: false };
globalThis.location = { hostname: 'example.test' };
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 1 } });
S.threads = 1;
const pgn = '1.e4 e5 2.Nc3 Bc5 3.Nf3 Nc6 4.Nxe5 Nxe5 5.d4 Bd6 6.dxe5 Bxe5 *';
const pool = await engineFor('analysis');
const quick = PRESETS.quick.depth, standard = PRESETS.standard.depth;
function open(record = meta(parseGame(pgn))) {
  const g = parseGame(record.pgn);
  g.rec = record;
  g.an = unpack(record.an, g.fens.length);
  g.depth = record.targetDepth || record.depth;
  reviewGame(g);
  return g;
}
function run(g, onProgress = () => {}) {
  return new Promise(resolve => {
    const off = bus.on('analysis', ev => {
      if (ev.state === 'progress') onProgress(ev);
      if (ev.state === 'idle') { off(); resolve(); }
    });
    analyzer.add(g, 'standard', 1);
  });
}

test('an interrupted Quick checkpoint resumes and upgrades every position to Standard', async () => {
  const g = open(), calls = [];
  pool.analyse = async (fen, depth) => { calls.push(depth); return [depth, '']; };
  await run(g, ({ i }) => { if (i === 7) analyzer.remove(g.id); });
  const r = await db.get(g.id);
  assert.equal(r.depth, 'quick');
  assert.equal(r.targetDepth, 'standard');
  assert.equal(r.an.filter(Boolean).length, 8);
  await run(open(r));
  const done = await db.get(g.id);
  assert.deepEqual(calls, [...g.fens.map(() => quick), ...g.fens.map(() => standard)]);
  assert.equal(done.depth, 'standard');
  assert.equal(done.targetDepth, undefined);
  assert.ok(done.an.every(a => a[0] === standard));
});

test('stopping or failing during refinement restores the complete Quick report', async () => {
  for (const failure of [false, true]) {
    const g = open();
    pool.analyse = async (fen, depth) => {
      if (failure && depth === standard && fen === g.fens[4]) throw new Error('test interruption');
      return [depth, ''];
    };
    await run(g, ({ i }) => { if (!failure && g.refining && i === 4) analyzer.remove(g.id); });
    assert.equal(g.refining, false);
    assert.equal(g.depth, 'quick');
    assert.equal(!!g.err, failure);
    assert.ok(g.an.every(a => a[0] === quick));
    const r = await db.get(g.id);
    assert.equal(r.depth, 'quick');
    assert.ok(r.an.every(a => a[0] === quick));
  }
});

test('recalculating stats cannot overwrite a newer analysis or resurrect a deletion', async () => {
  const r = { ...meta(parseGame(pgn)), sum: { v: 1 }, analysedAt: 123, u: 456 };
  await db.applyRemote([r]);
  assert.equal(await db.updateSummary(r, { v: 2 }, 'Fork', 'C46'), true);
  assert.equal((await db.get(r.id)).u, 456);
  await db.applyRemote([{ ...r, analysedAt: 789 }]);
  assert.equal(await db.updateSummary(r, { v: 2 }), false);
  await db.del(r.id);
  assert.equal(await db.updateSummary(r, { v: 2 }), false);
  assert.equal(await db.get(r.id), undefined);
});

test('a null engine result on a non-terminal position errors instead of saving a draw', async () => {
  const g = open();
  pool.analyse = async () => null;
  await run(g);
  assert.match(g.err, /no analysis/i);
  assert.ok(g.an.every(a => a === undefined));
});

test('Engine.search avoids mixing MultiPV lines from different depths on timeout', async () => {
  const { Engine } = await import('../js/engine.js');
  const e = new Engine({ id: 'mock', name: 'Mock', kind: 'web' }, 'analysis');
  e.dead = false; e.mpv = 2;
  e.t = { send() {} };
  const p = e.search('startpos', 'go depth 18', 2, null, 0);
  e.lis('info depth 16 multipv 1 score cp 40 pv e2e4');
  e.lis('info depth 16 multipv 2 score cp 10 pv d2d4');
  e.lis('info depth 17 multipv 1 score cp -10 pv e2e4');
  e.lis('bestmove e2e4');
  const r = await p;
  assert.deepEqual(r.lines.map(l => [l.depth, l.s]), [[16, 40], [16, 10]]);
});

test('pool pauses dispatch during drag and drops stale queued explore searches', async () => {
  const prevPoolAnalyse = pool.analyse;
  delete pool.analyse;
  pool.q.length = 0;
  pool.busy.clear();
  pool.dead = false;
  pool.engines.forEach(e => { e.dead = false; });
  let started = 0;
  const orig = pool.engines[0].analyse;
  pool.engines[0].analyse = fen => new Promise(res => {
    started++;
    setTimeout(() => res([10, fen]), 15);
  });
  pool.setPaused(true);
  const stale = pool.analyse('fen-stale', 16, 2000, 5, 'explore');
  const keep = pool.analyse('fen-keep', 16, 2000, 5, 'explore');
  assert.equal(started, 0);
  pool.cancelExplore(['fen-keep']);
  assert.equal(await stale, null);
  pool.setPaused(false);
  assert.deepEqual(await keep, [10, 'fen-keep']);
  assert.equal(started, 1);
  pool.engines[0].analyse = orig;
  pool.analyse = prevPoolAnalyse;
});
