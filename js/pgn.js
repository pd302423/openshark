// PGN reading and writing.
import { rec, stm, moveNo, evStr } from './chessx.js';

// A new game starts at a tag line that follows move text, or at "1." after a game's result.
// (Not only at [Event]: some programs leave that tag out, and games pasted without tags follow on.)
export function splitGames(t) {
  t = String(t || '').replace(/\r/g, '').replace(/^\uFEFF/, '');
  const out = []; let cur = [], moves = false, ended = false, depth = 0;
  const push = () => { const g = cur.join('\n'); if (g.trim()) out.push(g); cur = []; moves = false; ended = false; };
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (!depth && /^\[\w+\s+"/.test(l)) { if (moves) push(); cur.push(line); continue; }
    if (l && !depth && ended && /^1\.(?!\d)/.test(l)) push();
    cur.push(line);
    if (l) {
      moves = true;
      for (const ch of l) { if (ch === '{') depth++; else if (ch === '}') depth = Math.max(0, depth - 1); }
      if (!depth && /(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)$/.test(l)) ended = true;
    }
  }
  push();
  return out;
}
const toSec = s => s.split(':').reduce((a, v) => a * 60 + parseFloat(v), 0);
export function hsh(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

// Main line only: variations, NAGs and comments are skipped, except clock times.
export function parseGame(src) {
  const H = {};
  const body = src.replace(/\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g, (m, k, v) => { H[k] = v.replace(/\\(.)/g, '$1'); return ' '; });
  if (H.Variant && !/^(standard|chess)$/i.test(H.Variant)) throw new Error('This is a ' + H.Variant + ' game. Only standard chess can be reviewed.');
  const toks = []; let i = 0, d = 0; const n = body.length;
  while (i < n) {
    const c = body[i];
    if (c === '{') { let j = body.indexOf('}', i); if (j < 0) j = n; if (!d) toks.push({ c: body.slice(i + 1, j) }); i = j + 1; continue; }
    if (c === ';') { let j = body.indexOf('\n', i); if (j < 0) j = n; i = j + 1; continue; }
    if (c === '(') { d++; i++; continue; }
    if (c === ')') { d = Math.max(0, d - 1); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    let j = i; while (j < n && !/[\s{}();]/.test(body[j])) j++;
    const w = body.slice(i, j); i = j;
    if (d || /^\$\d+$/.test(w) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(w)) continue;
    const mv = w.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (mv) toks.push({ m: mv });
  }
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
  return {
    id: g.id, pgn: g.src, src: source || 'pgn',
    white: H.White || 'White', black: H.Black || 'Black',
    welo: +H.WhiteElo || null, belo: +H.BlackElo || null,
    date: /^\d{4}-\d\d-\d\d$/.test(d) ? d : '', time: H.UTCTime || H.StartTime || '',
    result: H.Result || '*', tc: H.TimeControl || '', speed: speedOf(H.TimeControl, H.Event),
    eco: H.ECO || '', opening: hdrOpening(H), term: H.Termination || '', url: gameUrl(H),
    plies: g.moves.length, added: Date.now(), an: null, sum: null,
  };
}

// PGN with the engine's evaluations and move ratings as comments and NAGs.
const NAG = { brilliant: '$3', great: '$1', inaccuracy: '$6', mistake: '$2', miss: '$2', blunder: '$4' };
const LBL = { brilliant: 'Brilliant', great: 'Great move', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', inaccuracy: 'Inaccuracy', mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder', forced: 'Forced' };
export function annotatedPgn(g, best) {
  const H = Object.assign({}, g.H, { Annotator: 'Chess Game Review' });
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
