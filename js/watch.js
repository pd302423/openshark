// New games on their own: while the app is open it asks chess.com or lichess for the watched player's
// latest games every 30 seconds while visible, when the app starts and when you come back, and adds the new
// ones to the library (and analyses them, if you want). A website can't check while it is closed, so
// games played meanwhile arrive the next time it opens.
import { bus, toast, plural } from './util.js';
import { S, save as saveS, setS, addMe } from './settings.js';
import { parseGame, meta, splitGames, fastGameId } from './pgn.js';
import { db, unpack } from './store.js';
import { analyzer } from './analyzer.js';
import { boundedBackoff } from './request-guard.js';

const EVERY = 30e3;              // check every 30 seconds while the app is visible
const AGAIN = 5e3;               // minimum retry delay after a failed check
const SHARE_FOR = 2000;          // a just-started poll can also serve a manual click
const LOOK_BACK = 2 * 864e5;     // the sites can be slow to list a finished game, so look 2 days back
const SEEN_MAX = 400;
let timer = null, running = null, lastTry = 0, generation = 0, failures = 0, retryAfter = 0;
let libraryGames;

const site = () => S.watchSite === 'lichess' ? 'lichess' : 'chess.com';
const validUser = u => /^[\w-]{2,30}$/.test(u || '');
const validSource = s => s === 'chess.com' || s === 'lichess';
const rateLimit = site => Object.assign(new Error(site + ' asked us to slow down'), { status:429 });

// Keep the abort deadline active until the response body has been consumed.
async function request(url, read, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...options, cache: 'no-store', signal: controller.signal });
    return await read(r);
  } catch (e) {
    if (controller.signal.aborted) throw new Error('The game request timed out.');
    throw e;
  }
  finally { clearTimeout(timeout); }
}
function readJson(r) {
  if (r.status === 404) return null;
  if (r.status === 429) throw rateLimit('chess.com');
  if (!r.ok) throw new Error('chess.com answered ' + r.status);
  return r.json();
}
const fetchJson = (url, timeoutMs) => request(url, readJson, {}, timeoutMs);
// The player's games that ended after `since`: [{ pgn, url }]
async function recentChessCom(user, since, check) {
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
    if (!j || !Array.isArray(j.games)) throw new Error('Chess.com returned an invalid game archive');
    for (const g of j.games) {
      if ((g.rules || 'chess') !== 'chess') continue;
      if (!g.pgn) { check.partialError ||= new Error('A standard game is missing its PGN'); continue; }
      const item = { pgn:g.pgn, url:g.url, ended:g.end_time ? g.end_time * 1000 : 0 };
      if (!item.ended || item.ended >= since || includeOlder) (includeOlder ? older : out).push(item);
      else older.push(item);
    }
  };
  // Read current month first and stop immediately on a provider rate limit.
  for (const month of months) {
    try {
      const value = await fetchJson('https://api.chess.com/pub/player/' + u + '/games/' + month, month === months[0] ? 30000 : 5000);
      if (value) { unpackGames(value); found = true; }
    } catch (e) { check.partialError ||= e; if (e.status === 429) { check.partialError = e; break; } }
  }
  if (!found && check.partialError?.status === 429) throw check.partialError;
  if (check.manual) {
    // Include recent older games even when this month already has duplicates.
    // Bound archive reads so an inactive account never downloads its history.
    if (out.length + older.length < 20 && check.partialError?.status !== 429) {
      try {
      const index = await fetchJson('https://api.chess.com/pub/player/' + u + '/games/archives', 5000);
      if (!index || !Array.isArray(index.archives)) throw new Error('Chess.com returned an invalid archive list');
      const prefix = 'https://api.chess.com/pub/player/' + u + '/games/';
      const archives = (index?.archives || []).filter(url => typeof url === 'string' &&
        url.toLowerCase().startsWith(prefix) && /^\d{4}\/\d{2}$/.test(url.slice(prefix.length)) &&
        !months.includes(url.slice(prefix.length))).reverse().slice(0, 3);
      for (const url of archives) {
        const j = await fetchJson(prefix + url.slice(prefix.length), 5000);
        if (j) unpackGames(j, true);
        if (out.length + older.length >= 20) break;
      }
      } catch (e) { if (e.status === 429) check.partialError = e; else check.partialError ||= e; }
    }
    out.push(...older.sort((a, b) => b.ended - a.ended).slice(0, Math.max(0, 20 - out.length)));
  }
  if (!found && check.partialError && !out.length) throw check.partialError;
  if (!found && !(await fetchJson('https://api.chess.com/pub/player/' + u))) throw new Error('Chess.com username was not found.');
  return out;
}
async function recentLichess(user, since, check) {
  const base = 'https://lichess.org/api/games/user/' + encodeURIComponent(user) + '?clocks=true&opening=true&sort=dateDesc';
  const opts = { headers: { Accept: 'application/x-chess-pgn' } };
  const read = r => {
    if (r.status === 404) throw new Error('Lichess username was not found.');
    if (r.status === 429) throw rateLimit('lichess');
    if (!r.ok) throw new Error('lichess answered ' + r.status);
    return r.text();
  };
  let games = splitGames(await request(base + '&max=100&since=' + since, read, opts));
  if (check.manual && !games.length) games = splitGames(await request(base + '&max=20', read, opts));
  return games.map(pgn => ({ pgn }));
}

const matches = (a, b) => a.source === b.source && a.username.toLowerCase() === b.username.toLowerCase();
const watched = () => ({ source:site(), username:S.watchUser || '' });
function startCheck(selection, manual) {
  const check = { ...selection, started:Date.now(), generation, manual };
  if (manual) recovery = null;
  if (matches(check, watched())) lastTry = check.started;
  running = check;
  check.promise = watch.fetchNew(check).finally(() => {
    running = null;
    // Schedule from completion, including manual checks just before a poll was due.
    if (timer !== null && check.generation === generation && matches(check, watched())) watch.start(false);
    bus.emit('watch', { state:'idle' });
  });
  bus.emit('watch', { state:'checking' });
  return check;
}

export const watch = {
  init(getGames) {
    libraryGames = getGames;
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
        generation++; lastTry = 0; failures = 0; retryAfter = 0; this.start(true);
      }
    });
    // Reuse the library's read for discovery. Standalone watchers read the DB.
    bus.on(getGames ? 'library-loaded' : 'library', discover);
    const resume = () => {
      if (document.hidden) { clearTimeout(timer); return; }
      this.start(false);
    };
    document.addEventListener('visibilitychange', resume);
    addEventListener('pageshow', resume);
    addEventListener('focus', resume);
    addEventListener('online', () => { failures = 0; this.start(true); });
    discover();
    this.start(false);
  },
  // Earlier releases set watchAuto before the first cloud snapshot, even
  // with no games. A disabled, previously selected player stays disabled.
  async auto() {
    if (S.watchOn || S.watchDisabled || S.watchUser || S.manualSource || (S.watchAuto && !S.syncOn)) return;
    const me = new Set((S.me || []).map(n => n.toLowerCase())); if (!me.size) return;
    const tally = new Map();   // site|name -> { n, newest }
    for (const r of libraryGames ? libraryGames() : await db.all()) {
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
    const wait = failures ? boundedBackoff(failures, { base: AGAIN, cap: EVERY }) : EVERY;
    const now = Date.now();
    const next = soon ? delay : Math.min(wait, Math.max(S.watchLast || 0, lastTry) + wait - now);
    timer = setTimeout(() => {
      if (!document.hidden) this.check();
    }, Math.max(0, next, Math.min(EVERY, retryAfter - now)));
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
    while (running && (!matches(running, watched()) || running.generation !== generation)) {
      try { await running.promise; } catch { /* a different account */ }
      if (!this.on() || !navigator.onLine) return 0;
    }
    const check = running || startCheck(watched(), false);
    try { return await check.promise; }
    catch (e) { if (manual) throw e; return 0; }
  },
  async fetchNew(check) {
    const { started, source:src, username:user } = check;
    const followed = matches(check, watched());
    const stale = () => !check.manual && check.generation !== generation;
    let added = [], parsed = new Map();
    const { sync: recoverySync } = await import('./sync.js');
    const recoveryUid = recoverySync.user?.uid || null, recoverySyncOn = !!S.syncOn;
    try {
      const since = Math.max(started - 60 * 864e5, Math.min(followed && S.watchSince || started - LOOK_BACK, started - LOOK_BACK));
      const list = src === 'lichess' ? await recentLichess(user, since, check) : await recentChessCom(user, since, check);
      const have = await db.ids(), seen = new Set(followed ? S.watchSeen : []), removed = new Set(S.watchRemoved), fresh = [];
      if (stale()) return 0;
      const encountered = new Set();
      const known = id => {
        if (removed.has(id) || encountered.has(id)) return true;
        encountered.add(id);
        return seen.has(id) || have.has(id);
      };
      list.sort((a, b) => (b.ended || 0) - (a.ended || 0));
      for (const { pgn, url, ended } of list) {
        const fid = fastGameId(pgn);
        if (fid && known(fid)) {
          if (check.manual && seen.has(fid) && !have.has(fid) && !removed.has(fid) && !(check.ambiguous || []).some(r => r.id === fid)) {
            try { const r = meta(parseGame(pgn), src); if (url) r.url = url; if (ended) r.ended = ended; (check.ambiguous ||= []).push(r); } catch { /* not recoverable */ }
          }
          continue;
        }
        let g, r;
        try { g = parseGame(pgn); r = meta(g, src); }
        catch {
          // A partial PGN can have a valid Link before its moves are available.
          // Let a later check import the corrected game.
          if (fid) encountered.delete(fid);
          check.partialError ||= new Error('A game could not be read');
          continue;
        }
        if (url) r.url = url;
        if (ended) r.ended = ended;
        // a game you deleted from the library stays deleted: only games this watcher hasn't seen are added
        if (!fid && known(r.id)) continue;
        have.add(r.id); fresh.push(r); parsed.set(r.id, g);
      }
      if (fresh.length) added = await db.putNew(fresh, id => !stale() && !(S.watchRemoved || []).includes(id));
      if (stale()) return 0;
      if (followed && check.generation === generation) {
        if (!check.partialError) { failures = 0; retryAfter = 0; }
        else { failures++; lastTry = Date.now(); if (check.partialError.status === 429) retryAfter = lastTry + EVERY; }
        // The provider list is newest first. Keep the newest IDs when a catch-up exceeds the cap.
        const older = [...seen].filter(id => !encountered.has(id));
        S.watchSeen = [...older, ...[...encountered].reverse()].slice(-SEEN_MAX);
        if (!check.partialError) Object.assign(S, { watchSince: started - LOOK_BACK, watchLast: Date.now(), watchErr: '' });
        else S.watchErr = (check.partialError.message || 'Some games could not be checked') + '. Try again.';
        saveS();
      }
    } catch (e) {
      if (stale()) return 0;
      if (e instanceof TypeError) e = new Error('Could not reach ' + src + '. The site may be unavailable or blocking the request; try again or import a PGN');
      if (followed && check.generation === generation) {
        lastTry = Date.now(); failures++;
        if (e.status === 429) retryAfter = lastTry + EVERY;
        S.watchErr = e.message || 'The check failed'; saveS();
      }
      throw e;
    }
    if (added.length) {
      addMe(user);
      added.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (S.watchAnalyse) for (const r of added) {
        try { const g = parsed.get(r.id) || parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, S.preset, 0); } catch (e) { /* unreadable */ }
      }
      const one = added[added.length - 1];
      if (!check.manual) toast(added.length === 1 ? 'New game from ' + src + ': ' + one.white + ' vs ' + one.black + (S.watchAnalyse ? '. Analysing it now.' : '. It’s in your library.')
        : plural(added.length, 'new game') + ' from ' + src + (S.watchAnalyse ? '. Analysing them now.' : '. They’re in your library.'), 6000);
    }
    if (check.manual && check.ambiguous?.length) {
      if ((recoverySync.user?.uid || null) === recoveryUid && !!S.syncOn === recoverySyncOn)
        recovery = { selection:{ source:src, username:user }, games:check.ambiguous, uid:recoveryUid, syncOn:recoverySyncOn, generation:check.generation };
    }
    if (check.partialError) {
      const e = new Error('Some games could not be checked: ' + (check.partialError.message || 'archive unavailable') + '. Try again or import a PGN.');
      e.added = added.length; e.status = check.partialError.status; throw e;
    }
    return added.length;
  },
  get busy() { return !!running; },
};

// A bare username is not enough to choose a provider. Use an explicit choice,
// a configured watch, or a username paired with a source in a saved game.
function configuredSource() {
  if (validSource(S.manualSource) && validUser(S.manualUser)) return { source:S.manualSource, username:S.manualUser };
  if (validSource(S.watchSite) && validUser(S.watchUser)) return { source:S.watchSite, username:S.watchUser };
  return null;
}
async function manualSource() {
  const me = new Set((S.me || []).map(n => n.toLowerCase())), candidates = new Map();
  if (!me.size) return null;
  if (validSource(S.lastSrc) && validUser(S.lastUser) && me.has(S.lastUser.toLowerCase()))
    return { source:S.lastSrc, username:S.lastUser };
  for (const r of libraryGames ? libraryGames() : await db.all()) {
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
let manualRunning = null, manualLast = 0, manualResult = null, recovery = null;
export const manualSync = {
  get busy() { return !!manualRunning; },
  get last() { return manualLast; },
  get result() { return manualResult; },
  get recoverable() { return recovery?.games.length || 0; },
};
const manualEvent = () => bus.emit('manual-sync', { running:!!manualRunning, last:manualLast, result:manualResult });
function joinRecent(selection, clicked) {
  if (!running || running.generation !== generation || running.started < clicked - SHARE_FOR ||
      !selection || !matches(running, selection)) return null;
  // Allow a poll still downloading the current month to do the manual archive fallback too.
  running.manual = true;
  return running.promise;
}
async function manualProvider(selection, clicked) {
  while (running) {
    const joined = joinRecent(selection, clicked);
    if (joined) return joined;
    try { await running.promise; } catch { /* stale or different source, check independently */ }
  }
  return startCheck(selection, true).promise;
}
export function syncNow(options = {}) {
  if (manualRunning) return manualRunning;
  recovery = null;
  const explicit = options.source !== undefined || options.username !== undefined;
  const clicked = Date.now();
  manualResult = null;
  manualRunning = (async () => {
    const result = { added:0, sources:[], cloud:{ state:'checking', added:0 }, errors:[], needsSetup:false };
    let selection = explicit ? { source:options.source, username:String(options.username || '').trim() } : configuredSource();
    if (explicit) {
      if (validSource(selection.source) && validUser(selection.username)) {
        setS('manualSource', selection.source); setS('manualUser', selection.username);
      } else {
        selection = null;
        result.errors.push({ source:'Game source', message:'Choose a site and enter a valid username.' });
      }
    }
    // Capture the active poll at click time, before IndexedDB or module loading yields.
    const joined = joinRecent(selection, clicked);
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
    if (!explicit && !selection) {
      selection = await manualSource();
      // Only a device without a local source needs to wait for cloud preferences.
      if (!selection && sync.hydration.state === 'waiting' && navigator.onLine) {
        await cloud;
        selection = configuredSource() || await manualSource();
      }
    }
    result.needsSetup = !selection;
    result.selection = selection;
    if (selection) {
      try {
        if (!navigator.onLine) throw new Error('You are offline.');
        const added = await (joined || manualProvider(selection, clicked));
        result.sources.push({ site:selection.source, username:selection.username, added });
      } catch (e) {
        if (e.added) result.sources.push({ site:selection.source, username:selection.username, added:e.added, partial:true });
        result.errors.push({ source:selection.source, message:e.message || 'The check failed.' });
      }
      result.checkedAt = Date.now();
      // Both buttons show the provider outcome immediately, while callers still
      // share one promise and receive the final, deduplicated cloud + local count.
      if (result.cloud.state === 'checking') {
        manualResult = { ...result, added:result.sources[0]?.added || 0, errors:[...result.errors] };
        manualEvent();
      }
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

// Only after explicit user confirmation. Never bypass known tombstones or cloud hydration.
export async function recoverMissing() {
  const pending = recovery;
  if (!pending) return 0;
  const { sync } = await import('./sync.js');
  if (!!S.syncOn !== pending.syncOn) throw new Error('Your account changed. Check again.');
  if (S.syncOn) {
    const ready = await sync.ready();
    if (ready.state !== 'ready' || !pending.uid || sync.user?.uid !== pending.uid) throw new Error('Wait for your cloud account to finish syncing, then check again.');
  } else if (pending.uid || sync.user) throw new Error('Your account changed. Check again.');
  const selected = configuredSource() || await manualSource();
  const meAtCheck = JSON.stringify(S.me);
  if (!selected || !matches(selected, pending.selection) || generation !== pending.generation) throw new Error('The selected account changed. Check again.');
  const added = await db.putNew(pending.games, id => !(S.watchRemoved || []).includes(id) && recovery === pending && generation === pending.generation && (!S.syncOn || sync.user?.uid === pending.uid) && (configuredSource() ? matches(configuredSource(), pending.selection) : JSON.stringify(S.me) === meAtCheck));
  recovery = null; manualEvent();
  return added.length;
}
