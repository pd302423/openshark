// Delay one listener to exercise both possible orders of the first snapshots.
export const initializeFirestore = () => ({});
export const Timestamp = { fromMillis: t => t };
export const doc = (...path) => path.at(-1);
export const collection = () => 'games';
export const where = () => null;
export const query = collection => collection;
export const setDoc = async () => {};
export const serverTimestamp = () => 1;

export function onSnapshot(key, options, receive) {
  if (typeof options === 'function') receive = options;
  if (key === 'games') window.receiveGames = receive;
  const deliver = async () => {
    if (key === 'games') {
      const { meta, parseGame } = await import('https://openshark.test/js/pgn.js');
      const game = meta(parseGame(window.existing), 'chess.com');
      const data = () => ({ u: { toMillis: () => 1 }, j: JSON.stringify(game) });
      receive({ metadata: { fromCache: false }, docChanges: () => [{ type: 'added', doc: { id: game.id, data } }] });
    } else {
      receive({ metadata: { fromCache: false }, exists: () => true, data: () => ({ me: ['Alice'] }) });
    }
  };
  if (window.holdSnapshots) {
    (window.releaseSnapshots ||= {})[key] = deliver;
    return () => { delete window.releaseSnapshots[key]; };
  }
  const timer = setTimeout(deliver, key === window.first ? 30 : 220);
  return () => clearTimeout(timer);
}

export async function getDocs() {
  const { meta, parseGame } = await import('https://openshark.test/js/pgn.js');
  const game = meta(parseGame(window.existing), 'chess.com');
  return { docs: [{ id: game.id, data: () => ({ u: { toMillis: () => 1 }, j: JSON.stringify(game) }) }] };
}
export const getDocsFromServer = () => window.readRecent ? window.readRecent() : getDocs();

export function writeBatch() {
  const batch = [];
  return {
    set(id, data) { batch.push(JSON.parse(data.j)); window.batchSets = (window.batchSets || 0) + 1; },
    async commit() {
      window.batchAttempts = (window.batchAttempts || 0) + 1;
      (window.batchLog ||= []).push({ attempt:window.batchAttempts, ids:batch.map(r=>r.id), failing:!!(window.failNextBatch || window.failAllBatches) });
      if (window.failNextBatch || window.failAllBatches) { window.failNextBatch = false; throw new Error('simulated Firestore write failure'); }
      window.uploads.push(...batch);
      // Analysis may finish before the PGN write is acknowledged.
      if (window.uploads.length === 1) await new Promise(resolve => setTimeout(resolve, 2000));
    },
  };
}
