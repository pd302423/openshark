// New games on their own: while the app is open it asks chess.com or lichess for the watched player's
// latest games every few minutes, when the app starts and when you come back to it, and adds the new
// ones to the library (and analyses them, if you want). A website can't check while it is closed, so
// games played meanwhile arrive the next time it opens.
import { bus, toast, plural } from './util.js';
import { S, save as saveS, setS, addMe } from './settings.js';
import { parseGame, meta, splitGames } from './pgn.js';
import { db, unpack } from './store.js';
import { analyzer } from './analyzer.js';

const EVERY = 5 * 60e3;          // check every 5 minutes while the app is visible
const AGAIN = 10e3;              // and on return to the app, if the last check is older than this
const LOOK_BACK = 2 * 864e5;     // the sites can be slow to list a finished game, so look 2 days back
const SEEN_MAX = 400;
let timer = null, running = null, lastTry = 0, generation = 0;

const site = () => S.watchSite === 'lichess' ? 'lichess' : 'chess.com';
const ym = t => { const d = new Date(t); return [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, '0')]; };

async function request(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try { return await fetch(url, { ...options, cache: 'no-cache', signal: controller.signal }); }
  finally { clearTimeout(timeout); }
}
async function fetchJson(url) {
  const r = await request(url);
  if (r.status === 404) return null;
  if (r.status === 429) throw new Error('chess.com asked us to slow down');
  if (!r.ok) throw new Error('chess.com answered ' + r.status);
  return r.json();
}
// The player's games that ended after `since`: [{ pgn, url }]
async function recentChessCom(user, since) {
  const u = encodeURIComponent(user.toLowerCase()), months = [], now = Date.now();
  for (let t = since; ; t += 28 * 864e5) { const m = ym(Math.min(t, now)).join('/'); if (!months.includes(m)) months.push(m); if (t >= now) break; }
  const out = [];
  for (const m of months.slice(-3)) {
    const j = await fetchJson('https://api.chess.com/pub/player/' + u + '/games/' + m); if (!j) continue;
    for (const g of j.games || []) if (g.pgn && (g.rules || 'chess') === 'chess' && (!g.end_time || g.end_time * 1000 >= since)) out.push({ pgn: g.pgn, url: g.url });
  }
  return out;
}
async function recentLichess(user, since) {
  const r = await request('https://lichess.org/api/games/user/' + encodeURIComponent(user) + '?clocks=true&opening=true&max=100&since=' + since, { headers: { Accept: 'application/x-chess-pgn' }, cache: 'no-cache' });
  if (r.status === 404) return [];
  if (r.status === 429) throw new Error('lichess asked us to slow down');
  if (!r.ok) throw new Error('lichess answered ' + r.status);
  return splitGames(await r.text()).map(pgn => ({ pgn }));
}

export const watch = {
  init() {
    const discover = () => this.auto().catch(() => {});
    // Firebase delivers the game collection and usernames independently.
    // Either can be the last data needed to identify this player's source.
    bus.on('watch-source', discover);
    // A new device may never have seen the games deleted on another device.
    bus.on('games-removed', ids => {
      S.watchRemoved = [...new Set([...(S.watchRemoved || []), ...ids])].slice(-SEEN_MAX);
      saveS();
    });
    bus.on('settings', k => {
      if (k === 'watchOn' || k === 'watchUser' || k === 'watchSite') {
        generation++; lastTry = 0; this.start(true);
      }
    });
    const resume = () => {
      if (document.hidden) { clearTimeout(timer); return; }
      this.start(true, Math.max(0, lastTry + AGAIN - Date.now()));
    };
    document.addEventListener('visibilitychange', resume);
    addEventListener('pageshow', resume);
    addEventListener('online', () => this.start(true));
    discover();
    this.start(true, 1000);
  },
  // Earlier releases set watchAuto before the first cloud snapshot, even
  // with no games. A disabled, previously selected player stays disabled.
  async auto() {
    if (S.watchOn || S.watchDisabled || S.watchUser || (S.watchAuto && !S.syncOn)) return;
    const me = new Set((S.me || []).map(n => n.toLowerCase())); if (!me.size) return;
    const tally = new Map();   // site|name -> { n, newest }
    for (const r of await db.all()) {
      const source = ['chess.com', 'lichess'].includes(r.src) ? r.src
        : /^https:\/\/(www\.)?chess\.com\//.test(r.url) ? 'chess.com'
        : /^https:\/\/lichess\.org\//.test(r.url) ? 'lichess' : '';
      if (!source) continue;
      for (const p of [r.white, r.black]) if (p && me.has(p.toLowerCase())) {
        const k = source + '|' + p.toLowerCase(), t = tally.get(k) || { n: 0, newest: '' };
        t.n++; if ((r.date || '') > t.newest) t.newest = r.date; tally.set(k, t);
      }
    }
    const best = [...tally].sort((a, b) => b[1].n - a[1].n)[0]; if (!best || S.watchOn || S.watchDisabled || S.watchUser) return;
    const [src, user] = best[0].split('|'), newest = Date.parse(best[1].newest) || 0;
    if (!S.me.some(n => n.toLowerCase() === user)) return;
    this.follow(src, user, Math.max(newest - 864e5, Date.now() - 60 * 864e5));
  },
  start(soon, delay = 0) {
    clearTimeout(timer);
    if (!this.on() || document.hidden || !navigator.onLine) return;
    const next = soon ? delay : Math.max(0, Math.max(S.watchLast || 0, lastTry) + EVERY - Date.now());
    timer = setTimeout(async () => {
      if (document.hidden) return;
      const current = generation;
      await this.check();
      this.start(current !== generation);
    }, next);
  },
  on: () => !!(S.watchOn && /^[\w-]{2,30}$/.test(S.watchUser || '')),
  disable() {
    S.watchDisabled = true;
    setS('watchOn', false);
  },
  follow(src, user, since = Date.now() - LOOK_BACK) {
    src = src === 'lichess' ? 'lichess' : 'chess.com';
    if (!/^[\w-]{2,30}$/.test(user)) return;
    if (S.watchUser.toLowerCase() !== user.toLowerCase() || S.watchSite !== src) {
      Object.assign(S, { watchSince: since, watchSeen: [], watchLast: 0, watchErr: '' });
    }
    Object.assign(S, { watchSite: src, watchUser: user, watchDisabled: false, watchAuto: true });
    setS('watchOn', true);
  },
  async check(manual = false) {
    if (!this.on()) return 0;
    if (!navigator.onLine) { if (manual) throw new Error('You are offline.'); return 0; }
    if (!running) {
      lastTry = Date.now();
      running = this.fetchNew(generation).finally(() => {
        running = null;
        bus.emit('watch', { state: 'idle' });
      });
      bus.emit('watch', { state: 'checking' });
    }
    try { return await running; }
    catch (e) { if (manual) throw e; return 0; }
  },
  async fetchNew(current) {
    const started = Date.now(), src = site(), user = S.watchUser;
    let added = [];
    try {
      const since = Math.min(S.watchSince || started - 864e5, started - LOOK_BACK);   // older than LOOK_BACK only right after auto() or follow()
      const list = src === 'lichess' ? await recentLichess(user, since) : await recentChessCom(user, since);
      const have = await db.ids(), seen = new Set(S.watchSeen || []), removed = new Set(S.watchRemoved), fresh = [];
      if (current !== generation) return 0;
      for (const { pgn, url } of list) {
        let r; try { r = meta(parseGame(pgn), src); } catch (e) { continue; }
        if (url) r.url = url;
        // a game you deleted from the library stays deleted: only games this watcher hasn't seen are added
        if (seen.has(r.id) || removed.has(r.id)) continue;
        seen.add(r.id);
        if (have.has(r.id)) continue;
        have.add(r.id); fresh.push(r);
      }
      if (fresh.length) await db.putMany(fresh);
      added = fresh;
      if (current !== generation) return 0;
      Object.assign(S, { watchSeen: [...seen].slice(-SEEN_MAX), watchSince: started - LOOK_BACK,
        watchLast: started, watchErr: '' });
      saveS();
    } catch (e) {
      if (current !== generation) return 0;
      if (e instanceof TypeError) e = new Error('Could not reach ' + src + '. Check your connection');
      S.watchErr = e.message || 'The check failed'; saveS();
      throw e;
    }
    if (added.length) {
      addMe(user);
      added.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (S.watchAnalyse) for (const r of added) {
        try { const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, S.preset, 0); } catch (e) { /* unreadable */ }
      }
      const one = added[added.length - 1];
      toast(added.length === 1 ? 'New game from ' + src + ': ' + one.white + ' vs ' + one.black + (S.watchAnalyse ? '. Analysing it now.' : '. It’s in your library.')
        : plural(added.length, 'new game') + ' from ' + src + (S.watchAnalyse ? '. Analysing them now.' : '. They’re in your library.'), 6000);
    }
    return added.length;
  },
  get busy() { return !!running; },
};
