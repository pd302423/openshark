// Saved games and files, in the browser's IndexedDB. Falls back to memory if the browser blocks storage.
import { bus } from './util.js';

// (the app was called Chess Game Review; the database keeps that name so saved games stay)
const NAME = 'chess-game-review', VER = 1;
let P = null;
const mem = { games: new Map(), blobs: new Map() };
function open() {
  if (P) return P;
  P = new Promise(res => {
    let r;
    try { r = indexedDB.open(NAME, VER); } catch (e) { res(null); return; }
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('games')) d.createObjectStore('games', { keyPath: 'id' }).createIndex('date', 'date');
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = r.onblocked = () => res(null);
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return P;
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function store(name, mode) { const d = await open(); return d ? d.transaction(name, mode).objectStore(name) : null; }
const changed = () => bus.emit('library');
// sync.js listens to every change made on this device ({ put: [ids] } or { del: [ids] }); u is when it was made
let sink = null;
export const setSink = f => { sink = f; };
const tell = ch => { if (sink) try { sink(ch); } catch (e) { /* sync is optional */ } };

export const db = {
  async ok() { return !!(await open()); },
  async get(id) { const s = await store('games', 'readonly'); return s ? req(s.get(id)) : mem.games.get(id); },
  // quiet: a partial save during analysis, not shown or synced yet
  async put(g, quiet) { if (!quiet) g.u = Date.now(); const s = await store('games', 'readwrite'); if (s) await req(s.put(g)); else mem.games.set(g.id, g); if (!quiet) { changed(); tell({ put: [g.id] }); } return g; },
  async putMany(list) { const now = Date.now(); for (const g of list) g.u = now; await this.applyRemote(list, [], true); tell({ put: list.map(g => g.id) }); },
  // A provider check can overlap a cloud snapshot or an analysis save. Test
  // for existence in the same transaction as the insert to preserve that copy.
  async putNew(list, allowed = () => true) {
    const d = await open(), inserted = [], now = Date.now();
    if (!d) {
      for (const g of list) if (!mem.games.has(g.id) && allowed(g.id)) {
        g.u = now; mem.games.set(g.id, g); inserted.push(g);
      }
    } else await new Promise((resolve, reject) => {
      const t = d.transaction('games', 'readwrite'), s = t.objectStore('games');
      for (const g of list) {
        const r = s.get(g.id);
        r.onsuccess = () => {
          if (r.result === undefined && allowed(g.id)) { g.u = now; s.put(g); inserted.push(g); }
        };
      }
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('The game import was interrupted.'));
    });
    if (inserted.length) { changed(); tell({ put: inserted.map(g => g.id) }); }
    return inserted;
  },
  // write games as they are (from another device, or already stamped), and delete some, in one go
  async applyRemote(puts, dels = []) {
    const d = await open();
    if (!d) { for (const g of puts) mem.games.set(g.id, g); for (const id of dels) mem.games.delete(id); changed(); return; }
    await new Promise((res, rej) => {
      const t = d.transaction('games', 'readwrite'), s = t.objectStore('games');
      for (const g of puts) s.put(g);
      for (const id of dels) s.delete(id);
      t.oncomplete = res;
      t.onerror = t.onabort = () => rej(t.error || new Error('The library update was interrupted.'));
    });
    changed();
  },
  // Rebuild derived stats from already saved lines. Re-read in the same
  // transaction so an edit, reanalysis or deletion always wins the race.
  async updateSummary(before, sum, opening, eco, force = false) {
    const s = await store('games', 'readwrite');
    const r = s ? await req(s.get(before.id)) : mem.games.get(before.id);
    if (!r?.sum || r.sum.v > sum.v || (!force && r.sum.v === sum.v) || r.pgn !== before.pgn ||
        r.u !== before.u || r.analysedAt !== before.analysedAt || r.depth !== before.depth) return false;
    const next = { ...r, sum, opening, eco };
    if (s) await req(s.put(next)); else mem.games.set(r.id, next);
    return true;
  },
  async del(id) { const s = await store('games', 'readwrite'); if (s) await req(s.delete(id)); else mem.games.delete(id); changed(); tell({ del: [id] }); },
  async all() { const s = await store('games', 'readonly'); return s ? req(s.getAll()) : [...mem.games.values()]; },
  async ids() { const s = await store('games', 'readonly'); return new Set(s ? await req(s.getAllKeys()) : mem.games.keys()); },
  async count() { const s = await store('games', 'readonly'); return s ? req(s.count()) : mem.games.size; },
  async clear() { const ids = [...await this.ids()]; const s = await store('games', 'readwrite'); if (s) await req(s.clear()); else mem.games.clear(); changed(); tell({ del: ids }); },
  async blob(k) { const s = await store('blobs', 'readonly'); return s ? req(s.get(k)) : mem.blobs.get(k); },
  async setBlob(k, v) { const s = await store('blobs', 'readwrite'); if (s) await req(s.put(v, k)); else mem.blobs.set(k, v); },
  async delBlob(k) { const s = await store('blobs', 'readwrite'); if (s) await req(s.delete(k)); else mem.blobs.delete(k); },
};
export const pack = an => an.map(a => a === undefined ? 0 : a);
export const unpack = (an, n) => (an && an.length === n) ? an.map(a => a === 0 ? undefined : a) : new Array(n).fill(undefined);
