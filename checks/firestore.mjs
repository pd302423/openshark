// Delay one listener to exercise both possible orders of the first snapshots.
export const initializeFirestore = () => ({});
export const Timestamp = { fromMillis: t => t };
export const doc = (...path) => path.at(-1);
export const collection = () => 'games';
export const where = () => null;
export const query = collection => collection;
export const setDoc = async () => {};
export const serverTimestamp = () => 1;

export function onSnapshot(key, receive) {
  const timer = setTimeout(async () => {
    if (key === 'games') {
      const { meta, parseGame } = await import('https://openshark.test/js/pgn.js');
      const game = meta(parseGame(window.existing), 'chess.com');
      const data = () => ({ u: { toMillis: () => 1 }, j: JSON.stringify(game) });
      receive({ docChanges: () => [{ type: 'added', doc: { id: game.id, data } }] });
    } else {
      receive({ exists: () => true, data: () => ({ me: ['Alice'] }) });
    }
  }, key === window.first ? 30 : 220);
  return () => clearTimeout(timer);
}

export function writeBatch() {
  const batch = [];
  return {
    set(id, data) { batch.push(JSON.parse(data.j)); },
    async commit() {
      window.uploads.push(...batch);
      // Analysis may finish before the PGN write is acknowledged.
      if (window.uploads.length === 1) await new Promise(resolve => setTimeout(resolve, 2000));
    },
  };
}
