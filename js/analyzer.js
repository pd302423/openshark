// Analysis queue: games are analysed a few positions at a time across the engine pool. The game you
// are looking at (higher priority) jumps ahead of a batch, and progress is saved as it goes.
import { engineFor, PRESETS, EXPLORE } from './engine.js';
import { rateK, reviewGame, summary, isDone } from './classify.js';
import { term } from './chessx.js';
import { db, pack } from './store.js';
import { bus } from './util.js';
import { S, save } from './settings.js';

const jobs = [];
let running = false, cur = null;
export const analyzer = {
  // g: an in-memory game ({ id, fens, moves, an, rec? }); higher prio runs first
  add(g, preset, prio = 0) {
    const old = jobs.find(j => j.g.id === g.id);
    if (old) { old.g = g; old.preset = preset; old.prio = Math.max(old.prio, prio); old.gen++; }
    else jobs.push({ g, preset, prio, n: 0, gen: 0 });
    g.depth = preset; g.err = '';
    jobs.sort((a, b) => b.prio - a.prio);
    bus.emit('analysis', { g, state: 'queued' });
    if (!running) loop();
  },
  remove(id) { const i = jobs.findIndex(j => j.g.id === id); if (i >= 0) { const [j] = jobs.splice(i, 1); bus.emit('analysis', { g: j.g, state: 'stopped' }); } },
  clear(filter = () => true) { for (let i = jobs.length - 1; i >= 0; i--) if (filter(jobs[i])) { const [j] = jobs.splice(i, 1); bus.emit('analysis', { g: j.g, state: 'stopped' }); } },
  has: id => jobs.some(j => j.g.id === id),
  queued: () => jobs.length,
  list: () => jobs.slice(),
  busy: () => running,
  current: () => cur,
};

// the next position to analyse: the first one not done and not already being analysed, best job first
function nextPos(flight) {
  for (const j of jobs) for (let i = 0; i < j.g.an.length; i++) if (j.g.an[i] === undefined && !flight.has(j.g.id + '|' + i)) return { j, i };
  return null;
}
function after(j, i) {
  const g = j.g;
  if (g.cls) { if (i > 0 && g.an[i - 1] !== undefined) rateK(g, i - 1); if (i + 1 < g.an.length && g.an[i + 1] !== undefined) rateK(g, i); }
  bus.emit('analysis', { g, state: 'progress', i, n: g.an.length });
  if (++j.n % 8 === 0 && g.rec) { g.rec.an = pack(g.an); g.rec.depth = j.preset; db.put(g.rec, true).catch(() => {}); }
}
async function loop() {
  running = true;
  try { await work(); }
  catch (e) { console.error(e); for (const j of jobs.splice(0)) { j.g.err = 'Analysis stopped: ' + (e.message || e); bus.emit('analysis', { g: j.g, state: 'error', err: j.g.err }); } }
  finally { cur = null; running = false; bus.emit('analysis', { state: 'idle' }); }
}
async function work() {
  const flight = new Map();
  let lastDone = 0;
  while (jobs.length) {
    let pool;
    try { pool = await engineFor('analysis'); }
    catch (e) { for (const j of jobs.splice(0)) { j.g.err = e.message || 'The engine could not be started.'; bus.emit('analysis', { g: j.g, state: 'error', err: j.g.err }); } break; }
    while (flight.size < pool.size) {
      const pick = nextPos(flight); if (!pick) break;
      const { j, i } = pick, g = j.g, key = g.id + '|' + i, gen = j.gen, P = PRESETS[j.preset] || PRESETS.standard;
      if (term(g.fens[i])) { g.an[i] = null; after(j, i); continue; }
      if (!lastDone) lastDone = performance.now();
      flight.set(key, pool.analyse(g.fens[i], P.depth, P.ms, 1).then(r => {
        flight.delete(key);
        const now = performance.now(); timing(pool.spec.id, j.preset, (now - lastDone) / 1000); lastDone = now;
        if (j.gen !== gen || !jobs.includes(j) || g.an[i] !== undefined) return;
        g.an[i] = r; g.engine = pool.idName || pool.name;
        after(j, i);
      }, e => {
        flight.delete(key);
        if (e && e.retry) return; // the engine was swapped in Settings: this position is picked up again
        const k = jobs.indexOf(j); if (k >= 0) jobs.splice(k, 1);
        g.err = (e && e.message) || 'The engine stopped.'; bus.emit('analysis', { g, state: 'error', err: g.err });
      }));
    }
    for (const j of jobs.slice()) if (!j.g.an.includes(undefined)) { jobs.splice(jobs.indexOf(j), 1); await finish(j); }
    cur = jobs[0] || null;
    if (flight.size) await Promise.race(flight.values());
    else if (jobs.length && !nextPos(flight)) break;
  }
}
async function finish(j) {
  const g = j.g;
  reviewGame(g);
  if (g.rec) {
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
    const p = engineFor('analysis').then(e => e.analyse(f, EXPLORE.depth, EXPLORE.ms, 5));
    p.catch(() => EC.delete(k));
    EC.set(k, p);
    if (EC.size > 400) EC.delete(EC.keys().next().value);
  }
  return EC.get(k);
}
export { isDone };
