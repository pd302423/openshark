// New games on their own: while the app is open it asks chess.com or lichess for the watched player's
// latest games every few minutes, when the app starts and when you come back to it, and adds the new
// ones to the library (and analyses them, if you want). A website can't check while it is closed, so
// games played meanwhile arrive the next time it opens.
import { bus, toast, plural } from './util.js';
import { S, save as saveS, setS, addMe } from './settings.js';
import { parseGame, meta, splitGames, fastGameId } from './pgn.js';
import { db, unpack } from './store.js';
import { analyzer } from './analyzer.js';

const EVERY = 30e3;              // check every 30 seconds while the app is visible
const AGAIN = 5e3;               // and on return to the app, if the last check is older than this
const LOOK_BACK = 2 * 864e5;     // the sites can be slow to list a finished game, so look 2 days back
const SEEN_MAX = 400;
let timer = null, running = null, lastTry = 0, generation = 0;

const site = () => S.watchSite === 'lichess' ? 'lichess' : 'chess.com';
const validUser = u => /^[\w-]{2,30}$/.test(u || '');
const validSource = s => s === 'chess.com' || s === 'lichess';

async function request(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try { return await fetch(url, { ...options, cache: 'no-store', signal: controller.signal }); }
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
async function recentChessCom(user, since, manual = false) {
  const u = encodeURIComponent(user.toLowerCase()), months = [], now = Date.now();
  const first = new Date(Math.min(since, now)), last = new Date(now);
  let y = last.getUTCFullYear(), m = last.getUTCMonth();
  while (y > first.getUTCFullYear() || (y === first.getUTCFullYear() && m >= first.getUTCMonth())) {
    months.push(y + '/' + String(m + 1).padStart(2, '0'));
    if (--m < 0) { m = 11; y--; }
    if (months.length >= 4) break;
  }
  const out = [], older = []; let found = false;
  const unpackGames = (j, includeOlder = false) => {
    for (const g of j?.games || []) if (g.pgn && (g.rules || 'chess') === 'chess') {
      const item = { pgn:g.pgn, url:g.url, ended:g.end_time ? g.end_time * 1000 : 0 };
      if (!item.ended || item.ended >= since || includeOlder) (includeOlder ? older : out).push(item);
      else older.push(item);
    }
  };
  // Fetch all needed monthly archives in parallel (current month first).
  const results = await Promise.all(months.map(m => fetchJson('https://api.chess.com/pub/player/' + u + '/games/' + m)));
  for (const j of results) {
    if (!j) continue;
    found = true; unpackGames(j);
  }
  if (manual) {
    // Include recent older games even when this month already has duplicates.
    // Bound archive reads so an inactive account never downloads its history.
    const recent = [...out, ...older];
    if (recent.length < 20) {
      const index = await fetchJson('https://api.chess.com/pub/player/' + u + '/games/archives');
      const prefix = 'https://api.chess.com/pub/player/' + u + '/games/';
      const archives = (index?.archives || []).filter(url => typeof url === 'string' &&
        url.toLowerCase().startsWith(prefix) && /^\d{4}\/\d{2}$/.test(url.slice(prefix.length)) &&
        !months.includes(url.slice(prefix.length))).reverse().slice(0, 3);
      const olderMonths = await Promise.all(archives.map(url => fetchJson(prefix + url.slice(prefix.length))));
      for (const j of olderMonths) {
        unpackGames(j, true);
        if (out.length + older.length >= 20) break;
      }
    }
    out.push(...older.sort((a, b) => b.ended - a.ended).slice(0, Math.max(0, 20 - out.length)));
  }
  if (!found && !(await fetchJson('https://api.chess.com/pub/player/' + u))) throw new Error('Chess.com username was not found.');
  return out;
}
async function recentLichess(user, since, manual = false) {
  const base = 'https://lichess.org/api/games/user/' + encodeURIComponent(user) + '?clocks=true&opening=true&sort=dateDesc';
  const opts = { headers: { Accept: 'application/x-chess-pgn' } };
  const r = await request(base + '&max=100&since=' + since, opts);
  if (r.status === 404) throw new Error('Lichess username was not found.');
  if (r.status === 429) throw new Error('lichess asked us to slow down');
  if (!r.ok) throw new Error('lichess answered ' + r.status);
  let games = splitGames(await r.text());
  if (manual && !games.length) {
    const recent = await request(base + '&max=20', opts);
    if (!recent.ok) throw new Error('lichess answered ' + recent.status);
    games = splitGames(await recent.text());
  }
  return games.map(pgn => ({ pgn }));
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
      if (k === 'me') discover();
      if (k === 'watchOn' || k === 'watchUser' || k === 'watchSite') {
        generation++; lastTry = 0; this.start(true);
      }
    });
    bus.on('library', discover);
    const resume = () => {
      if (document.hidden) { clearTimeout(timer); return; }
      this.start(true, Math.max(0, lastTry + AGAIN - Date.now()));
    };
    document.addEventListener('visibilitychange', resume);
    addEventListener('pageshow', resume);
    addEventListener('focus', resume);
    addEventListener('online', () => this.start(true));
    discover();
    this.start(true, 1000);
  },
  // Earlier releases set watchAuto before the first cloud snapshot, even
  // with no games. A disabled, previously selected player stays disabled.
  async auto() {
    if (S.watchOn || S.watchDisabled || S.watchUser || S.manualSource || (S.watchAuto && !S.syncOn)) return;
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
    const best = [...tally].sort((a, b) => b[1].n - a[1].n)[0]; if (!best || S.watchOn || S.watchDisabled || S.watchUser || S.manualSource) return;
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
      if (S.manualSource) Object.assign(S, { manualSource: src, manualUser: user });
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
  async fetchNew(current, selection = null) {
    const started = Date.now(), src = selection?.source || site(), user = selection?.username || S.watchUser;
    const followed = src === S.watchSite && user?.toLowerCase() === (S.watchUser || '').toLowerCase();
    let added = [], parsed = new Map();
    try {
      const since = Math.max(started - 60 * 864e5, Math.min(followed && S.watchSince || started - LOOK_BACK, started - LOOK_BACK));
      const list = src === 'lichess' ? await recentLichess(user, since, !!selection) : await recentChessCom(user, since, !!selection);
      const have = await db.ids(), seen = new Set(followed ? S.watchSeen || [] : []), removed = new Set(S.watchRemoved), fresh = [];
      if (current !== null && current !== generation) return 0;
      list.sort((a, b) => (b.ended || 0) - (a.ended || 0));
      for (const { pgn, url, ended } of list) {
        const fid = fastGameId(pgn);
        if (fid) {
          if (seen.has(fid) || removed.has(fid)) continue;
          seen.add(fid);
          if (have.has(fid)) continue;
        }
        let g, r; try { g = parseGame(pgn); r = meta(g, src); } catch (e) { continue; }
        if (url) r.url = url;
        if (ended) r.ended = ended;
        // a game you deleted from the library stays deleted: only games this watcher hasn't seen are added
        if (!fid) {
          if (seen.has(r.id) || removed.has(r.id)) continue;
          seen.add(r.id);
          if (have.has(r.id)) continue;
        }
        have.add(r.id); fresh.push(r); parsed.set(r.id, g);
      }
      if (fresh.length) added = await db.putNew(fresh, id => !(S.watchRemoved || []).includes(id));
      if (current !== null && current !== generation) return 0;
      if (followed) {
        Object.assign(S, { watchSeen: [...seen].slice(-SEEN_MAX), watchSince: started - LOOK_BACK,
          watchLast: started, watchErr: '' });
        saveS();
      }
    } catch (e) {
      if (current !== null && current !== generation) return 0;
      if (e instanceof TypeError) e = new Error('Could not reach ' + src + '. Check your connection');
      if (followed) { S.watchErr = e.message || 'The check failed'; saveS(); }
      throw e;
    }
    if (added.length) {
      addMe(user);
      added.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (S.watchAnalyse) for (const r of added) {
        try { const g = parsed.get(r.id) || parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, S.preset, 0); } catch (e) { /* unreadable */ }
      }
      const one = added[added.length - 1];
      if (!selection) toast(added.length === 1 ? 'New game from ' + src + ': ' + one.white + ' vs ' + one.black + (S.watchAnalyse ? '. Analysing it now.' : '. It’s in your library.')
        : plural(added.length, 'new game') + ' from ' + src + (S.watchAnalyse ? '. Analysing them now.' : '. They’re in your library.'), 6000);
    }
    return added.length;
  },
  get busy() { return !!running; },
};

// A bare username is not enough to choose a provider. Use an explicit choice,
// a configured watch, or a username paired with a source in a saved game.
async function manualSource() {
  if (validSource(S.manualSource) && validUser(S.manualUser)) return { source:S.manualSource, username:S.manualUser };
  if (validSource(S.watchSite) && validUser(S.watchUser)) return { source:S.watchSite, username:S.watchUser };
  const me = new Set((S.me || []).map(n => n.toLowerCase())), candidates = new Map();
  if (validSource(S.lastSrc) && validUser(S.lastUser) && me.has(S.lastUser.toLowerCase()))
    return { source:S.lastSrc, username:S.lastUser };
  for (const r of await db.all()) {
    const source = validSource(r.src) ? r.src : /^https:\/\/(www\.)?chess\.com\//.test(r.url || '') ? 'chess.com'
      : /^https:\/\/lichess\.org\//.test(r.url || '') ? 'lichess' : '';
    if (!source) continue;
    for (const username of [r.white, r.black]) if (validUser(username) && me.has(username.toLowerCase()))
      candidates.set(source + '|' + username.toLowerCase(), { source, username });
  }
  return candidates.size === 1 ? [...candidates.values()][0] : null;
}

// Shared by both manual buttons. Explicit choices remain available for the
// next manual check without enabling background watching.
let manualRunning = null, manualLast = 0, manualResult = null;
export const manualSync = {
  get busy() { return !!manualRunning; },
  get last() { return manualLast; },
  get result() { return manualResult; },
};
const manualEvent = () => bus.emit('manual-sync', { running:!!manualRunning, last:manualLast, result:manualResult });
async function manualProvider(selection) {
  // An automatic check may have started before the click. Wait for it, then
  // take a fresh snapshot rather than reporting the older request as manual.
  while (running) { try { await running; } catch (e) { /* retry independently */ } }
  lastTry = Date.now();
  running = watch.fetchNew(null, selection).finally(() => { running = null; bus.emit('watch', { state:'idle' }); });
  bus.emit('watch', { state:'checking' });
  return running;
}
export function syncNow(options = {}) {
  if (manualRunning) return manualRunning;
  const explicit = options.source !== undefined || options.username !== undefined;
  manualRunning = (async () => {
    const result = { added:0, sources:[], cloud:{ state:'off', added:0 }, errors:[], needsSetup:false };
    const before = await db.ids();
    const { sync } = await import('./sync.js');
    const cloud = (async () => {
      try {
        result.cloud = await sync.refreshRecent();
        if (!['off', 'synced'].includes(result.cloud.state))
          result.errors.push({ source:'OpenShark cloud', message:result.cloud.message || 'Cloud sync is ' + result.cloud.state + '.' });
      } catch (e) {
        result.cloud = { state:'error', added:0 };
        result.errors.push({ source:'OpenShark cloud', message:e.message || 'Cloud sync failed.' });
      }
    })();
    let selection = null;
    if (explicit) {
      const username = String(options.username || '').trim(), source = options.source;
      if (validSource(source) && validUser(username)) {
        selection = { source, username };
        setS('manualSource', source); setS('manualUser', username);
      } else {
        result.needsSetup = true;
        result.errors.push({ source:'Game source', message:'Choose a site and enter a valid username.' });
      }
    } else {
      // Cloud preferences can arrive after the initial local library.
      if (!validUser(S.manualUser) && !validUser(S.watchUser) && navigator.onLine) {
        const ready = await sync.ready();
        if (ready.state === 'timeout') result.errors.push({ source:'OpenShark cloud', message:ready.message });
      }
      selection = await manualSource();
      if (!selection) result.needsSetup = true;
    }
    result.selection = selection;
    if (selection) {
      try {
        if (!navigator.onLine) throw new Error('You are offline.');
        const added = await manualProvider(selection);
        result.sources.push({ site:selection.source, username:selection.username, added });
      } catch (e) { result.errors.push({ source:selection.source, message:e.message || 'The check failed.' }); }
    }
    await cloud;
    result.added = [...await db.ids()].filter(id => !before.has(id)).length;
    return result;
  })().catch(e => ({ added:0, sources:[], cloud:{ state:'error', added:0 }, errors:[{ source:'OpenShark', message:e.message || 'Sync failed.' }], needsSetup:false }))
    .then(result => { manualResult = result; manualLast = Date.now(); return result; })
    .finally(() => { manualRunning = null; manualEvent(); });
  manualEvent();
  return manualRunning;
}
