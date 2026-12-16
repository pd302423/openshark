// Chess helpers on top of chess.js 0.10.3 (global Chess): scores, material, exchanges, SAN with move numbers.
export const FL = 'abcdefgh';
export const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }, SV = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 50 };
export const NM = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const GL = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
export const GLW = { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' };

export const C = f => { const c = new Chess(); if (f && !c.load(f)) return null; return c; };
export const uo = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
export const stm = f => f.split(' ')[1];
export const oth = c => c === 'w' ? 'b' : 'w';
export const wp = cp => 1 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp))));
// engine score: number = centipawns, '#3' / '#-2' = mate, from the side to move
export const sc = x => typeof x === 'number' ? { cp: x } : (typeof x === 'string' && x[0] === '#') ? { mate: +x.slice(1) } : { cp: 0 };
export const Wof = s => s.mate != null ? (s.mate > 0 ? 1 : 0) : wp(s.cp);
export const neg = s => typeof s === 'number' ? -s : (s[1] === '-' ? '#' + s.slice(2) : '#-' + (+s.slice(1) - 1));
export const cpOf = s => s.mate != null ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp));
export function rec(m) { return { san: m.san, uci: m.from + m.to + (m.promotion || ''), from: m.from, to: m.to, piece: m.piece, captured: m.captured, flags: m.flags, color: m.color, promotion: m.promotion }; }

const TM = new Map();
export function term(f) {
  if (!TM.has(f)) { const c = C(f); TM.set(f, !c ? '' : c.in_checkmate() ? 'mate' : c.in_stalemate() ? 'stale' : c.in_draw() ? 'draw' : ''); if (TM.size > 5000) TM.clear(); }
  return TM.get(f);
}
// win chance for the side to move; a = engine result or null for a finished position
export function Wstm(a, f) { if (a === null) return term(f) === 'mate' ? 0 : 0.5; return Wof(sc(a[0])); }
// White's win chance at ply i of a game
export function Ww(g, i) { const a = g.an[i]; if (a === undefined) return null; const w = Wstm(a, g.fens[i]); return stm(g.fens[i]) === 'w' ? w : 1 - w; }
// White's centipawns at ply i (mate = ±1000)
export function cpW(g, i) {
  const a = g.an[i], f = g.fens[i]; if (a === undefined) return null;
  if (a === null) { const t = term(f); return t === 'mate' ? (stm(f) === 'w' ? -1000 : 1000) : 0; }
  const v = cpOf(sc(a[0])); return stm(f) === 'w' ? v : -v;
}
// '+1.3', '−0.4', 'M3', '−M2', '1-0'
export function evStr(a, f) {
  if (a === undefined) return '';
  const t = stm(f);
  if (a === null) { const k = term(f); return k === 'mate' ? (t === 'w' ? '0-1' : '1-0') : '½-½'; }
  return scoreStr(a[0], t);
}
export function scoreStr(raw, t) {
  const s = sc(raw), g = t === 'w' ? 1 : -1;
  if (s.mate != null) { const m = s.mate * g; return (m > 0 ? 'M' : '−M') + Math.abs(m); }
  const v = s.cp * g / 100; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(Math.abs(v) >= 10 ? 0 : 1);
}
export function mat(f, side) { let s = 0; for (const ch of f.split(' ')[0]) { const t = ch.toLowerCase(); if (VAL[t]) s += ((ch === t) === (side === 'b') ? 1 : -1) * VAL[t]; } return s; }
// pieces captured so far, from a FEN: { w: ['p','n'], b: [...] } = pieces of that colour that are gone
export function captured(f, from) {
  const count = x => { const h = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } }; for (const ch of x.split(' ')[0]) { const t = ch.toLowerCase(); if (h.w[t] != null) h[ch === t ? 'b' : 'w'][t]++; } return h; };
  // from: the starting position, for games that do not begin from the usual set-up
  const full = { p: 8, n: 2, b: 2, r: 2, q: 1 }, start = from ? count(from) : { w: full, b: full }, have = count(f);
  const out = { w: [], b: [] };
  for (const s of ['w', 'b']) for (const t of ['q', 'r', 'b', 'n', 'p']) { const d = Math.max(0, start[s][t] - have[s][t]); for (let i = 0; i < d; i++) out[s].push(t); }
  return out;
}
// static exchange on a square: what the side to move gains by capturing there
export function see(f, sq) {
  const c = C(f); if (!c) return 0; const t = c.get(sq); if (!t) return 0;
  const caps = () => c.moves({ verbose: true }).filter(m => m.to === sq && m.flags.indexOf('c') >= 0);
  const low = a => a.reduce((x, y) => SV[y.piece] < SV[x.piece] ? y : x);
  let cs = caps(); if (!cs.length) return 0;
  const g = [VAL[t.type]]; let d = 0, m = low(cs), cur = SV[m.promotion || m.piece]; c.move(m);
  while (d < 24) { cs = caps(); if (!cs.length) break; d++; g[d] = cur - g[d - 1]; m = low(cs); cur = SV[m.promotion || m.piece]; c.move(m); }
  while (d > 0) { g[d - 1] = -Math.max(-g[d - 1], g[d]); d--; }
  return g[0];
}
// material change for `side` along an engine line, stopping when the captures stop
export function swing(f, pv, side) {
  const c = C(f); if (!c || !pv.length) return 0; const b = mat(f, side); let v = b;
  for (let i = 0; i < Math.min(pv.length, 8); i++) {
    const r = c.move(uo(pv[i])); if (!r) break; v = mat(c.fen(), side);
    const nx = pv[i + 1]; if (i >= 1 && !r.captured && !(nx && c.get(nx.slice(2, 4)))) break;
  }
  return v - b;
}
export function flipF(f) { const p = f.split(' '); p[1] = oth(p[1]); p[3] = '-'; const s = p.join(' '); return C(s) ? s : null; }
export function sqOf(f, side) {
  const out = [];
  f.split(' ')[0].split('/').forEach((r, ri) => { let fi = 0; for (const ch of r) { if (/\d/.test(ch)) { fi += +ch; continue; } if ((ch === ch.toLowerCase() ? 'b' : 'w') === side) out.push(FL[fi] + (8 - ri)); fi++; } });
  return out;
}
export function kingSq(f, side) { const c = C(f); return sqOf(f, side).find(q => { const p = c.get(q); return p && p.type === 'k'; }); }

/* ---------- notation ---------- */
export const moveNo = f => +(f.split(' ')[5] || 1);
// '14. Rd1' or '14...Qe6'
export const numSan = (f, san) => moveNo(f) + (stm(f) === 'w' ? '. ' : '... ') + san;
export function sanOf(f, u) { const c = C(f), m = c && u && c.move(uo(u)); return m ? m.san : (u || ''); }
// an engine line as moves: [{san, uci, f (before), fa (after), m}]
export function pvMoves(f, pv, max = 12) {
  const c = C(f), out = []; if (!c) return out;
  for (const u of (Array.isArray(pv) ? pv : String(pv || '').split(' ')).slice(0, max)) {
    if (!u) break; const b = c.fen(), m = c.move(uo(u)); if (!m) break;
    out.push({ san: m.san, uci: u, f: b, fa: c.fen(), m: rec(m) });
  }
  return out;
}
// '16. Qb8+ Nxb8 17. Rd8#'
export function lineText(f, pv, max = 8) {
  return pvMoves(f, pv, max).map((x, i) => (stm(x.f) === 'w' ? moveNo(x.f) + '. ' : i === 0 ? moveNo(x.f) + '... ' : '') + x.san).join(' ');
}
export function figSan(san, color) {
  const map = color === 'w' ? GLW : GL;
  return san.replace(/^[KQRBN]/, ch => map[ch.toLowerCase()]).replace(/=([QRBN])/, (_, p) => '=' + map[p.toLowerCase()]);
}

/* ---------- plain-English pieces, from the reader's point of view ---------- */
let ME = null;               // the colour the reader played, or null
export function setMe(c) { ME = c || null; }
export const getMe = () => ME;
export function own(s) { if (!ME) return s === 'w' ? 'White’s' : 'Black’s'; return s === ME ? 'your' : 'their'; }
export function subj(s) { if (!ME) return s === 'w' ? 'White' : 'Black'; return s === ME ? 'you' : 'they'; }
export function obj(s) { if (!ME) return s === 'w' ? 'White' : 'Black'; return s === ME ? 'you' : 'them'; }
export const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
export const andList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
// 'knight on c3', 'pawn on e5'
export const pieceAt = (f, sq) => { const c = C(f), p = c && c.get(sq); return (p ? NM[p.type] : 'piece') + ' on ' + sq; };
// pieces attacked by the piece that just moved with move u, if it hits two or more valuable targets
export function fork(f, u) {
  const c = C(f), m = c && u && c.move(uo(u)); if (!m) return '';
  const fa = c.fen(), fl = flipF(fa); if (!fl) return '';
  // one entry per target square: a pawn on the 7th rank has four capturing moves per target, one per promotion piece
  const seen = new Set(), t = C(fl).moves({ square: m.to, verbose: true }).filter(q => q.captured && (q.captured === 'k' || VAL[q.captured] >= 3) && !seen.has(q.to) && seen.add(q.to));
  if (t.length < 2) return '';
  t.sort((a, b) => SV[b.captured] - SV[a.captured]);
  return own(oth(m.color)) + ' ' + andList(t.map(q => q.captured === 'k' ? 'king' : NM[q.captured] + ' on ' + q.to));
}

// Opening positions ignore clocks. chess.js 0.10 records the en passant
// target on every double push, even when no legal capture is available.
export function positionKey(fen) {
  const [board, turn, rights, target] = fen.split(' ');
  let ep = '-';
  if (target !== '-') {
    const c = C(fen);
    const file = FL.indexOf(target[0]);
    for (const i of [file - 1, file + 1]) {
      if (!FL[i]) continue;
      const square = FL[i] + (turn === 'w' ? '5' : '4');
      const p = c.get(square);
      if (p?.color === turn && p.type === 'p' &&
          c.moves({ square, verbose: true }).some(m => m.flags.includes('e'))) {
        ep = target;
        break;
      }
    }
  }
  return [board, turn, rights, ep].join(' ');
}
