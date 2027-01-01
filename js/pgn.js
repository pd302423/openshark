// PGN reading and writing.
import { rec, stm, moveNo, evStr } from './chessx.js';
import { openingOf } from './book.js';

const RESULT = /^(1-0|0-1|1\/2-1\/2|\*)$/;

// Splitting and reading must agree on which results belong to the main line.
// Match whole tags and comments so their contents never count as moves or variations.
function* mainLine(src) {
  // The second alternative keeps an incomplete tag together at the end of a download chunk.
  const tokens = /\[\s*(\w+)\s*"((?:[^"\\]|\\.)*)"\s*\]|\[\s*\w*\s*(?:"(?:[^"\\]|\\.)*(?:\\|"\s*)?)?$|\{[^}]*\}?|;[^\n]*|[()}]|\*|[^\s{}();*\[]+|\[/g;
  let depth = 0;
  for (const token of src.matchAll(tokens)) {
    const word = token[0];
    if (word === '(') depth++;
    else if (word === ')') depth = Math.max(0, depth - 1);
    else if (!depth && word !== '}' && word[0] !== ';') yield token;
  }
}

// A new game starts at a tag after move text, or at the first move after a result.
export function splitGames(t) {
  t = String(t || '').replace(/\r/g, '').replace(/^\uFEFF/, '');
  const out = [];
  let start = 0, moves = false, ended = false;
  for (const token of mainLine(t)) {
    const [word, tag] = token;
    if (word[0] === '{') continue;
    if ((tag && moves) || (ended && /^(?:1\.(?!\d)|[a-hKQRBNO])/.test(word))) {
      out.push(t.slice(start, token.index).trimEnd());
      start = token.index;
      moves = ended = false;
    }
    if (!tag) moves = true;
    if (RESULT.test(word)) ended = true;
  }
  // Keep the final fragment intact: streaming imports append the next chunk to it.
  const last = t.slice(start);
  if (last.trim()) out.push(last);
  return out;
}
const toSec = s => s.split(':').reduce((a, v) => a * 60 + parseFloat(v), 0);
export function hsh(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

// Main line only: variations, NAGs and comments are skipped, except clock times.
export function parseGame(src) {
  const H = {}, toks = [];
  for (const [word, tag, value] of mainLine(src)) {
    if (tag) {
      if (tag !== 'Result' || RESULT.test(value)) H[tag] = value.replace(/\\(.)/g, '$1');
      continue;
    }
    if (word[0] === '{') { toks.push({ c: word }); continue; }
    if (RESULT.test(word)) { H.Result ||= word; continue; }
    if (/^\$\d+$/.test(word)) continue;
    const mv = word.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (mv) toks.push({ m: mv });
  }
  if (H.Variant && !/^(standard|chess)$/i.test(H.Variant)) throw new Error('This is a ' + H.Variant + ' game. Only standard chess can be reviewed.');
  const ch = new Chess();
  if (H.FEN && !ch.load(H.FEN)) throw new Error('The starting position in this PGN could not be read.');
  const moves = [], fens = [ch.fen()];
  for (const t of toks) {
    if (t.c != null) { const k = t.c.match(/%clk\s+([\d:.]+)/); if (k && moves.length) moves[moves.length - 1].clk = toSec(k[1]); continue; }
    const san = /^[0O]-[0O](-[0O])?/.test(t.m) ? t.m.replace(/0/g, 'O') : t.m;
    const r = ch.move(san, { sloppy: true });
    if (!r) throw new Error('Move ' + (Math.floor(moves.length / 2) + 1) + ' (' + t.m + ') is not a legal move there.');
    moves.push(rec(r)); fens.push(ch.fen());
  }
  if (!moves.length) throw new Error('No moves were found in this PGN.');
  const url = gameUrl(H);
  const id = url ? hsh(url) : hsh([H.White, H.Black, H.Date, H.UTCTime || H.StartTime || '', moves.map(m => m.uci).join('')].join('|'));
  return { H, moves, fens, src, id };
}
export function gameUrl(H) {
  if (H.Link && /^https:\/\/(www\.)?chess\.com\//.test(H.Link)) return H.Link;
  if (H.Site && /^https:\/\/lichess\.org\/\w{8}/.test(H.Site)) return H.Site.slice(0, 28);
  return '';
}
// Fast game ID from Link/Site headers without replaying moves in chess.js.
export function fastGameId(pgn) {
  if (typeof pgn !== 'string') return '';
  const head = pgn.split(/\r?\n\r?\n/, 1)[0];
  let Link = '', Site = '';
  for (const [, tag, val] of head.matchAll(/^\[\s*(Link|Site)\s+"([^"\\]*)"\s*\]/gm)) {
    if (tag === 'Link') Link = val;
    else if (tag === 'Site') Site = val;
  }
  const url = gameUrl({ Link, Site });
  return url ? hsh(url) : '';
}
export function hdrOpening(H) {
  if (H.Opening && H.Opening !== '?') return H.Opening;
  if (H.ECOUrl) { try { return slugName(decodeURIComponent(H.ECOUrl.split('/').pop())); } catch (e) { /* bad URL */ } }
  return '';
}
// chess.com gives the opening as a URL slug ("Kings-Pawn-Opening-Kings-Knight-Variation"); restore the usual spelling
const HYPH = ['Caro Kann', 'Nimzo Indian', 'Bogo Indian', 'Smith Morra', 'Nimzowitsch Larsen', 'Neo Grunfeld', 'Richter Rauzer', 'Schliemann Jaenisch', 'Max Lange', 'Sveshnikov Kalashnikov'];
function slugName(s) {
  let t = s.replace(/-/g, ' ').replace(/\s\d+\..*$/, '').replace(/\s+/g, ' ').trim();
  for (const h of HYPH) t = t.replace(new RegExp('\\b' + h + '\\b', 'g'), h.replace(' ', '-'));
  t = t.replace(/\b(King|Queen|Bishop|Bird|Alekhine|Petrov|Owen|Larsen)s\b/g, '$1’s');
  return t.replace(/^(.*?\b(?:Opening|Defense|Defence|Gambit Declined|Gambit Accepted|Gambit(?! Declined| Accepted)|Game|Attack|System))(?= \S)/, '$1:');
}
// time control -> { base, inc } in seconds, daily games -> { daily: true }
export function tcOf(tc) {
  tc = String(tc || '');
  if (/^1\/\d+/.test(tc)) return { daily: true };
  const m = tc.match(/^(\d+)(?:\+(\d+))?$/);
  return m ? { base: +m[1], inc: +(m[2] || 0) } : null;
}
export function speedOf(tc, event) {
  const t = tcOf(tc);
  if (!t) return /correspondence|daily/i.test(event || '') ? 'daily' : 'other';
  if (t.daily) return 'daily';
  const e = t.base + 40 * t.inc;
  return e < 180 ? 'bullet' : e < 480 ? 'blitz' : e < 1500 ? 'rapid' : 'classical';
}
export const tcLabel = tc => { const t = tcOf(tc); if (!t) return ''; if (t.daily) return 'Daily'; const m = t.base / 60; return (m >= 1 ? (Number.isInteger(m) ? m : m.toFixed(1)) + ' min' : t.base + ' s') + (t.inc ? ' + ' + t.inc + ' s' : ''); };

// The record stored in the library for a parsed game.
export function meta(g, source) {
  const H = g.H, d = (H.UTCDate || H.Date || '').replace(/\./g, '-');
  const opening = openingOf(g);
  return {
    id: g.id, pgn: g.src, src: source || 'pgn',
    white: H.White || 'White', black: H.Black || 'Black',
    welo: +H.WhiteElo || null, belo: +H.BlackElo || null,
    date: /^\d{4}-\d\d-\d\d$/.test(d) ? d : '', time: H.UTCTime || H.StartTime || '',
    result: H.Result || '*', tc: H.TimeControl || '', speed: speedOf(H.TimeControl, H.Event),
    eco: H.ECO || opening.eco, opening: hdrOpening(H) || opening.name, term: H.Termination || '', url: gameUrl(H),
    plies: g.moves.length, added: Date.now(), an: null, sum: null,
  };
}

// Export the source text without regenerating moves, comments or variations.
// A result inside a comment or side line cannot terminate the main line.
export function libraryPgn(records) {
  const games = records.map(r => {
    let src = r.pgn.trim(), tagged = false, header = '';
    const markers = [];
    for (const token of mainLine(src)) {
      const [word, tag, value] = token;
      if (tag) tagged = true;
      if (tag === 'Result' && RESULT.test(value)) header = value;
      if (RESULT.test(word)) markers.push(token);
    }
    const result = header || markers[0]?.[0] || (RESULT.test(r.result) ? r.result : '*');
    // Work from the end so earlier offsets stay valid. A separate line
    // puts an appended marker outside any trailing semicolon comment.
    if (!markers.length) src += '\n' + result;
    for (let i = markers.length - 1; i >= 0; i--) {
      const t = markers[i];
      const space = !i && t.index > 0 && !/\s/.test(src[t.index - 1]) && result !== '*' ? ' ' : '';
      src = src.slice(0, t.index) + space + (i ? '' : result) + src.slice(t.index + t[0].length);
    }
    return records.length > 1 && !tagged ? '[Event "?"]\n\n' + src : src;
  });
  return games.length ? games.join('\n\n') + '\n' : '';
}

// PGN with the engine's evaluations and move ratings as comments and NAGs.
const NAG = { brilliant: '$3', great: '$1', inaccuracy: '$6', mistake: '$2', miss: '$2', blunder: '$4' };
const LBL = { tricky: 'Tricky', brilliant: 'Brilliant', great: 'Great move', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', inaccuracy: 'Inaccuracy', mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder', forced: 'Forced' };
export function annotatedPgn(g, best) {
  const H = Object.assign({ Result: '*' }, g.H, { Annotator: 'OpenShark' });
  let s = Object.entries(H).map(([k, v]) => '[' + k + ' "' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]').join('\n') + '\n\n';
  const parts = [];
  g.moves.forEach((m, k) => {
    const f = g.fens[k];
    if (stm(f) === 'w' || k === 0) parts.push(moveNo(f) + (stm(f) === 'w' ? '.' : '...'));
    parts.push(m.san + (g.cls && NAG[g.cls[k]] ? ' ' + NAG[g.cls[k]] : ''));
    const c = [], a = g.an[k + 1];
    if (a) { const e = evStr(a, g.fens[k + 1]); if (/^[+−-]?\d/.test(e)) c.push('[%eval ' + e.replace('−', '-').replace('+', '') + ']'); else if (/M/.test(e)) c.push('[%eval #' + e.replace('−M', '-').replace('M', '') + ']'); }
    if (m.clk != null) { const t = m.clk, hh = Math.floor(t / 3600), mm = Math.floor(t % 3600 / 60), ss = (t % 60).toFixed(1); c.push('[%clk ' + hh + ':' + String(mm).padStart(2, '0') + ':' + ss.padStart(4, '0') + ']'); }
    if (g.cls && g.cls[k] && LBL[g.cls[k]] && !/best|excellent|good|book|forced/.test(g.cls[k])) c.push(LBL[g.cls[k]] + (best && best[k] ? '. Best was ' + best[k] : ''));
    if (c.length) parts.push('{ ' + c.join(' ') + ' }');
  });
  parts.push(g.H.Result || '*');
  let line = '';
  for (const p of parts) { if ((line + ' ' + p).length > 80) { s += line.trim() + '\n'; line = ''; } line += ' ' + p; }
  return s + line.trim() + '\n';
}
