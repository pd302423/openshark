// Pure OpenShark export parsing and queries, usable in Node or a bundled worker.
import chess from 'chess.js';
import { parseGame, splitGames } from '../js/pgn.js';
globalThis.Chess ||= chess.Chess;
export class LibraryError extends Error {
  constructor(message) { super(message); this.publicMessage = message; }
}
const fail = message => { throw new LibraryError(message); };
const MAX_BYTES = 50_000_000, MAX_GAMES = 5000, MAX_PGN = 200_000;
const nameOk = s => typeof s === 'string' && /^[\w-]{1,40}$/.test(s);
const idOk = s => typeof s === 'string' && /^[a-z0-9]{1,32}$/.test(s);
const text = (s, n = 100) => typeof s === 'string' ? s.slice(0, n) : '';
const num = n => Number.isFinite(n) && n >= 0 ? n : null;
const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function parseLibrary(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).byteLength > MAX_BYTES) fail('Library exceeds 50 MB.');
  raw = raw.replace(/^\uFEFF/, '');
  let rows, me = [];
  if (/^\s*\{/.test(raw)) {
    let j;
    try { j = JSON.parse(raw); } catch { fail('Invalid library JSON.'); }
    if (!['openshark', 'chess-game-review'].includes(j?.app) || j.v !== 1 || !Array.isArray(j.games))
      fail('Expected an OpenShark version 1 library export.');
    rows = j.games;
    me = Array.isArray(j.me) ? j.me.filter(nameOk) : [];
  } else rows = splitGames(raw);
  if (rows.length > MAX_GAMES) fail('Library exceeds 5,000 games.');
  const games = [], ids = new Set();
  for (const row of rows) {
    const pgn = typeof row === 'string' ? row : row?.pgn;
    if (typeof pgn !== 'string' || pgn.length > MAX_PGN) fail('Library contains an invalid or oversized PGN.');
    let g;
    try { g = parseGame(pgn); } catch { fail('Library contains an unreadable PGN.'); }
    const id = typeof row === 'object' && idOk(row.id) ? row.id : g.id;
    if (ids.has(id)) continue;
    ids.add(id);
    const H = g.H, r = typeof row === 'object' ? row : {};
    games.push({ id, pgn, white:text(H.White || r.white || 'White'), black:text(H.Black || r.black || 'Black'),
      date:text(H.UTCDate || H.Date || r.date, 20).replace(/\./g, '-'),
      result:['1-0','0-1','1/2-1/2','*'].includes(H.Result || r.result) ? H.Result || r.result : '*',
      source:['chess.com','lichess','pgn'].includes(r.src) ? r.src : 'pgn',
      speed:text(r.speed, 30), opening:text(r.opening || H.Opening, 120), plies:g.moves.length,
      sum:r.sum && typeof r.sum === 'object' ? r.sum : null,
      review:Array.isArray(r.an) ? { app:'openshark-review', v:1, id, pgn, an:r.an,
        depth:r.depth, engine:r.engine } : null });
  }
  return { games, me };
}
function userName(username, me, required = false, defaultUsername) {
  const u = username ?? defaultUsername ?? (me.length === 1 ? me[0] : undefined);
  if (u === undefined || u === '') { if (required) fail('Set a username to identify your side.'); return null; }
  if (!nameOk(u)) fail('Invalid username.');
  return u;
}
function side(g, u) {
  const w = same(g.white, u), b = same(g.black, u);
  return w && b ? 'ambiguous' : w ? 'w' : b ? 'b' : null;
}
function metadata(g) {
  const { id, white, black, date, result, source, speed, opening, plies } = g;
  return { id, white, black, date, result, source, speed, opening, plies, analysed:!!g.sum };
}
function analysis(g) {
  if (!g.sum) return null;
  const s = g.sum, both = v => ({ w:num(v?.w), b:num(v?.b) });
  return { accuracy:both(s.acc), centipawnLoss:both(s.acpl), counts:{
    w:safeCounts(s.cnt?.w), b:safeCounts(s.cnt?.b) } };
}
const CLASSES = ['brilliant','great','best','excellent','good','book','inaccuracy','mistake','miss','blunder','forced','tricky'];
function safeCounts(obj) {
  return Object.fromEntries(CLASSES.filter(k => num(obj?.[k]) !== null).map(k => [k, num(obj[k])]));
}
export function listGamesFrom({ games, me }, { limit = 25, offset = 0, username, source, result, speed, query } = {}, defaultUsername) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > MAX_GAMES)
    fail('Invalid pagination. Use limit 1–100 and offset 0–5000.');
  for (const x of [source, result, speed, query]) if (x != null && (typeof x !== 'string' || x.length > 100)) fail('Invalid game filter.');
  const u = userName(username, me, false, defaultUsername);
  const q = (query || '').toLowerCase();
  const filtered = games.filter(g => (!u || side(g, u)) && (!source || g.source === source) &&
    (!result || g.result === result) && (!speed || g.speed === speed) &&
    (!q || [g.white, g.black, g.opening].some(s => s.toLowerCase().includes(q))))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return { total:filtered.length, offset, limit, games:filtered.slice(offset, offset + limit).map(metadata) };
}
export function getGameFrom({ games }, id, { includePgn = false } = {}) {
  if (!idOk(id) || typeof includePgn !== 'boolean') fail('Invalid game request.');
  const g = games.find(r => r.id === id);
  if (!g) fail('Game not found.');
  return { ...metadata(g), analysis:analysis(g), ...(includePgn ? { pgn:g.pgn } : {}) };
}
export function getReviewPgnFrom(library, id) {
  return getGameFrom(library, id, { includePgn:true }).pgn;
}
const ADVICE = {
  hung:'Before moving, check which pieces your opponent can capture and whether they are defended.',
  'fork-allowed':'Look for enemy checks and knight forks before committing to a move.',
  'material-allowed':'Practise short forcing lines, checking captures and threats on both sides.',
  'mate-allowed':'Review king safety and look for forcing checks against your king.',
  'mate-missed':'Practise spotting mating sequences starting with checks.',
  'capture-missed':'Scan for loose enemy pieces before choosing a quiet move.',
  'fork-missed':'Practise finding moves that attack two targets at once.',
  'material-missed':'Calculate forcing captures and checks before selecting a move.',
  positional:'Review plans and piece activity in the positions where your evaluation dropped.'
};
export function improvementReportFrom({ games, me }, { username } = {}, defaultUsername) {
  const u = userName(username, me, true, defaultUsername);
  const matching = games.filter(g => side(g, u)), ambiguous = matching.filter(g => side(g, u) === 'ambiguous').length;
  const analysed = matching.filter(g => side(g, u) !== 'ambiguous' && g.sum);
  const counts = {}, causes = {}, examples = [];
  let total = 0, n = 0;
  for (const g of analysed) {
    const c = side(g, u), acc = g.sum.acc?.[c];
    if (Number.isFinite(acc) && acc >= 0 && acc <= 100) { total += acc; n++; }
    for (const [k, v] of Object.entries(safeCounts(g.sum.cnt?.[c]))) counts[k] = (counts[k] || 0) + v;
    for (const [k, v] of Object.entries(g.sum.tags?.[c] || {})) if (ADVICE[k] && num(v) !== null) causes[k] = (causes[k] || 0) + v;
    for (const b of Array.isArray(g.sum.bad) ? g.sum.bad : []) {
      if (typeof b?.f !== 'string' || b.f.split(' ')[1] !== c || !CLASSES.includes(b.c) || !Number.isInteger(b.k) || b.k < 0 || b.k >= g.plies) continue;
      examples.push({ id:g.id, side:c, ply:b.k, classification:b.c, loss:num(b.loss) });
    }
  }
  return { username:u, coverage:{ matched:matching.length, analysed:analysed.length, ambiguous },
    accuracy:n ? Math.round(total / n * 10) / 10 : null, counts,
    weaknesses:Object.entries(causes).filter(([, v]) => v > 0).sort((a,b) => b[1]-a[1]).slice(0, 5)
      .map(([code,count]) => ({ code, count, advice:ADVICE[code] })),
    examples:examples.sort((a,b) => (b.loss || 0)-(a.loss || 0)).slice(0, 5) };
}
