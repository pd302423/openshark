// Live engine lines for the position on the board: several lines at once, shown in notation, searched to a deep fixed depth.
import { $, esc, throttle } from './util.js';
import { S, setS } from './settings.js';
import { engineFor, engineNow } from './engine.js';
import { pvMoves, scoreStr, stm, moveNo, figSan, term } from './chessx.js';

let fen = null, lines = [], st = {}, err = '', cb = {}, lineFen = null, updateT = null;
const COL = ['#3d8fe6', '#3d8fe6', '#3d8fe6'], OP = [0.85, 0.5, 0.32], W = [16, 12, 10];
const fmtN = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0);

export const live = {
  init(o) { cb = o; document.addEventListener('visibilitychange', () => { if (!S.live) return; if (document.hidden) stop(); else start(); }); },
  get on() { return S.live; },
  set(v) { setS('live', v); clearTimeout(updateT); if (v) start(); else { stop(); lines = []; } render(); cb.onArrows && cb.onArrows(); },
  update(f) {
    if (f === fen) return;
    fen = f; lines = []; st = {};
    clearTimeout(updateT);
    if (S.live) {
      stop();
      // Debounce rapid stepping/moves so Stockfish doesn't restart mid-animation.
      updateT = setTimeout(() => { updateT = null; if (S.live && fen === f) start(); }, TOUCH ? 320 : 200);
    }
    render();
  },
  restart() { if (S.live) { stop(); start(); } },
  // the deepest score for the position on the board, from the side to move: a raw engine score (cp or '#n')
  score(f) { return S.live && lineFen === f && fen === f && lines[0] ? lines[0].s : undefined; },
  arrows() {
    if (!S.live || lineFen !== fen) return [];
    return lines.slice(0, 3).map((l, i) => l.pv[0] && { u: l.pv[0], c: COL[i], o: OP[i], w: W[i] }).filter(Boolean);
  },
};
async function start() {
  err = '';
  if (!fen || term(fen) || document.hidden) { stop(); render(); return; }
  try { const e = await engineFor('live'); await e.live(fen, Math.max(1, Math.min(5, S.lines)), onInfo); }
  catch (e) { err = e.message || 'The engine could not start.'; render(); }
}
function stop() { const e = engineNow('live'); if (e) e.liveStop(); }
const TOUCH = globalThis.matchMedia?.('(pointer: coarse)').matches;
const onInfo = (L, s, f) => { if (f !== fen) return; lines = L.filter(Boolean).map(x => ({ s: x.s, pv: x.pv, depth: x.depth })); st = s; lineFen = f; paint(); };
const paint = throttle(() => { render(); cb.onArrows && cb.onArrows(); }, TOUCH ? 360 : 200);

function render() {
  const box = $('#live'); if (!box) return;
  const panel = $('#analysis'); if (panel && panel.hidden && !S.live) return;
  const e = engineNow('live');
  const head = '<div class="lv-hd"><label class="sw"><input type="checkbox" id="lvOn"' + (S.live ? ' checked' : '') + '><span></span>Engine lines</label><span class="lv-st">' +
    (S.live && st.depth ? 'Depth ' + st.depth + ' · ' + fmtN(st.nps) + ' nodes/s' : S.live ? 'Starting…' : 'Off') + (S.live && e ? ' · ' + esc(e.idName || e.name) : '') + '</span></div>';
  let body = '';
  if (S.live && !(panel && panel.hidden)) {
    const t = fen && term(fen);
    if (err) body = '<p class="mu">' + esc(err) + '</p>';
    else if (t) body = '<p class="mu">' + (t === 'mate' ? 'Checkmate.' : t === 'stale' ? 'Stalemate.' : 'Draw.') + ' No moves to analyse.</p>';
    else if (!lines.length || lineFen !== fen) body = '<p class="mu">Thinking…</p>';
    else body = lines.map((l, i) => {
      const mv = pvMoves(fen, l.pv, TOUCH ? 10 : 14), side = stm(fen);
      const toks = mv.map((x, j) => (stm(x.f) === 'w' ? '<span class="no">' + moveNo(x.f) + '.</span>' : j === 0 ? '<span class="no">' + moveNo(x.f) + '…</span>' : '') +
        '<button type="button" class="tk" data-i="' + i + '" data-j="' + j + '">' + esc(S.notation === 'figurine' ? figSan(x.san, x.m.color) : x.san) + '</button>').join('');
      const ev = scoreStr(l.s, side), pos = !/^−/.test(ev);
      return '<div class="ln"><span class="lev ' + (pos ? 'pw' : 'pb') + '">' + esc(ev) + '</span><div class="lmv">' + toks + '</div></div>';
    }).join('');
  }
  box.innerHTML = head + (body ? '<div class="lv-ls">' + body + '</div>' : '');
  box.querySelector('#lvOn').onchange = ev => live.set(ev.target.checked);
  box.onclick = ev => {
    const b = ev.target.closest('button.tk'); if (!b || !cb.onPlay) return;
    const l = lines[+b.dataset.i]; if (!l) return;
    cb.onPlay(fen, l.pv.slice(0, +b.dataset.j + 1));
  };
}
export const renderLive = render;
