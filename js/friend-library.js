// Optional, reversible sharing of completed games. Private analysis never leaves
// the library through this module. Firestore rules enforce both users' consent.
import { parseGame } from './pgn.js';
import { bus, toast } from './util.js';
import { db as local } from './store.js';

const RESULTS = ['1-0','0-1','1/2-1/2'];
const ID = /^[a-z0-9]{1,32}$/;
const PAGE = 100, BATCH = 100;
const safeName = (s, fallback) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(s) ? s : fallback;

// Rebuild from legal main-line moves and a small allowlist of tags. Comments,
// variations, clocks, links, annotations and account metadata are discarded.
export function friendSnapshot(record) {
  if (!record || !ID.test(record.id || '') || typeof record.pgn !== 'string' || record.pgn.length > 32768) return null;
  try {
    const g = parseGame(record.pgn), result = record.result || g.H.Result;
    if (!RESULTS.includes(result) || g.H.Result && g.H.Result !== result || g.moves.length > 512) return null;
    const date = String(record.date || g.H.UTCDate || g.H.Date || '').replaceAll('-','.');
    const validDate = /^\d{4}\.\d\d\.\d\d$/.test(date) ? date : '????.??.??';
    const tags = ['[White "' + safeName(g.H.White,'White') + '"]', '[Black "' + safeName(g.H.Black,'Black') + '"]',
      '[Date "' + validDate + '"]', '[Result "' + result + '"]'];
    if (g.H.FEN) tags.push('[SetUp "1"]', '[FEN "' + g.fens[0] + '"]');
    const moves = [];
    g.moves.forEach((m, k) => {
      const f = g.fens[k].split(' ');
      if (m.color === 'w' || k === 0) moves.push(f[5] + (m.color === 'w' ? '.' : '...'));
      moves.push(m.san);
    });
    const pgn = tags.join('\n') + '\n\n' + [...moves, result].join(' ');
    return pgn.length <= 32768 ? { id:record.id, pgn, result, date:validDate } : null;
  } catch { return null; }
}
const equal = (a,b) => a?.pgn === b?.pgn && a?.result === b?.result && a?.date === b?.date;
const ref = (c, ...parts) => c.FS.doc(c.db, ...parts);
const collection = (c, ...parts) => c.FS.collection(c.db, ...parts);
const flagRef = c => ref(c,'sharedLibraries',c.uid);
const gamesRef = c => collection(c,'sharedLibraries',c.uid,'games');
const readersRef = c => collection(c,'sharedLibraries',c.uid,'readers');
const stamp = c => c.FS.serverTimestamp();
const context = async () => (await import('./sync.js')).sync.socialContext();

// Order by document ID alone to avoid requiring a composite index. A cursor
// snapshot remains valid even after the corresponding document is removed.
async function* pages(c, col) {
  const F = c.FS;
  let last;
  for (;;) {
    const q = F.query(col, F.orderBy(F.documentId()), ...(last ? [F.startAfter(last)] : []), F.limit(PAGE));
    const s = await F.getDocs(q);
    if (s.empty) return;
    yield s.docs;
    if (s.docs.length < PAGE) return;
    last = s.docs.at(-1);
  }
}
async function removeAll(c, col) {
  for await (const docs of pages(c,col)) {
    const b = c.FS.writeBatch(c.db);
    docs.forEach(d => b.delete(d.ref));
    await b.commit();
  }
}
async function enabled(c) {
  const s = await c.FS.getDoc(flagRef(c));
  return s.exists() && s.data().enabled === true;
}
async function links(c) {
  const F = c.FS, docs = new Map();
  for (const field of ['from','to']) {
    // Each query is constrained to the signed-in participant.
    const q = F.query(collection(c,'friendships'),F.where(field,'==',c.uid),F.where('status','==','accepted'));
    const s = await F.getDocs(q);
    for (const d of s.docs) {
      const f = d.data(), other = f.from === c.uid ? f.to : f.from;
      if (typeof other === 'string' && other !== c.uid) docs.set(other,d.id);
    }
  }
  const existing = new Map();
  for await (const ds of pages(c,readersRef(c))) for (const d of ds) existing.set(d.id,d.data().friendshipId);
  const changes = [];
  for (const [uid,id] of docs) if (existing.get(uid) !== id) changes.push(b => b.set(ref(c,'sharedLibraries',c.uid,'readers',uid),{ friendshipId:id, updatedAt:stamp(c) }));
  for (const uid of existing.keys()) if (!docs.has(uid)) changes.push(b => b.delete(ref(c,'sharedLibraries',c.uid,'readers',uid)));
  await commit(c, changes);
}
async function commit(c, changes) {
  for (let i=0; i<changes.length; i+=BATCH) {
    const b = c.FS.writeBatch(c.db);
    changes.slice(i,i+BATCH).forEach(fn => fn(b));
    await b.commit();
  }
}

let getGames = () => [], started = false, timer = null, running = null, rerun = false, activeUid = null;
let manifestUid = null, manifest = null;
const pendingKey = uid => 'friend-library:removed:' + uid;
async function rememberRemoved(ids) {
  if (!activeUid) return;
  const uid = activeUid, old = await local.blob(pendingKey(uid)) || [];
  await local.setBlob(pendingKey(uid), [...new Set([...old,...ids.filter(id => ID.test(id))])]);
}
let persist = Promise.resolve();
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; run().catch(() => {}); }, 1000);
}
async function run() {
  if (running) { rerun = true; return running; }
  running = (async () => {
    const c = await context().catch(() => null);
    if (!c) return;
    activeUid = c.uid;
    if (!await enabled(c)) { manifest = null; manifestUid = null; return; }
    if (!manifest || manifestUid !== c.uid) {
      const m = new Map();
      for await (const ds of pages(c,gamesRef(c))) for (const d of ds) m.set(d.id,d.data());
      manifest = m; manifestUid = c.uid;
    }
    await persist;
    const pending = await local.blob(pendingKey(c.uid)) || [];
    const changes = [];
    for (const id of pending) if (manifest.has(id)) changes.push(b => b.delete(ref(c,'sharedLibraries',c.uid,'games',id)));
    // Never infer deletion from absence on this device. Other devices may have
    // games that have not arrived here yet.
    const deleted = new Set(pending);
    for (const g of getGames()) {
      if (deleted.has(g.id)) continue;
      const s = friendSnapshot(g);
      if (!s || equal(manifest.get(s.id),s)) continue;
      const { id, ...data } = s;
      changes.push(b => b.set(ref(c,'sharedLibraries',c.uid,'games',id),{ ...data, updatedAt:stamp(c) }));
    }
    // On a partial failure discard the cache so the next attempt rechecks.
    try {
      await commit(c,changes);
      await links(c);
      for (const id of pending) manifest.delete(id);
      for (const g of getGames()) { const s = friendSnapshot(g); if (s && !deleted.has(s.id)) manifest.set(s.id,s); }
      await local.setBlob(pendingKey(c.uid), []);
    } catch (e) { manifest = null; throw e; }
  })();
  try { return await running; }
  finally { running = null; if (rerun) { rerun = false; schedule(); } }
}
export function initFriendLibrary(get) {
  getGames = get;
  if (started) return;
  started = true;
  bus.on('library-loaded', schedule);
  bus.on('sync-ready', h => {
    if (h.state === 'signed-out' || h.state === 'off') { activeUid = null; manifestUid = null; manifest = null; }
    if (h.state === 'ready') schedule();
  });
  bus.on('games-removed', ids => {
    persist = persist.then(() => rememberRemoved(ids)).catch(() => {});
    schedule();
  });
  bus.on('friends-changed', schedule);
  if (typeof window !== 'undefined') window.addEventListener('online', schedule);
}
async function setEnabled(c, value) {
  if (!value) {
    // Revoke access before attempting potentially lengthy cleanup.
    await c.FS.setDoc(flagRef(c),{ enabled:false, updatedAt:stamp(c) });
    manifest = null; manifestUid = null;
    try { await removeAll(c,gamesRef(c)); await removeAll(c,readersRef(c)); }
    catch { toast('Sharing is off. Cleanup will be retried before sharing is enabled again.', 5000); }
    return;
  }
  // Old snapshots must never reappear on re-enable after an interrupted cleanup.
  await removeAll(c,gamesRef(c));
  await removeAll(c,readersRef(c));
  await c.FS.setDoc(flagRef(c),{ enabled:true, updatedAt:stamp(c) });
  manifest = null; manifestUid = null;
  schedule();
}
const node = (tag,text,cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
const action = (text,fn) => {
  const b = node('button',text); b.type = 'button';
  b.onclick = async () => { b.disabled = true; try { await fn(); } catch { toast('Could not update library sharing. Check your connection and try again.',5000); } finally { b.disabled = false; } };
  return b;
};
export async function mountFriendLibrary(container,c,get) {
  getGames = get;
  const box = node('section','','friend-library-card'), status = node('p','Checking sharing settings…');
  box.append(node('h2','Share your completed library'),status); container.append(box);
  try {
    const on = await enabled(c);
    const count = getGames().filter(g => RESULTS.includes(g.result)).length;
    status.textContent = on ? 'Library sharing is on. Verified, connected friends who also opt in can view your completed games.' :
      'Off by default. Share completed game moves and player names with verified, connected friends who also opt in. Private notes and analysis are excluded.';
    box.append(action(on ? 'Turn sharing off' : 'Share my library', async () => {
      if (!on && !confirm('Share completed games with your connected friends who also opt in? About ' + count + ' existing games may be uploaded, plus future completed games. You can turn this off anytime.')) return;
      await setEnabled(c,!on);
      toast(on ? 'Library sharing turned off.' : 'Library sharing enabled. Uploading completed games in the background.',4500);
      box.remove(); await mountFriendLibrary(container,c,get);
    }));
  } catch { status.textContent = 'Sharing settings are unavailable. Check your connection and reopen Friends.'; }
}
export async function showFriendLibrary(c,friendUid,friendshipId,openShared) {
  const dialog = node('dialog','','friend-library-dialog'), box = node('div','','friend-library-content');
  const status = node('p','Loading shared library…'), rows = node('div','','friend-library-rows');
  box.append(node('h2','Friend’s completed games'),status,rows); dialog.append(box);
  box.append(action('Close',()=>dialog.close())); document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true}); dialog.showModal();
  try {
    if (!await enabled(c)) { status.textContent = 'Turn on your own library sharing to view a friend’s shared library.'; return; }
    const F = c.FS, col = collection(c,'sharedLibraries',friendUid,'games');
    let last, busy = false;
    const more = action('Load more',load);
    async function load() {
      if (busy) return; busy = true;
      try {
        const s = await F.getDocs(F.query(col,F.orderBy(F.documentId()),...(last ? [F.startAfter(last)] : []),F.limit(PAGE)));
        for (const d of s.docs) {
          const g = d.data(); if (typeof g.pgn !== 'string' || !RESULTS.includes(g.result)) continue;
          let label = 'Completed game'; try { const h = parseGame(g.pgn).H; label = (h.White || 'White') + ' vs ' + (h.Black || 'Black'); } catch { continue; }
          rows.append(action(label + (g.date && g.date !== '????.??.??' ? ' · ' + g.date : ''),()=>{ dialog.close(); openShared(g.pgn); }));
        }
        last = s.docs.at(-1); more.hidden = s.docs.length < PAGE;
        status.textContent = rows.childElementCount ? 'Completed games shared by your friend.' : 'No completed games shared yet.';
      } finally { busy = false; }
    }
    box.insertBefore(more,box.lastChild);
    await load();
  } catch { status.textContent = 'This library is unavailable. Your friend may need to enable sharing, or the connection may be offline.'; }
}
