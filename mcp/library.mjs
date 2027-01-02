// Read-only access to an operator-selected local export.
import { open } from 'node:fs/promises';
import { LibraryError, parseLibrary, listGamesFrom, getGameFrom, getReviewPgnFrom, improvementReportFrom } from './library-core.mjs';
export { LibraryError };
const fail = message => { throw new LibraryError(message); };
const MAX_BYTES = 50_000_000;
async function load() {
  const path = process.env.OPENSHARK_LIBRARY;
  if (!path) fail('Set OPENSHARK_LIBRARY to a local OpenShark export.');
  let file, raw;
  try {
    file = await open(path, 'r');
    const st = await file.stat();
    if (!st.isFile() || st.size > MAX_BYTES) fail('Library must be a regular file under 50 MB.');
    // Read one extra byte to detect growth after stat.
    const buf = Buffer.alloc(st.size + 1);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await file.read(buf, offset, buf.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > st.size) fail('Library changed while reading. Try again.');
    raw = buf.subarray(0, offset).toString('utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if (e instanceof LibraryError) throw e;
    fail('Could not read the configured library.');
  } finally { await file?.close().catch(() => {}); }
  return parseLibrary(raw);
}
export async function listGames(options = {}) { return listGamesFrom(await load(), options, process.env.OPENSHARK_USERNAME); }
export async function getGame(id, options = {}) { return getGameFrom(await load(), id, options); }
export async function getReviewPgn(id) { return getReviewPgnFrom(await load(), id); }
export async function improvementReport(options = {}) { return improvementReportFrom(await load(), options, process.env.OPENSHARK_USERNAME); }
export async function getSavedReview(id, options = {}) {
  const lib = await load(), row = lib.games.find(g => g.id === id);
  if (!row?.review) fail('No saved analysis found for this game.');
  const { savedReview } = await import('./saved-review.mjs');
  return savedReview(row.review, options);
}
