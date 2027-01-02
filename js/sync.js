// Your library on all your devices. Sign in with Google and your games, their analysis and your usernames
// are kept in your own private space in Firebase (Google's app database: plain saved records, no SQL) and
// copied to every device you sign in on, as they change.
//  - Each device keeps its full library in the browser as before; the cloud copy keeps them in step.
//  - Changes made here wait in an outbox (kept across reloads) until they are saved, so going offline loses nothing.
//  - One record per game: users/{uid}/games/{id} = { j: the game as JSON, u: when it was saved } or { del: true, u }.
//  - Each device can fetch and analyse its own new games. Computers can also process synced games.
import { bus, toast, plural } from './util.js';
import { S, setS } from './settings.js';
import { db, setSink, unpack } from './store.js';
import { parseGame } from './pgn.js';
import { analyzer } from './analyzer.js';
import { FIREBASE } from './firebase-config.js';
import { boundedBackoff, guardedMail, singleFlightCooldown } from './request-guard.js';
import { validSyncUsernames } from './sync-limits.js';

const V = '13.5.0', CDN = 'https://www.gstatic.com/firebasejs/' + V + '/';
const BATCH = 200;
export const COARSE = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;   // a phone or tablet
let F, A, FS, app = null, auth = null, fs = null, user = null, stops = [], flushing = false, flushT = null, retryT = null, retryAttempt = 0;
let state = 'off', err = '', lastOk = 0, loading = null;
let hydration = { state: S.syncOn ? 'waiting' : 'off' };
function hydrated(state, message = '') {
  hydration = { state, ...(message ? { message } : {}) };
  bus.emit('sync-ready', hydration);
}
function ready(timeout = 12000) {
  if (hydration.state !== 'waiting') return Promise.resolve(hydration);
  return new Promise(resolve => {
    const done = value => { clearTimeout(timer); stop(); resolve(value); };
    const stop = bus.on('sync-ready', value => { if (value.state !== 'waiting') done(value); });
    const timer = setTimeout(() => done({ state: 'timeout', message: 'Cloud startup is taking too long.' }), timeout);
  });
}
const out = { put: new Set(), del: new Set() };
let warnedPrefsLimit = false;
function warnPrefsLimit() {
  if (warnedPrefsLimit) return;
  warnedPrefsLimit = true;
  toast('Your usernames stay on this device. Sync supports up to 20 usernames, each 128 characters or fewer. Shorten the list to sync it.');
}
// A game can finish analysing while the original PGN is still uploading.
// Only acknowledge the version that was actually sent in this batch.
const versions = new Map();
const outReady = db.blob('sync:out').then(o => { if (o) { for (const i of o.put || []) out.put.add(i); for (const i of o.del || []) out.del.add(i); } }).catch(() => {});
const saveOut = () => db.setBlob('sync:out', { put: [...out.put], del: [...out.del] }).catch(() => {});
const setState = s => { state = s; bus.emit('sync', { state: s }); };
const ref = id => FS.doc(fs, 'users', user.uid, 'games', id);

// every change to the library made on this device
// (after the saved outbox is read back, so saving it never drops what was waiting)
setSink(ch => {
  if (ch.del?.length) bus.emit('games-removed', ch.del);
  if (!S.syncOn) return;
  outReady.then(() => {
    for (const id of ch.put || ch.del || []) versions.set(id, (versions.get(id) || 0) + 1);
    for (const id of ch.put || []) { out.put.add(id); out.del.delete(id); }
    for (const id of ch.del || []) { out.del.add(id); out.put.delete(id); }
    saveOut(); schedule();
  });
});

// Two copies of one game (this device's and the cloud's) are combined, not one thrown away: the game's
// details come from the newer copy and the analysis from whichever copy has the newest finished analysis.
// (A phone that brings in a game from chess.com before the computer's analysed copy arrives used to
// overwrite that analysis with its own bare copy, on every device.)
const ANALYSIS = ['an', 'sum', 'depth', 'targetDepth', 'engine', 'analysedAt'];
const done_ = r => (r.sum ? r.analysedAt || 1 : 0);
export function mergeGame(a, b) {
  const [old, neu] = (a.u || 0) > (b.u || 0) ? [b, a] : [a, b];
  const m = { ...old, ...neu }, from = done_(old) > done_(neu) || (!done_(neu) && !neu.an && old.an) ? old : neu;
  for (const k of ANALYSIS) { if (from[k] !== undefined) m[k] = from[k]; else delete m[k]; }
  m.u = Math.max(a.u || 0, b.u || 0);
  return m;
}
const same = (a, b) => { const ks = new Set([...Object.keys(a), ...Object.keys(b)]); for (const k of ks) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false; return true; };
// Coalesce a burst without pushing the first upload back on every new save.
function schedule() {
  if (flushT === null) flushT = setTimeout(() => { flushT = null; flush(); }, 800);
}
function retryFlush() {
  clearTimeout(retryT);
  retryT = setTimeout(() => { retryT = null; schedule(); }, boundedBackoff(++retryAttempt));
}

async function load() {
  if (app) return;
  loading = loading || (async () => {
    [F, A, FS] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(CDN + 'firebase-' + m + '.js')));
    app = F.initializeApp(FIREBASE);
    // the same storage the sign-in page uses, and no sign-in window code here (this page is isolated for the engine)
    auth = A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] });
    fs = FS.initializeFirestore(app, {});
  })();
  try { await loading; } catch (e) { loading = null; throw e; }
}

async function flush() {
  await outReady;
  if (!user || flushing) return;
  if (!out.put.size && !out.del.size) { if (state !== 'error') setState('synced'); return; }
  if (!navigator.onLine) { setState('offline'); return; }
  flushing = true; setState('saving');
  try {
    while (out.put.size || out.del.size) {
      const b = FS.writeBatch(fs), done = [];
      for (const id of out.del) { if (done.length >= BATCH) break; b.set(ref(id), { del: true, u: FS.serverTimestamp() }); done.push(['del', id, versions.get(id)]); }
      const ids = [];
      for (const id of out.put) { if (done.length + ids.length >= BATCH) break; ids.push(id); }
      const recs = await Promise.all(ids.map(async id => [id, versions.get(id), await db.get(id)]));
      for (const [id, version, r] of recs) {
        if (r) b.set(ref(id), { j: JSON.stringify(r), u: FS.serverTimestamp() });
        done.push(['put', id, version]);
      }
      await b.commit();
      for (const [k, id, version] of done) {
        if (versions.get(id) !== version) continue;
        out[k].delete(id);
        versions.delete(id);
      }
      saveOut(); bus.emit('sync', { state: 'saving', left: out.put.size + out.del.size });
    }
    err = ''; lastOk = Date.now(); retryAttempt = 0; clearTimeout(retryT); retryT = null; setState('synced');
  } catch (e) { err = e.message || String(e); setState('error'); retryFlush(); }
  finally { flushing = false; }
}

// Take in a set of cloud records: new games are added, copies are combined, and where this device's copy has
// something the cloud lacks it goes back up. With full (a whole check), games the cloud lacks go up too.
export async function take(docs, { full = false, first = false, quiet = false } = {}) {
  const local = new Map(), puts = [], dels = [], removed = [], seen = new Set();
  if (!full && !first && docs.length <= 20) {
    const recs = await Promise.all(docs.map(doc => db.get(doc.id)));
    docs.forEach((doc, i) => { if (recs[i]) local.set(doc.id, recs[i]); });
  } else {
    for (const r of await db.all()) local.set(r.id, r);
  }
  let max = 0, fixed = 0, sent = 0;
  for (const doc of docs) {
    const d = doc.data({ serverTimestamps: 'none' }), id = doc.id;
    if (!d.u) continue;                                  // our own change, not saved yet
    max = Math.max(max, d.u.toMillis()); seen.add(id);
    if (d.del) {
      if (!out.put.has(id)) {
        removed.push(id);
        if (local.has(id)) { analyzer.remove(id); dels.push(id); }
      }
      continue;
    }
    if (out.del.has(id)) continue;                       // deleted here meanwhile: the deletion goes up and wins
    let r; try { r = JSON.parse(d.j); } catch (e) { continue; }
    const mine = local.get(id);
    if (!mine) { puts.push(r); continue; }
    const m = mergeGame(mine, r);
    if (!same(m, mine)) { puts.push(m); fixed++; }
    if (!same(m, r) && !out.put.has(id)) { out.put.add(id); sent++; }
  }
  if (full || first) for (const id of local.keys()) if (!seen.has(id) && !out.put.has(id)) { out.put.add(id); sent++; }
  if (removed.length) bus.emit('games-removed', removed);
  if (puts.length || dels.length) await db.applyRemote(puts, dels);
  // A new phone may have had no source to follow until this snapshot.
  if (puts.length || full || first) bus.emit('watch-source');
  if (sent) saveOut();
  const added = puts.filter(r => !local.has(r.id));
  if (!quiet) {
    if (added.length) toast(plural(added.length, 'game') + ' arrived from your other device.', 4000);
    else if (puts.some(r => r.sum && !(local.get(r.id) || {}).sum)) toast('New analysis arrived from your other device.', 4000);
  }
  // Desktops can also pick up recent unanalysed games from another device.
  if (!COARSE && S.watchAnalyse) for (const r of puts) {
    if (r.sum || analyzer.has(r.id) || Date.now() - (r.added || 0) > 3 * 864e5) continue;
    try { const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, S.preset, 0); } catch (e) { /* unreadable */ }
  }
  return { max, added: added.length, fixed, sent };
}

// Snapshot callbacks and explicit checks must not read the same old local copy
// and race their writes. Keep network waits outside the queue and recover after errors.
let incoming = Promise.resolve();
function enqueue(uid, apply) {
  const job = incoming.then(() => {
    if (user?.uid !== uid) throw new Error('The signed in account changed.');
    return apply();
  });
  incoming = job.catch(() => {});
  return job;
}

// A whole check: every game in the cloud against every game here. Run once on each device after this update
// (to mend games an earlier version left out of step), and from the Account page.
const CHECK = 'merge-1';
const guardedCheck = singleFlightCooldown({ cooldown: 10_000, retryDelay: n => boundedBackoff(n, { base: 5_000, cap: 300_000 }) });
function check(quiet) {
  return guardedCheck(async () => {
    if (!user) throw new Error('not signed in');
    await outReady;
    const uid = user.uid;
    const snap = await FS.getDocs(FS.collection(fs, 'users', uid, 'games'));
    const r = await enqueue(uid, () => take(snap.docs, { full: true, quiet }));
    await db.setBlob('sync:checked', CHECK);
    lastOk = Date.now(); schedule();
    return r;
  });
}

async function listen(uid) {
  await outReady;
  let gamesReady = false, prefsReady = false;
  const mark = () => { if (gamesReady && prefsReady && user?.uid === uid) hydrated('ready'); };
  const first = (await db.blob('sync:uid')) !== uid;   // the first time this account is used on this device
  let since = first ? 0 : (await db.blob('sync:since')) || 0, initial = true;
  if (user?.uid !== uid) return;
  const q = FS.query(FS.collection(fs, 'users', uid, 'games'), FS.where('u', '>', FS.Timestamp.fromMillis(Math.max(0, since - 1))));
  const failed = e => {
    if (user?.uid !== uid) return;
    // After a failed local write, the next snapshot must replay the query.
    // Its docChanges alone would omit the interrupted batch.
    initial = true; gamesReady = false;
    err = e.message || String(e); setState('error'); hydrated('error', err);
  };
  stops.push(FS.onSnapshot(q, { includeMetadataChanges: true }, snap => enqueue(uid, async () => {
    if (initial && snap.metadata?.fromCache) return;
    const changes = initial && snap.docs ? snap.docs : snap.docChanges().filter(ch => ch.type !== 'removed').map(ch => ch.doc);
    if (!initial && !changes.length) return;
    const r = await take(changes, { first: first && initial, quiet: initial && first });
    // Only the ordered listener advances the watermark. A slower manual read
    // must neither roll it back nor skip changes the listener hasn't seen.
    if (r.max > since || (first && initial)) {
      await db.setBlob('sync:since', Math.max(since, r.max));
      since = Math.max(since, r.max);
    }
    if (first && initial) await db.setBlob('sync:uid', uid);
    const wasInitial = initial; initial = false; lastOk = Date.now();
    if (!snap.metadata?.fromCache && !gamesReady) { gamesReady = true; mark(); }
    if (state !== 'saving') setState(out.put.size || out.del.size ? 'saving' : 'synced');
    schedule();
    if (wasInitial && !first && (await db.blob('sync:checked')) !== CHECK) check(true).catch(() => {});
    else if (wasInitial && first) db.setBlob('sync:checked', CHECK).catch(() => {});
  }).catch(failed), failed));
  // your usernames, merged across devices
  const prefs = FS.doc(fs, 'users', uid, 'meta', 'prefs');
  stops.push(FS.onSnapshot(prefs, { includeMetadataChanges: true }, s => {
    if (s.metadata?.fromCache) return;
    const me = (s.exists() && s.data().me) || [], all = [...S.me];
    if (!validSyncUsernames(me) || !validSyncUsernames(all)) { warnPrefsLimit(); prefsReady = true; mark(); return; }
    for (const n of me) if (!all.some(m => m.toLowerCase() === n.toLowerCase())) all.push(n);
    if (!validSyncUsernames(all)) { warnPrefsLimit(); prefsReady = true; mark(); return; }
    warnedPrefsLimit = false;
    const changedLocal = all.length !== S.me.length;
    if (changedLocal) setS('me', all);
    else if (all.length !== me.length) FS.setDoc(prefs, { me: all, u: FS.serverTimestamp() }).catch(() => {});
    bus.emit('watch-source');
    prefsReady = true; mark();
  }, e => { hydrated('error', e.message || String(e)); }));
}

// the database only accepts accounts with a confirmed email (Google's always are)
function start() {
  if (!user.emailVerified) { err = ''; setState('verify'); hydrated('verify'); return; }
  listen(user.uid).catch(e => { err = e.message || String(e); setState('error'); hydrated('error', err); });
}

export const sync = {
  // Social features reuse the existing verified account and Firestore connection.
  async socialContext() {
    const readyState = await ready();
    if (readyState.state !== 'ready' || !user?.emailVerified || !FS || !fs) throw new Error('Sign in with a verified account and wait for sync to finish.');
    return { FS, db:fs, uid:user.uid };
  },
  get available() { return !!FIREBASE; },
  get user() {
    if (!user) return null;
    const pr = (user.providerData[0] || {}).providerId || '';
    return { uid: user.uid, name: user.displayName || '', email: user.email || '', phone: user.phoneNumber || '', photo: user.photoURL || '', verified: !!user.emailVerified,
      provider: pr === 'google.com' ? 'Google' : pr === 'password' ? 'Email and password' : pr === 'phone' ? 'Phone number (no longer offered)' : pr,
      created: Date.parse(user.metadata.creationTime) || 0, last: Date.parse(user.metadata.lastSignInTime) || 0 };
  },
  async rename(name) { if (!user) return; await A.updateProfile(user, { displayName: String(name).trim().slice(0, 60) }); bus.emit('sync', { state }); },
  async verifyEmail() { if (user && user.email && !user.emailVerified) await guardedMail('verify', () => A.sendEmailVerification(user)); },
  async resetPassword() { if (user && user.email) await guardedMail('reset', () => A.sendPasswordResetEmail(auth, user.email)); },
  // after the person clicks the link in the confirmation email: check, and start syncing if it is confirmed
  async recheck() {
    if (!user) return false;
    await user.reload(); user = auth.currentUser;
    if (!user.emailVerified) return false;
    await user.getIdToken(true);
    setState('starting'); start(); return true;
  },
  get state() { return state; },     // off | starting | verify | saving | synced | offline | error
  get error() { return err; },
  get lastOk() { return lastOk; },
  get pending() { return out.put.size + out.del.size; },
  get hydration() { return hydration; },
  ready,
  // Only read changes since the listener's watermark. The startup listener
  // handles the initial library and the outbox continues to handle uploads.
  async refreshRecent() {
    // Share a single network budget across startup and the explicit server
    // read. A timeout leaves the normal listener running and ignores late reads.
    const budget = 4000, deadline = performance.now() + budget;
    if (!navigator.onLine && S.syncOn) return { state: 'offline', added: 0, message: 'Cloud sync is offline.' };
    const h = await ready(budget);
    if (h.state !== 'ready') return { state: h.state, added: 0, ...(h.message ? { message: h.message } : {}) };
    if (!user || !navigator.onLine) return { state: 'offline', added: 0, message: 'Cloud sync is offline.' };
    const uid = user.uid, since = (await db.blob('sync:since')) || 0;
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error('Cloud sync timed out.');
    const q = FS.query(FS.collection(fs, 'users', uid, 'games'), FS.where('u', '>', FS.Timestamp.fromMillis(Math.max(0, since - 1))));
    let timeout;
    try {
      const snap = await Promise.race([FS.getDocsFromServer(q), new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Cloud sync timed out.')), remaining);
      })]);
      const r = await enqueue(uid, async () => {
        // The live listener may have applied a newer edit or deletion while
        // this request was in flight. Do not replay the old copy over it.
        const applied = await db.blob('sync:since');
        const docs = applied > since ? snap.docs.filter(doc => doc.data().u?.toMillis() > applied) : snap.docs;
        return take(docs, { quiet: true });
      });
      lastOk = Date.now(); schedule();
      return { state: 'synced', added: r.added };
    } finally { clearTimeout(timeout); }
  },
  // compare every game with the cloud now: { added, fixed, sent }
  check() { return check(false); },
  async init() {
    bus.on('settings', k => {
      if (k !== 'me' || !user || !fs) return;
      if (!validSyncUsernames(S.me)) { warnPrefsLimit(); return; }
      warnedPrefsLimit = false;
      FS.setDoc(FS.doc(fs, 'users', user.uid, 'meta', 'prefs'), { me: S.me, u: FS.serverTimestamp() }).catch(() => {});
    });
    addEventListener('online', () => {
      retryAttempt = 0; clearTimeout(retryT); retryT = null; schedule();
    });
    if (!FIREBASE || !S.syncOn) { hydrated('off'); return; }
    hydrated('waiting');
    setState('starting');
    try { await load(); } catch (e) { err = 'could not load the sync code (' + (e.message || e) + ')'; setState('error'); hydrated('error', err); return; }
    A.onAuthStateChanged(auth, u => {
      for (const s of stops) s(); stops = [];
      user = u;
      if (!u) { setS('syncOn', false); setState('off'); hydrated('signed-out', 'Please sign in again to sync your library.'); return; }
      bus.emit('sync', { state, user: true });
      start();
    });
  },
  // signing in happens in an in-app tab/modal; Google OAuth opens signin.html outside isolation
  signIn() { bus.emit('open-auth', { reason: 'Sign in to sync your games, review across devices, and play friends.' }); },
  async loadAuth() {
    if (!FIREBASE) return null;
    await load();
    return { F, A, auth };
  },
  async activate() {
    setS('syncOn', true);
    if (!FIREBASE) return false;
    await load();
    if (!stops.length && auth?.currentUser) {
      user = auth.currentUser;
      bus.emit('sync', { state, user: true });
      start();
    } else if (!app || !auth?.currentUser) {
      A.onAuthStateChanged(auth, u => {
        for (const s of stops) s(); stops = [];
        user = u;
        if (!u) { setS('syncOn', false); setState('off'); hydrated('signed-out', 'Please sign in again to sync your library.'); return; }
        bus.emit('sync', { state, user: true });
        start();
      });
    }
    return true;
  },
  async signOut() {
    for (const s of stops) s(); stops = [];
    if (auth) await A.signOut(auth).catch(() => {});
    user = null; setS('syncOn', false); setState('off');
    await db.setBlob('sync:uid', '').catch(() => {});
    out.put.clear(); out.del.clear(); versions.clear(); saveOut();
  },
};
