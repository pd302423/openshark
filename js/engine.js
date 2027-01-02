// UCI engines: Stockfish compiled to WebAssembly (runs in a worker) or any native engine
// run by the local server (npm start) and reached over a WebSocket.
import { S } from './settings.js';
import { bus } from './util.js';

export const PRESETS = {
  quick: { n: 'Quick', depth: 14, ms: 1500, est: 0.5 },
  standard: { n: 'Standard', depth: 18, ms: 4000, est: 1.4 },
  deep: { n: 'Deep', depth: 22, ms: 12000, est: 5 },
};
export const EXPLORE = { depth: 16, ms: 2500 };
const iso = () => !!self.crossOriginIsolated;
const cores = () => navigator.hardwareConcurrency || 4;

class WorkerT {
  constructor(url) {
    this.w = new Worker(url);
    this.w.onmessage = e => this.cb && this.cb(String(e.data));
    this.w.onerror = e => { e.preventDefault && e.preventDefault(); this.err && this.err(new Error('The engine could not be loaded.')); };
  }
  send(c) { this.w.postMessage(c); }
  close() { this.w.terminate(); }
}
class NativeT {
  constructor(id) {
    this.q = []; this.closed = false;
    const u = new URL('api/engine/ws?id=' + encodeURIComponent(id), location.href); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    this.ws = new WebSocket(u);
    this.ws.onopen = () => { if (this.q.length) this.ws.send(this.q.splice(0).join('\n')); };
    this.ws.onmessage = e => { for (const l of String(e.data).split('\n')) if (l && this.cb) this.cb(l); };
    this.ws.onclose = e => this.fail(e.reason && e.code !== 1000 ? 'The engine stopped (' + e.reason + ').' : 'Lost contact with the engine on your computer. Is the local server (npm start) still running?');
  }
  fail(msg) { if (this.closed) return; this.closed = true; try { this.ws.close(); } catch (e) { /* gone */ } this.err && this.err(new Error(msg)); }
  send(c) { if (this.closed) return; if (this.ws.readyState === 1) this.ws.send(c); else this.q.push(c); }
  close() { this.closed = true; try { this.ws.close(); } catch (e) { /* gone */ } }
}

export class Engine {
  constructor(spec, role) { this.spec = spec; this.role = role; this.opts = new Map(); this.jobs = []; this.lis = null; this.ready = null; this.mpv = 0; this.dead = false; }
  get name() { return this.spec.name; }
  load() {
    if (this.ready) return this.ready;
    this.ready = new Promise((res, rej) => {
      let t;
      try { t = this.spec.kind === 'native' ? new NativeT(this.spec.nid) : new WorkerT(this.spec.url); } catch (e) { rej(new Error('The engine could not be started.')); return; }
      this.t = t; let ok = false;
      const to = setTimeout(() => { if (!ok) rej(new Error('The engine took too long to start.')); }, 90000);
      t.err = e => {
        if (!ok) { clearTimeout(to); rej(e); return; }
        this.dead = true; if (this.lis) this.lis('bestmove (none)'); bus.emit('engine-error', { role: this.role, msg: e.message });
      };
      t.cb = l => {
        if (ok) { if (this.lis) this.lis(l); return; }
        if (l.startsWith('id name ')) this.idName = l.slice(8).trim();
        else if (l.startsWith('option name ')) {
          const m = l.match(/^option name (.+?) type (\w+)(?: default (\S*))?(?: min (-?\d+))?(?: max (-?\d+))?/);
          if (m) this.opts.set(m[1], { type: m[2], min: m[4] != null ? +m[4] : null, max: m[5] != null ? +m[5] : null });
        } else if (l === 'uciok') { this.configure(); t.send('isready'); }
        else if (l === 'readyok') { ok = true; clearTimeout(to); res(this); }
      };
      t.send('uci');
    });
    this.ready.catch(() => this.kill());
    return this.ready;
  }
  opt(name, v) {
    const o = this.opts.get(name); if (!o) return;
    if (o.type === 'spin' && typeof v === 'number') v = Math.max(o.min ?? v, Math.min(o.max ?? v, v));
    this.t.send('setoption name ' + name + (v === undefined ? '' : ' value ' + v));
  }
  configure() {
    const n = this.tw || threadsFor(this.spec);
    const touch = globalThis.matchMedia?.('(pointer: coarse)').matches;
    const lowMem = touch && (!navigator.deviceMemory || navigator.deviceMemory <= 4);
    // Live lines share CPUs with game analysis and UI frames: keep them light unless overridden.
    this.threads = Math.max(1, this.role === 'live' && !S.threads
      ? (touch && this.spec.kind === 'web' ? 1 : Math.min(2, Math.ceil(n / 4)))
      : n);
    this.opt('Threads', this.threads);
    // in the browser every engine copy holds its own table, and phones run out of memory well before
    // computers do, so browser engines keep to 256 MB each whatever Settings says (16–32 MB on phones)
    const defHash = this.spec.kind === 'native' ? 256 : touch ? (lowMem ? 16 : 32) : 64;
    const hash = this.hw || S.hash || defHash;
    this.opt('Hash', this.spec.kind === 'native' ? hash : Math.min(256, hash));
    this.opt('UCI_AnalyseMode', 'true');
    this.opt('Contempt', 0);
    this.opt('Analysis Contempt', 'Off');
    this.opt('MultiPV', 2); this.mpv = 2;
  }
  // One search. Resolves at bestmove with { lines: [{ s, pv: [...], depth }], depth, nodes, nps }.
  search(fen, go, mpv, onInfo, ms) {
    return new Promise(res => {
      if (this.dead) { res(null); return; }
      if (mpv !== this.mpv) { this.opt('MultiPV', mpv); this.mpv = mpv; }
      const L = [], st = { depth: 0, nodes: 0, nps: 0 }; let tm = null, full = null;
      this.lis = l => {
        if (l.startsWith('info ') && l.includes(' pv ')) {
          if (/ (lower|upper)bound/.test(l)) return;
          const mp = l.match(/ multipv (\d+)/), i = mp ? +mp[1] - 1 : 0, s = l.match(/ score (cp|mate) (-?\d+)/), d = l.match(/ depth (\d+)/);
          const depth = d ? +d[1] : 0;
          if (s && i < mpv) {
            L[i] = { s: s[1] === 'cp' ? +s[2] : '#' + s[2], pv: l.slice(l.indexOf(' pv ') + 4).trim().split(/\s+/), depth };
            if (mpv > 1 && depth > 0 && L.length >= mpv && L.slice(0, mpv).every(x => x && x.depth === depth))
              full = L.slice(0, mpv).map(x => ({ ...x }));
          }
          const n = l.match(/ nodes (\d+)/), p = l.match(/ nps (\d+)/);
          if (n) st.nodes = +n[1]; if (p) st.nps = +p[1]; if (d && i === 0) st.depth = +d[1];
          if (onInfo) onInfo(L, st);
        } else if (l.startsWith('bestmove')) {
          clearTimeout(tm); this.lis = null; const b = l.split(' ')[1];
          const present = L.filter(Boolean);
          // Avoid mixing MultiPV lines from different depths if the search timed out mid-iteration.
          const mixed = mpv > 1 && present.length > 1 && present.some(x => x.depth !== present[0].depth);
          const lines = mixed ? (full || [present[0]]) : present;
          if (!lines.length && b && b !== '(none)') lines.push({ s: 0, pv: [b], depth: 0 });
          res(Object.assign({ lines }, st));
        }
      };
      this.t.send('position fen ' + fen); this.t.send(go);
      if (ms) tm = setTimeout(() => { if (this.lis) this.t.send('stop'); }, ms);
    });
  }
  // Fixed-depth analysis, queued by priority. Result is [score1, pv1, score2, pv2] as stored with games.
  analyse(fen, depth, ms, prio = 0) {
    return new Promise((res, rej) => { this.jobs.push({ fen, depth, ms, prio, res, rej }); this.jobs.sort((a, b) => b.prio - a.prio); this.pump(); });
  }
  async pump() {
    if (this.running) return; this.running = true;
    while (this.jobs.length) {
      const j = this.jobs.shift();
      try { await this.load(); } catch (e) { j.rej(e); continue; }
      const r = await this.search(j.fen, 'go depth ' + j.depth, 2, null, j.ms);
      if (!r || this.dead) { j.rej(closed(this.killed)); continue; }
      const L = r.lines.map(x => [x.s, x.pv.slice(0, 10).join(' ')]);
      j.res(L.length ? L.flat() : null);
    }
    this.running = false;
  }
  // Analyse a position until a deep search finishes or the position changes; onInfo(lines, stats, fen) gets every update.
  async live(fen, mpv, onInfo) {
    this.want = { fen, mpv, onInfo };
    if (this.liveBusy) { if (this.lis) this.t.send('stop'); return; }
    this.liveBusy = true;
    try { await this.load(); } catch (e) { this.liveBusy = false; this.want = null; throw e; }
    while (this.want && !this.dead) {
      const w = this.want; this.want = null;
      await this.search(w.fen, 'go depth ' + (this.spec.kind === 'native' ? 32 : 26), w.mpv, (L, st) => { if (!this.want) w.onInfo(L, st, w.fen); }, 0);
    }
    this.liveBusy = false;
  }
  liveStop() { this.want = null; if (this.liveBusy && this.lis) this.t.send('stop'); }
  kill() { this.dead = true; this.killed = true; try { this.t && this.t.close(); } catch (e) { /* gone */ } for (const j of this.jobs.splice(0)) j.rej(closed(true)); if (this.lis) this.lis('bestmove (none)'); }
}

// errors from an engine that was closed on purpose (settings changed) say so, so the work can move to the new one
const closed = retry => Object.assign(new Error(retry ? 'The engine was closed.' : 'The engine stopped working.'), { retry: !!retry });
const threadsFor = spec => spec.threads ? (S.threads || Math.max(1, Math.min(cores() - 1, spec.kind === 'native' ? 64 : 8))) : 1;

// Game analysis runs several engines side by side, one thread each. Positions are independent, and extra
// threads barely shorten a fixed-depth search: on an 8-core, 16-thread laptop, 8 single-threaded engines
// analysed a game 4.5 times faster than 4 engines with 3 threads each, with the same results.
// One engine per physical core: with hyper-threading that is half the logical cores, which also leaves the
// other half for the page and the live engine. Settings → Threads, when set, is the number of engines.
const physical = () => { const c = cores(); return c >= 8 ? Math.floor(c / 2) : Math.max(1, c - 1); };
class Pool {
  constructor(spec) {
    // the full-size network is 99 MB in every copy, so it runs as 2 engines sharing the threads
    const full = spec.id === 'web-full', cap = full ? 2 : spec.kind === 'native' ? 64 : 8;
    // Automatic analysis also runs on phones. Limit simultaneous WASM instances (1 on <=4GB phones,
    // max 2 on higher-memory phones/tablets) unless the player explicitly chose a worker count.
    const touch = globalThis.matchMedia?.('(pointer: coarse)').matches;
    const lowMem = touch && (!navigator.deviceMemory || navigator.deviceMemory <= 4);
    // Keep headroom for UI rendering, piece dragging, and live lines instead of saturating every core.
    const auto = touch && spec.kind === 'web' ? (lowMem ? 1 : Math.min(2, physical())) : spec.kind === 'web' ? Math.min(4, physical()) : physical();
    const w = Math.max(1, Math.min(cap, S.threads || auto));
    const defHash = spec.kind === 'native' ? 64 : touch ? (lowMem ? 16 : 24) : 32;
    const t = full ? Math.max(1, Math.floor(threadsFor(spec) / w)) : 1, hash = S.hash ? Math.max(16, Math.round(S.hash / w)) : defHash; // (capped again in configure)
    this.spec = spec; this.q = []; this.busy = new Set(); this.dead = false; this.paused = false;
    this.engines = Array.from({ length: w }, () => Object.assign(new Engine(spec, 'analysis'), { tw: t, hw: hash }));
  }
  get name() { return this.spec.name; }
  get idName() { const e = this.engines.find(x => x.idName); return e && e.idName; }
  get size() { return this.engines.length; }
  setPaused(v) { this.paused = !!v; if (!this.paused) this.pump(); }
  cancelExplore(keepFens = []) {
    const keep = new Set(keepFens);
    for (let i = this.q.length - 1; i >= 0; i--) {
      const j = this.q[i];
      if (j.tag === 'explore' && !keep.has(j.fen)) {
        this.q.splice(i, 1);
        j.res(null);
      }
    }
  }
  analyse(fen, depth, ms, prio = 0, tag = '') {
    return new Promise((res, rej) => { this.q.push({ fen, depth, ms, prio, tag, res, rej }); this.q.sort((a, b) => b.prio - a.prio); this.pump(); });
  }
  pump() {
    if (this.paused) return;
    for (const e of this.engines) {
      if (!this.q.length) return;
      if (e.dead || this.busy.has(e)) continue;
      const j = this.q.shift(); this.busy.add(e);
      e.analyse(j.fen, j.depth, j.ms, j.prio).then(j.res, j.rej).finally(() => { this.busy.delete(e); this.pump(); });
    }
    if (this.engines.every(e => e.dead)) { this.dead = true; for (const j of this.q.splice(0)) j.rej(closed(this.engines.some(e => e.killed))); }
  }
  kill() { this.dead = true; for (const e of this.engines) e.kill(); for (const j of this.q.splice(0)) j.rej(closed(true)); }
}

let specs = null, local = false;
// true when the page comes from the local server (npm start), which can run native engines
export const hasLocalServer = () => local;
export async function listEngines(force) {
  if (specs && !force) return specs;
  const out = [{ id: 'web-lite', name: 'Stockfish 19 Lite', note: 'In this browser, ' + (iso() ? 'multi-threaded' : 'single-threaded'), kind: 'web', url: iso() ? 'engine/stockfish-19-lite.js' : 'engine/stockfish-19-lite-single.js', threads: iso() }];
  let api = null, full = false;
  // the local server only ever runs on this computer, so a hosted copy does not ask (and log a 404)
  if (/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) { try { const r = await fetch('api/engines'); if (r.ok && /json/.test(r.headers.get('content-type') || '')) api = await r.json(); } catch (e) { /* no local server */ } }
  local = !!api;
  if (api) full = !!api.webFull;
  else if (iso()) { try { full = (await fetch('engine/web-full/stockfish-19.js', { method: 'HEAD' })).ok; } catch (e) { /* not installed */ } }
  if (full && iso()) out.push({ id: 'web-full', name: 'Stockfish 19 Full', note: 'In this browser, full-size network (99 MB)', kind: 'web', url: 'engine/web-full/stockfish-19.js', threads: true });
  for (const e of (api && api.engines) || []) out.push({ id: 'native:' + e.id, nid: e.id, name: e.name, note: 'On your computer · ' + e.from, kind: 'native', threads: true });
  specs = out; return out;
}
const inst = { analysis: null, live: null };
export async function engineFor(role) {
  const list = await listEngines();
  const spec = list.find(e => e.id === S.engine) || list[0];
  const cur = inst[role];
  if (cur && cur.spec.id === spec.id && !cur.dead) return cur;
  if (cur) cur.kill();
  return (inst[role] = role === 'analysis' ? new Pool(spec) : new Engine(spec, role));
}
export function engineNow(role) { return inst[role]; }
export function resetEngines() { for (const k in inst) { if (inst[k]) inst[k].kill(); inst[k] = null; } bus.emit('engines-reset'); }
// seconds per position measured on this computer for an engine and preset, or the estimate
export function perPos(id, preset) { const t = S.timing[id + '|' + preset]; return t && t[1] >= 5 ? t[0] / t[1] : null; }
