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

export const db = {
  async ok() { return !!(await open()); },
  async get(id) { const s = await store('games', 'readonly'); return s ? req(s.get(id)) : mem.games.get(id); },
  async put(g, quiet) { const s = await store('games', 'readwrite'); if (s) await req(s.put(g)); else mem.games.set(g.id, g); if (!quiet) changed(); return g; },
  async putMany(list) {
    const d = await open();
    if (!d) { for (const g of list) mem.games.set(g.id, g); changed(); return; }
    await new Promise((res, rej) => { const t = d.transaction('games', 'readwrite'), s = t.objectStore('games'); for (const g of list) s.put(g); t.oncomplete = res; t.onerror = () => rej(t.error); });
    changed();
  },
  async del(id) { const s = await store('games', 'readwrite'); if (s) await req(s.delete(id)); else mem.games.delete(id); changed(); },
  async all() { const s = await store('games', 'readonly'); return s ? req(s.getAll()) : [...mem.games.values()]; },
  async ids() { const s = await store('games', 'readonly'); return new Set(s ? await req(s.getAllKeys()) : mem.games.keys()); },
  async count() { const s = await store('games', 'readonly'); return s ? req(s.count()) : mem.games.size; },
  async clear() { const s = await store('games', 'readwrite'); if (s) await req(s.clear()); else mem.games.clear(); changed(); },
  async blob(k) { const s = await store('blobs', 'readonly'); return s ? req(s.get(k)) : mem.blobs.get(k); },
  async setBlob(k, v) { const s = await store('blobs', 'readwrite'); if (s) await req(s.put(v, k)); else mem.blobs.set(k, v); },
  async delBlob(k) { const s = await store('blobs', 'readwrite'); if (s) await req(s.delete(k)); else mem.blobs.delete(k); },
};
export const pack = an => an.map(a => a === undefined ? 0 : a);
export const unpack = (an, n) => (an && an.length === n) ? an.map(a => a === 0 ? undefined : a) : new Array(n).fill(undefined);
