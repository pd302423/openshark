// Analysis queue: games are analysed a few positions at a time across the engine pool. The game you
// are looking at (higher priority) jumps ahead of a batch, and progress is saved as it goes.
// That game also gets a quick report first: every position at Quick depth, which takes seconds, then the
// whole game again at the depth asked for, upgrading the report as it goes (g.refining while it does).
import { engineFor, engineNow, PRESETS, EXPLORE } from './engine.js';
import { rateK, reviewGame, summary, isDone } from './classify.js';
import { term } from './chessx.js';
import { db, pack } from './store.js';
import { bus } from './util.js';
import { S, save } from './settings.js';

const jobs = [];
let running = false, cur = null, held = false, dragging = false, holdTimer = null, resumeWake = null;
function applyHold() {
  const on = dragging || held;
  const pool = engineNow('analysis');
  if (pool?.setPaused) pool.setPaused(dragging);
  if (!on && resumeWake) { const w = resumeWake; resumeWake = null; w(); }
}
export const analyzer = {
  // Yield CPU while the user drags a piece or immediately after dropping/stepping.
  setDrag(on) {
    dragging = !!on;
    if (!dragging) this.hold(350);
    else applyHold();
  },
  hold(ms = 400) {
    held = true;
    clearTimeout(holdTimer);
    applyHold();
    holdTimer = setTimeout(() => { held = false; holdTimer = null; applyHold(); }, ms);
  },
  cancelExplore(keepFens = []) {
    const pool = engineNow('analysis');
    if (pool?.cancelExplore) pool.cancelExplore(keepFens);
  },
  // g: an in-memory game ({ id, fens, moves, an, rec? }); higher prio runs first
  add(g, preset, prio = 0, o = {}) {
    const old = jobs.find(j => j.g.id === g.id);
    if (old?.original) restore(old);
    const previous = g.passDepth || g.rec?.depth || g.depth;
    const complete = isDone(g);
    const empty = g.an.every(a => a === undefined);
    // A checkpoint describes the pass that produced it, not the user's
    // eventual target. Finish a partial Quick pass before refining it.
    const quick = !complete && prio > 0 && preset !== 'quick' && (empty || previous === 'quick');
    const pass = quick ? 'quick' : preset;
    if (!complete && !empty && previous !== pass && g.rec) {
      g.an = g.an.map(a => a === null ? null : undefined);
      if (g.cls) reviewGame(g);
    }
    const job = old || { gen: 0, prio };
    Object.assign(job, { g, preset, prio: Math.max(job.prio, prio), n: 0,
      gen: job.gen + 1, quick, redo: null, original: null });
    if (!old) jobs.push(job);
    g.depth = preset; g.passDepth = pass; g.err = ''; g.refining = false;
    if (complete && (o.redo || (previous && previous !== preset))) beginRedo(job, previous);
    jobs.sort((a, b) => b.prio - a.prio);
    bus.emit('analysis', { g, state: 'queued' });
    if (!running) loop();
  },
  remove(id) { const i = jobs.findIndex(j => j.g.id === id); if (i >= 0) { const [j] = jobs.splice(i, 1); restore(j); bus.emit('analysis', { g: j.g, state: 'stopped' }); } },
  clear(filter = () => true) { for (let i = jobs.length - 1; i >= 0; i--) if (filter(jobs[i])) { const [j] = jobs.splice(i, 1); restore(j); bus.emit('analysis', { g: j.g, state: 'stopped' }); } },
  // while a quick report is being refined: [positions refined, positions to refine]
  refined: id => { const j = jobs.find(x => x.g.id === id); return j && j.redo ? [j.redoN - j.redo.size, j.redoN] : null; },
  has: id => jobs.some(j => j.g.id === id),
  queued: () => jobs.length,
  list: () => jobs.slice(),
  busy: () => running,
  current: () => cur,
};

function beginRedo(j, previous) {
  const g = j.g;
  j.original = { an: g.an.slice(), depth: previous, engine: g.engine };
  j.redo = new Set(g.an.map((a, i) => a === null ? -1 : i).filter(i => i >= 0));
  j.redoN = j.redo.size;
  g.refining = true;
}

// Stopping or failing halfway through refinement must leave a consistent
// report in memory, just as reopening the last complete saved report does.
function restore(j) {
  const g = j.g;
  if (j.original) {
    Object.assign(g, j.original);
    g.passDepth = g.depth;
    reviewGame(g);
  }
  g.refining = false;
}

// the next position to analyse: the first one not done and not already being analysed, best job first
function nextPos(flight) {
  for (const j of jobs) {
    if (j.redo) { for (const i of j.redo) if (!flight.has(j.g.id + '|' + i)) return { j, i }; continue; }
    for (let i = 0; i < j.g.an.length; i++) if (j.g.an[i] === undefined && !flight.has(j.g.id + '|' + i)) return { j, i };
  }
  return null;
}
const left = j => j.redo ? j.redo.size : j.g.an.includes(undefined) ? 1 : 0;
function after(j, i) {
  const g = j.g;
  if (g.cls) { if (i > 0 && g.an[i - 1] !== undefined) rateK(g, i - 1); if (i + 1 < g.an.length && g.an[i + 1] !== undefined) rateK(g, i); }
  // partial progress is kept every few positions (not while refining: the quick report is already kept whole)
  if (!j.redo && ++j.n % 8 === 0 && g.rec && !isDone(g)) {
    Object.assign(g.rec, { an: pack(g.an), depth: g.passDepth, targetDepth: j.preset });
    db.put(g.rec, true).catch(() => {});
  }
  bus.emit('analysis', { g, state: 'progress', i, n: g.an.length });
}
async function loop() {
  running = true;
  try { await work(); }
  catch (e) { console.error(e); for (const j of jobs.splice(0)) { restore(j); j.g.err = 'Analysis stopped: ' + (e.message || e); bus.emit('analysis', { g: j.g, state: 'error', err: j.g.err }); } }
  finally { cur = null; running = false; bus.emit('analysis', { state: 'idle' }); }
}
async function work() {
  const flight = new Map();
  let lastDone = 0;
  while (jobs.length) {
    let pool;
    try { pool = await engineFor('analysis'); }
    catch (e) { for (const j of jobs.splice(0)) { restore(j); j.g.err = e.message || 'The engine could not be started.'; bus.emit('analysis', { g: j.g, state: 'error', err: j.g.err }); } break; }
    while (!dragging && flight.size < (held ? Math.max(1, pool.size >> 1) : pool.size)) {
      const pick = nextPos(flight); if (!pick) break;
      const { j, i } = pick, g = j.g, key = g.id + '|' + i, gen = j.gen, depth = j.quick ? 'quick' : j.preset, P = PRESETS[depth] || PRESETS.standard;
      if (term(g.fens[i])) { g.an[i] = null; if (j.redo) j.redo.delete(i); after(j, i); continue; }
      if (!lastDone) lastDone = performance.now();
      flight.set(key, pool.analyse(g.fens[i], P.depth, P.ms, 1).then(r => {
        flight.delete(key);
        const now = performance.now(); timing(pool.spec.id, depth, (now - lastDone) / 1000); lastDone = now;
        if (j.gen !== gen || !jobs.includes(j) || (j.redo ? !j.redo.has(i) : g.an[i] !== undefined)) return;
        if (!r && !term(g.fens[i])) {
          const k = jobs.indexOf(j); if (k >= 0) jobs.splice(k, 1);
          restore(j);
          g.err = 'The engine returned no analysis for a position.';
          bus.emit('analysis', { g, state: 'error', err: g.err });
          return;
        }
        if (j.redo) j.redo.delete(i);
        g.an[i] = r; g.engine = pool.idName || pool.name;
        after(j, i);
      }, e => {
        flight.delete(key);
        if (j.gen !== gen || !jobs.includes(j)) return;
        if (e && e.retry) return; // the engine was swapped in Settings: this position is picked up again
        const k = jobs.indexOf(j); if (k >= 0) jobs.splice(k, 1);
        restore(j);
        g.err = (e && e.message) || 'The engine stopped.'; bus.emit('analysis', { g, state: 'error', err: g.err });
      }));
    }
    for (const j of jobs.slice()) {
      if (!jobs.includes(j) || left(j)) continue;
      if (j.quick) { await quickDone(j); continue; }
      jobs.splice(jobs.indexOf(j), 1); await finish(j);
    }
    cur = jobs[0] || null;
    if (flight.size) await Promise.race(flight.values());
    else if (dragging || held) await new Promise(res => { resumeWake = res; });
    else if (jobs.length && !nextPos(flight)) break;
  }
}
// the quick pass is complete: show and keep that report, then go through the game again at full depth
async function quickDone(j) {
  const g = j.g, gen = j.gen;
  reviewGame(g);
  if (g.rec) { delete g.rec.targetDepth; Object.assign(g.rec, { an: pack(g.an), depth: 'quick', engine: g.engine || '', analysedAt: Date.now(), sum: summary(g) }); await db.put(g.rec).catch(() => {}); }
  if (j.gen !== gen || !jobs.includes(j)) return;
  j.quick = false; j.n = 0;
  beginRedo(j, 'quick');
  bus.emit('analysis', { g, state: 'quick' });
}
async function finish(j) {
  const g = j.g;
  g.refining = false; g.passDepth = j.preset;
  reviewGame(g);
  if (g.rec) {
    delete g.rec.targetDepth;
    Object.assign(g.rec, { an: pack(g.an), depth: j.preset, engine: g.engine || '', analysedAt: Date.now(), sum: summary(g) });
    // the review is done either way; only keeping it can fail (storage full or blocked)
    try { await db.put(g.rec); } catch (e) { bus.emit('engine-error', { msg: 'The analysis could not be saved: ' + (e.message || e) + '. Free some space or export your library.' }); }
  }
  bus.emit('analysis', { g, state: 'done' });
}
let tSave = 0;
function timing(id, preset, sec) {
  const k = id + '|' + preset, t = S.timing[k] || [0, 0];
  if (t[1] >= 200) { t[0] *= 0.5; t[1] *= 0.5; }
  t[0] += sec; t[1]++; S.timing[k] = t;
  if (Date.now() - tSave > 5000) { tSave = Date.now(); save(); }
}

// Engine results for positions reached while exploring, with the same settings before and after a move.
const EC = new Map();
export function evx(f) {
  if (term(f)) return Promise.resolve(null);
  const k = S.engine + '|' + f;
  if (!EC.has(k)) {
    const p = engineFor('analysis').then(e => e.analyse(f, EXPLORE.depth, EXPLORE.ms, 5, 'explore')).then(res => {
      if (res == null && !term(f)) EC.delete(k); // cancelled stale explore job — allow future retry
      return res;
    });
    p.catch(() => EC.delete(k));
    EC.set(k, p);
    if (EC.size > 400) EC.delete(EC.keys().next().value);
  }
  return EC.get(k);
}
// results already known for a position (a saved practice game), so they need no new search
export function seedEvx(f, a) { if (a && !term(f)) EC.set(S.engine + '|' + f, Promise.resolve(a)); }
export { isDone };
