// Your library on all your devices. Sign in with Google and your games, their analysis and your usernames
// are kept in your own private space in Firebase (Google's app database: plain saved records, no SQL) and
// copied to every device you sign in on, as they change.
//  - Each device keeps its full library in the browser as before; the cloud copy keeps them in step.
//  - Changes made here wait in an outbox (kept across reloads) until they are saved, so going offline loses nothing.
//  - One record per game: users/{uid}/games/{id} = { j: the game as JSON, u: when it was saved } or { del: true, u }.
//  - On a computer, games that arrive from a phone are analysed here; a phone leaves analysis to the computer.
import { bus, toast, plural } from './util.js';
import { S, setS } from './settings.js';
import { db, setSink, unpack } from './store.js';
import { parseGame } from './pgn.js';
import { analyzer } from './analyzer.js';
import { FIREBASE } from './firebase-config.js';

const V = '13.5.0', CDN = 'https://www.gstatic.com/firebasejs/' + V + '/';
const BATCH = 200;
export const COARSE = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;   // a phone or tablet
let F, A, FS, app = null, auth = null, fs = null, user = null, stops = [], flushing = false, flushT = null;
let state = 'off', err = '', lastOk = 0, loading = null;
const out = { put: new Set(), del: new Set() };
const outReady = db.blob('sync:out').then(o => { if (o) { for (const i of o.put || []) out.put.add(i); for (const i of o.del || []) out.del.add(i); } }).catch(() => {});
const saveOut = () => db.setBlob('sync:out', { put: [...out.put], del: [...out.del] }).catch(() => {});
const setState = s => { state = s; bus.emit('sync', { state: s }); };
const ref = id => FS.doc(fs, 'users', user.uid, 'games', id);

// every change to the library made on this device
setSink(ch => {
  if (!S.syncOn) return;
  for (const id of ch.put || []) { out.put.add(id); out.del.delete(id); }
  for (const id of ch.del || []) { out.del.add(id); out.put.delete(id); }
  saveOut(); schedule();
});
function schedule() { clearTimeout(flushT); flushT = setTimeout(flush, 800); }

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
  if (!user || flushing) return;
  await outReady;
  if (!out.put.size && !out.del.size) { if (state !== 'error') setState('synced'); return; }
  if (!navigator.onLine) { setState('offline'); return; }
  flushing = true; setState('saving');
  try {
    while (out.put.size || out.del.size) {
      const b = FS.writeBatch(fs), done = [];
      for (const id of out.del) { if (done.length >= BATCH) break; b.set(ref(id), { del: true, u: FS.serverTimestamp() }); done.push(['del', id]); }
      for (const id of out.put) {
        if (done.length >= BATCH) break;
        const r = await db.get(id);
        if (r) b.set(ref(id), { j: JSON.stringify(r), u: FS.serverTimestamp() });
        done.push(['put', id]);
      }
      await b.commit();
      for (const [k, id] of done) out[k].delete(id);
      saveOut(); bus.emit('sync', { state: 'saving', left: out.put.size + out.del.size });
    }
    err = ''; lastOk = Date.now(); setState('synced');
  } catch (e) { err = e.message || String(e); setState('error'); setTimeout(schedule, 30e3); }
  flushing = false;
}

async function listen(uid) {
  const first = (await db.blob('sync:uid')) !== uid;   // the first time this account is used on this device
  let since = first ? 0 : (await db.blob('sync:since')) || 0, initial = true;
  const q = FS.query(FS.collection(fs, 'users', uid, 'games'), FS.where('u', '>', FS.Timestamp.fromMillis(since)));
  stops.push(FS.onSnapshot(q, async snap => {
    const local = new Map((await db.all()).map(r => [r.id, r])), puts = [], dels = [], seen = new Map();
    let max = since;
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed') continue;
      const d = ch.doc.data({ serverTimestamps: 'none' }), id = ch.doc.id;
      if (!d.u) continue;                                  // our own change, not saved yet
      max = Math.max(max, d.u.toMillis());
      if (out.put.has(id) || out.del.has(id)) continue;    // changed here meanwhile: ours goes up and wins
      if (d.del) { seen.set(id, Infinity); if (local.has(id)) dels.push(id); continue; }
      let r; try { r = JSON.parse(d.j); } catch (e) { continue; }
      seen.set(id, r.u || 0);
      const mine = local.get(id);
      if (!mine || (r.u || 0) > (mine.u || 0)) puts.push(r);
    }
    if (puts.length || dels.length) await db.applyRemote(puts, dels);
    if (first && initial) {
      // this device's games go up, unless the cloud has a newer copy
      for (const [id, r] of local) if (!seen.has(id) || (r.u || 0) > seen.get(id)) out.put.add(id);
      saveOut(); await db.setBlob('sync:uid', uid);
    }
    since = max; db.setBlob('sync:since', since).catch(() => {});
    const added = puts.filter(r => !local.has(r.id));
    if (!initial || !first) {
      if (added.length) toast(plural(added.length, 'game') + ' arrived from your other device.', 4000);
      else if (puts.some(r => r.sum && !(local.get(r.id) || {}).sum)) toast('New analysis arrived from your other device.', 4000);
    }
    // the computer does the analysing for games a phone brought in
    if (!COARSE && S.watchAnalyse) for (const r of added) {
      if (r.sum || analyzer.has(r.id) || Date.now() - (r.added || 0) > 3 * 864e5) continue;
      try { const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); analyzer.add(g, S.preset, 0); } catch (e) { /* unreadable */ }
    }
    initial = false; lastOk = Date.now();
    if (state !== 'saving') setState(out.put.size || out.del.size ? 'saving' : 'synced');
    schedule();
  }, e => { err = e.message || String(e); setState('error'); }));
  // your usernames, merged across devices
  const prefs = FS.doc(fs, 'users', uid, 'meta', 'prefs');
  stops.push(FS.onSnapshot(prefs, s => {
    const me = (s.exists() && s.data().me) || [], all = [...S.me];
    for (const n of me) if (!all.some(m => m.toLowerCase() === n.toLowerCase())) all.push(n);
    if (all.length !== S.me.length) setS('me', all);
    if (all.length !== me.length) FS.setDoc(prefs, { me: all, u: FS.serverTimestamp() }).catch(() => {});
  }, () => {}));
}

// the database only accepts accounts with a confirmed email (Google's always are)
function start() {
  if (!user.emailVerified) { err = ''; setState('verify'); return; }
  listen(user.uid).catch(e => { err = e.message || String(e); setState('error'); });
}

export const sync = {
  get available() { return !!FIREBASE; },
  get user() {
    if (!user) return null;
    const pr = (user.providerData[0] || {}).providerId || '';
    return { uid: user.uid, name: user.displayName || '', email: user.email || '', phone: user.phoneNumber || '', photo: user.photoURL || '', verified: !!user.emailVerified,
      provider: pr === 'google.com' ? 'Google' : pr === 'password' ? 'Email and password' : pr === 'phone' ? 'Phone number (no longer offered)' : pr,
      created: Date.parse(user.metadata.creationTime) || 0, last: Date.parse(user.metadata.lastSignInTime) || 0 };
  },
  async rename(name) { if (!user) return; await A.updateProfile(user, { displayName: String(name).trim().slice(0, 60) }); bus.emit('sync', { state }); },
  async verifyEmail() { if (user && user.email && !user.emailVerified) await A.sendEmailVerification(user); },
  async resetPassword() { if (user && user.email) await A.sendPasswordResetEmail(auth, user.email); },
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
  // a phone leaves analysing new games to the computer, when both are signed in
  get analysesElsewhere() { return !!user && COARSE; },
  async init() {
    bus.on('settings', k => { if (k === 'me' && user && fs) FS.setDoc(FS.doc(fs, 'users', user.uid, 'meta', 'prefs'), { me: S.me, u: FS.serverTimestamp() }).catch(() => {}); });
    addEventListener('online', schedule);
    if (!FIREBASE || !S.syncOn) return;
    setState('starting');
    try { await load(); } catch (e) { err = 'could not load the sync code (' + (e.message || e) + ')'; setState('error'); return; }
    A.onAuthStateChanged(auth, u => {
      for (const s of stops) s(); stops = [];
      user = u;
      if (!u) { setS('syncOn', false); setState('off'); return; }
      bus.emit('sync', { state, user: true });
      start();
    });
  },
  // signing in happens on its own page: Google's sign-in window can't talk to this (isolated) page
  signIn() { location.href = 'signin.html'; },
  async signOut() {
    for (const s of stops) s(); stops = [];
    if (auth) await A.signOut(auth).catch(() => {});
    user = null; setS('syncOn', false); setState('off');
    await db.setBlob('sync:uid', '').catch(() => {});
    out.put.clear(); out.del.clear(); saveOut();
  },
};
