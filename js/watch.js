// New games on their own: while the app is open it asks chess.com or lichess for the watched player's
// latest games every few minutes, when the app starts and when you come back to it, and adds the new
// ones to the library (and analyses them, if you want). A website can't check while it is closed, so
// games played meanwhile arrive the next time it opens.
import { bus, toast, plural } from './util.js';
import { S, save as saveS, setS, addMe } from './settings.js';
import { parseGame, meta, splitGames } from './pgn.js';
import { db, unpack } from './store.js';
import { analyzer } from './analyzer.js';
import { sync } from './sync.js';

const EVERY = 5 * 60e3;          // check every 5 minutes while the app is visible
const AGAIN = 90e3;              // and on return to the app, if the last check is older than this
const LOOK_BACK = 2 * 864e5;     // the sites can be slow to list a finished game, so look 2 days back
const SEEN_MAX = 400;
let timer = null, running = false, lastTry = 0;

const site = () => S.watchSite === 'lichess' ? 'lichess' : 'chess.com';
const quietSet = (k, v) => { S[k] = v; saveS(); };   // without a 'settings' event: that would restart the timer
const ym = t => { const d = new Date(t); return [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, '0')]; };

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'no-cache' });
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
  const r = await fetch('https://lichess.org/api/games/user/' + encodeURIComponent(user) + '?clocks=true&opening=true&max=100&since=' + since, { headers: { Accept: 'application/x-chess-pgn' }, cache: 'no-cache' });
  if (r.status === 404) return [];
  if (r.status === 429) throw new Error('lichess asked us to slow down');
  if (!r.ok) throw new Error('lichess answered ' + r.status);
  return splitGames(await r.text()).map(pgn => ({ pgn }));
}

export const watch = {
  init() {
    bus.on('settings', k => { if (k === 'watchOn' || k === 'watchUser' || k === 'watchSite') this.start(true); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (S.watchLast || 0) > AGAIN) this.start(true); });
    addEventListener('online', () => this.start(true));
    this.auto().catch(() => {});
    this.start(true, 3000);
  },
  // Libraries imported before this watcher existed: follow your own account on the site most of your
  // games come from, and pick up everything since your newest game there. Done once; turning it off sticks.
  async auto() {
    if (S.watchAuto || S.watchOn) return;
    quietSet('watchAuto', true);
    const me = new Set((S.me || []).map(n => n.toLowerCase())); if (!me.size) return;
    const tally = new Map();   // site|name -> { n, newest }
    for (const r of await db.all()) {
      if (r.src !== 'chess.com' && r.src !== 'lichess') continue;
      for (const p of [r.white, r.black]) if (p && me.has(p.toLowerCase())) {
        const k = r.src + '|' + p, t = tally.get(k) || { n: 0, newest: '' };
        t.n++; if ((r.date || '') > t.newest) t.newest = r.date; tally.set(k, t);
      }
    }
    const best = [...tally].sort((a, b) => b[1].n - a[1].n)[0]; if (!best || S.watchOn) return;
    const [src, user] = best[0].split('|'), newest = Date.parse(best[1].newest) || 0;
    quietSet('watchSite', src); quietSet('watchUser', user); quietSet('watchSeen', []);
    quietSet('watchSince', Math.max(newest - 864e5, Date.now() - 60 * 864e5));
    setS('watchOn', true);
  },
  // (Re)start the timer; with `soon`, check after `delay` ms first.
  start(soon, delay = 0) {
    clearTimeout(timer); timer = null;
    if (!this.on()) return;
    const next = soon ? delay : Math.max(0, Math.max(S.watchLast || 0, lastTry) + EVERY - Date.now());
    timer = setTimeout(async () => { if (!document.hidden) await this.check(); this.start(false); if (document.hidden) clearTimeout(timer); }, next);
  },
  on: () => !!(S.watchOn && /^[\w-]{2,30}$/.test(S.watchUser || '')),
  // Turn watching on for a player. Games from the last two days are picked up straight away.
  follow(src, user) {
    src = src === 'lichess' ? 'lichess' : 'chess.com';
    if (S.watchUser !== user || S.watchSite !== src || !S.watchOn) { quietSet('watchSince', Date.now() - 864e5); quietSet('watchSeen', []); }
    quietSet('watchSite', src); quietSet('watchUser', user); setS('watchOn', true);
  },
  // Returns the number of games added, or throws on a network error when asked by the user.
  async check(manual = false) {
    if (!this.on() || running) return 0;
    if (!navigator.onLine) { if (manual) throw new Error('You are offline.'); return 0; }
    running = true; lastTry = Date.now(); bus.emit('watch', { state: 'checking' });
    const started = Date.now(), src = site(), user = S.watchUser;
    let added = [];
    try {
      const since = Math.min(S.watchSince || started - 864e5, started - LOOK_BACK);   // older than LOOK_BACK only right after auto() or follow()
      const list = src === 'lichess' ? await recentLichess(user, since) : await recentChessCom(user, since);
      const have = await db.ids(), seen = new Set(S.watchSeen || []), fresh = [];
      for (const { pgn, url } of list) {
        let r; try { r = meta(parseGame(pgn), src); } catch (e) { continue; }
        if (url) r.url = url;
        // a game you deleted from the library stays deleted: only games this watcher hasn't seen are added
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        if (have.has(r.id)) continue;
        have.add(r.id); fresh.push(r);
      }
      if (fresh.length) await db.putMany(fresh);
      added = fresh;
      quietSet('watchSeen', [...seen].slice(-SEEN_MAX));
      quietSet('watchSince', Math.max(S.watchSince || 0, started - LOOK_BACK));
      quietSet('watchLast', started); quietSet('watchErr', '');
    } catch (e) {
      if (e instanceof TypeError) e = new Error('could not reach ' + src + '. Check your connection');
      quietSet('watchErr', e.message || 'The check failed');
      if (manual) { running = false; bus.emit('watch', { state: 'idle' }); throw e; }
    }
    running = false;
    if (added.length) {
      addMe(user);
      added.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (S.watchAnalyse && !sync.analysesElsewhere) for (const r of added) {   // a signed-in phone leaves it to the computer
        try { const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, S.preset, 0); } catch (e) { /* unreadable */ }
      }
      const one = added[added.length - 1];
      toast(added.length === 1 ? 'New game from ' + src + ': ' + one.white + ' vs ' + one.black + (S.watchAnalyse ? '. Analysing it now.' : '. It’s in your library.')
        : plural(added.length, 'new game') + ' from ' + src + (S.watchAnalyse ? '. Analysing them now.' : '. They’re in your library.'), 6000);
    }
    bus.emit('watch', { state: 'idle', added: added.length });
    return added.length;
  },
  get busy() { return running; },
};
