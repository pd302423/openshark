// The review screen: board, eval bar, players, coach, move list, report and eval graph.
import { $, $$, esc, bus, throttle, fmtClock, fmtDur, niceDate, plural, toast, download, clamp } from './util.js';
import { S, setS, meColor } from './settings.js';
import { C, uo, rec, stm, oth, term, Wstm, Ww, cpW, evStr, scoreStr, sc, Wof, neg, numSan, sanOf, pvMoves, figSan, captured, mat, kingSq, setMe, getMe, moveNo, GL, VAL } from './chessx.js';
import { CL, ORD, BAD, KEY, LISTED, FINE, art, rate, reviewGame, isDone, keyMoments, PHASES } from './classify.js';
import { why, note, headline, TAGS } from './coach.js';
import { talk, CRAB_SVG } from './crab.js';
import { voice, voiceOptions, MODEL_MB } from './voice.js';
import { parseGame, annotatedPgn, tcLabel } from './pgn.js';
import { BK, bookKey } from './book.js';
import { Board, pieceUrl } from './board.js';
import { play, kindFor } from './sound.js';
import { analyzer, evx } from './analyzer.js';
import { PRESETS, perPos, listEngines } from './engine.js';
import { db, unpack } from './store.js';
import { live, renderLive } from './live.js';

// the game on screen goes ahead of everything queued before it, even another game you opened earlier
let pri = 10; const front = () => ++pri;
let pq = null;   // the puzzle series this retry belongs to (stats → practise), or null
let G = null, ply = 0, vr = null, mode = 'review', rt = null, flip = false, board = null, hoverI = null;
const badge = (c, big) => c && CL[c] ? '<span class="bg' + (big ? ' l' : '') + '" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '" title="' + CL[c].n + '">' + CL[c].s + '</span>' : '';
const sanTxt = m => esc(S.notation === 'figurine' ? figSan(m.san, m.color) : m.san);
const label = (f, m) => esc(moveNo(f) + (stm(f) === 'w' ? '. ' : '… ')) + sanTxt(m);
const name = c => G ? ((c === 'w' ? G.H.White : G.H.Black) || (c === 'w' ? 'White' : 'Black')) : '';
const fx = v => v == null ? '–' : v.toFixed(1);
const gradeOf = a => a == null ? null : a >= 90 ? 'best' : a >= 80 ? 'excellent' : a >= 65 ? 'good' : a >= 50 ? 'inaccuracy' : a >= 35 ? 'mistake' : 'blunder';

export const review = {
  init() {
    board = new Board($('#board'), { onMove, onIllegal: () => play('illegal') });
    // load the AI voice in the background, so the crab's first line does not wait for it
    if (S.voice === 'ai' || S.voice === 'mine') setTimeout(() => voice.warm(), 1500);
    applyLook();
    $('#nFirst').onclick = () => go(0);
    $('#nPrev').onclick = back;
    $('#nNext').onclick = fwd;
    $('#nLast').onclick = () => go(G ? G.moves.length : 0);
    $('#nFlip').onclick = () => { flip = !flip; board.flip(flip ? 'b' : 'w'); renderAll(); };
    $('#nLive').onclick = () => live.set(!S.live);
    for (const b of $$('.ptabs button')) b.onclick = () => tab(b.dataset.t);
    $('#moves').addEventListener('click', e => {
      const b = e.target.closest('[data-p]'); if (b) { go(+b.dataset.p); return; }
      const v = e.target.closest('[data-v]'); if (v && vr) { const to = +v.dataset.v; vr.cur = to; renderAll({}); return; }
      if (e.target.closest('[data-vx]')) { const b0 = vr.base; vr = null; ply = b0; renderAll({}); }
    });
    $('#coach').addEventListener('click', coachClick);
    // On phones the coach sits right under the board, where you look; on wider screens, in the Analysis tab.
    const narrow = matchMedia('(max-width: 860px)'), place = () => (narrow.matches ? $('#coachSlot') : $('#analysis')).prepend($('#coach'));
    place(); narrow.addEventListener('change', place);
    $('#report').addEventListener('click', reportClick);
    $('#rvHead').addEventListener('click', headClick);
    const gr = $('#graph');
    gr.addEventListener('pointermove', e => { const i = graphIdx(e); if (i !== hoverI) { hoverI = i; drawGraph(); } });
    gr.addEventListener('pointerleave', () => { hoverI = null; drawGraph(); });
    gr.addEventListener('click', e => { const i = graphIdx(e); if (i != null) go(i); });
    new ResizeObserver(() => { drawGraph(); drawClock(); }).observe($('#graphBox'));
    document.addEventListener('keydown', onKey);
    $('#keysX').onclick = () => $('#dKeys').close();
    // every icon button says what it does (and its key) when you point at it
    for (const b of $$('.nav button')) if (!b.title && b.getAttribute('aria-label')) b.title = b.getAttribute('aria-label') + ' · ? for all shortcuts';
    live.init({ onPlay: playLine, onArrows: () => { drawArrows(); if (G) drawBar(); } });
    tab(S.tab);
    bus.on('analysis', ev => { if (ev.g && ev.g === G) { if (ev.state === 'done' || ev.state === 'quick' || ev.state === 'error' || ev.state === 'stopped') renderAll(); else if (G.refining && ev.state === 'progress') refineNote(); else paint(); } });
    // the crab's voice: talking animation, and the download note under its words
    $('#coach').addEventListener('change', e => { if (e.target.classList.contains('vpick')) { setS('voiceName', e.target.value); if (crabLine) voice.say(crabLine); } });
    bus.on('voice', e => {
      const cr = $('#coach .crab'); if (cr && 'talking' in e) cr.classList.toggle('talk', e.talking);
      const vrw = $('#coach .vrow'); if (vrw && e.state) vrw.outerHTML = voiceBits();
    });
    bus.on('settings', k => {
      if (['theme', 'pieces', 'coords', 'anim', 'hlLast'].includes(k)) applyLook();
      if (['me', 'notation', 'arrows', 'crab'].includes(k) && G) { setMe(meColor(G.H.White, G.H.Black)); renderAll(); }
      if (k === 'lines' || k === 'engine' || k === 'threads' || k === 'hash') live.restart();
      if (k === 'voice') { if (S.voice !== 'off') setS('voiceLast', S.voice); else voice.stop(); if (G) drawCoach(); }
    });
  },
  get game() { return G; },
  // open a saved library record; preset = analyse it now if not analysed
  async openRec(r, preset) {
    pq = null;
    const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); g.depth = r.depth; g.engine = r.engine;
    load(g);
    if (preset && !isDone(g)) analyzer.add(g, preset, front());
    setS('lastId', r.id);
  },
  async openSample() {
    const j = await (await fetch('sample/opera-game.json')).json();
    const g = parseGame(j.pgn); g.sample = true; g.an = unpack(j.an.map(a => a === null ? null : a), g.fens.length); g.depth = 'deep'; g.engine = j.engine;
    load(g);
  },
  analyse(preset) {
    if (!G) return;
    G.err = '';
    // An analysed game keeps its report while every move is checked again; each result replaces the old one as it comes.
    if (isDone(G)) { analyzer.add(G, preset, front(), { redo: true }); renderAll(); return; }
    if (G.depth !== preset) { G.an = G.an.map(() => undefined); reviewGame(G); if (mode === 'retry') { ply = rt ? rt.k + 1 : ply; mode = 'review'; rt = null; } }
    analyzer.add(G, preset, front()); renderAll();
  },
  render: () => renderAll(),
  goto(p) { go(p); tab('analysis'); },
  // play move k again as a puzzle; q = { i, n, next } when it is one of a series from the stats page
  // An analysed game opens on your first mistake, with the coach, rather than on the report card.
  firstMistake() {
    if (!G || !G.cls || G.refining) return false;
    const ks = keyList(); if (!ks.length) return false;
    go(ks[0]); tab('analysis'); return true;
  },
  practise(k, q) { pq = q || null; go(k + 1); tab('analysis'); startRetry(k); if (innerWidth < 1000) setTimeout(() => $('#coach').scrollIntoView({ block: 'start', behavior: 'smooth' }), 150); },
  show() { drawGraph(); drawClock(); },
};

function applyLook() {
  board.theme(S.theme); board.pieceSet(S.pieces); board.showCoords(S.coords); board.speed = S.anim; board.hlLast = S.hlLast; board.drawHl();
  if (G) renderAll();
}
function load(g) {
  live.update(null);
  reviewGame(g);
  G = g; ply = 0; vr = null; mode = 'review'; rt = null; barW = 0.5; barT = '';
  const mc = meColor(g.H.White, g.H.Black); setMe(mc);
  flip = mc === 'b'; board.flip(flip ? 'b' : 'w');
  board.setPos(g.fens[0], {});
  renderAll();
  $('#moves').scrollTop = 0;
}
const tab = t => { setS('tab', t); for (const b of $$('.ptabs button')) b.setAttribute('aria-selected', b.dataset.t === t); $('#report').hidden = t !== 'report'; $('#analysis').hidden = t !== 'analysis'; if (t === 'report') drawClock(); else showOn(); };

/* ---------- position on the board ---------- */
function cur() {
  if (vr) { const v = vr.list[vr.cur - 1]; return { fen: v.fa, last: v.m, cls: v.cls, a: v.a1, x: v.x, v }; }
  if (mode === 'retry' && rt) { if (rt.solved) return { fen: rt.fa, last: rt.m, cls: rt.cls, a: rt.a, x: null }; return { fen: rt.f, last: rt.k > 0 ? G.moves[rt.k - 1] : null, cls: null, a: G.an[rt.k], x: null }; }
  return { fen: G.fens[ply], last: ply > 0 ? G.moves[ply - 1] : null, cls: ply > 0 ? G.cls[ply - 1] : null, a: G.an[ply], x: ply > 0 ? G.ctx[ply - 1] : null };
}
const basePly = () => vr ? vr.base : mode === 'retry' && rt ? rt.k : ply;

function go(p) {
  if (!G) return;
  p = clamp(p, 0, G.moves.length);
  let anim = {}, snd = null;
  if (!vr && mode === 'review') {
    if (p === ply + 1) { const m = G.moves[ply]; anim = { move: m }; snd = kindFor(m, G.fens[p]); }
    else if (p === ply - 1) { const m = G.moves[p]; anim = { move: { from: m.to, to: m.from } }; snd = 'move'; }
  }
  vr = null; mode = 'review'; rt = null; ply = p;
  renderAll(anim); if (snd) play(snd);
}
function fwd() {
  if (!G) return;
  if (vr) { if (vr.cur < vr.list.length) { const v = vr.list[vr.cur]; vr.cur++; renderAll({ move: v.m }); play(kindFor(v.m, v.fa)); } return; }
  if (mode === 'retry') { go(rt.k + 1); return; }
  go(ply + 1);
}
function back() {
  if (!G) return;
  if (vr) {
    const v = vr.list[vr.cur - 1];
    if (vr.cur > 1) vr.cur--; else { ply = vr.base; vr = null; }
    renderAll({ move: { from: v.m.to, to: v.m.from } }); play('move'); return;
  }
  if (mode === 'retry') { go(rt.k); return; }
  go(ply - 1);
}
function onKey(e) {
  // (not while typing, in a dialog, or while the promotion picker waits for a choice)
  if (!G || $('#vReview').hidden || (e.target.closest && e.target.closest('input,textarea,select,dialog[open],.sndpop')) || !board.pr.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowLeft') back(); else if (k === 'ArrowRight') fwd();
  else if (k === 'Home') go(0); else if (k === 'End') go(G.moves.length);
  else if (k === 'ArrowUp' || k === 'ArrowDown') { const ks = keyList(), p = basePly(); const t = k === 'ArrowDown' ? ks.find(q => q > p) : [...ks].reverse().find(q => q < p); if (t != null) { go(t); tab('analysis'); } else return; }
  else if (k === 'f') $('#nFlip').click(); else if (k === 'l') live.set(!S.live);
  else if (k === '?') $('#dKeys').showModal();
  else return;
  e.preventDefault();
}

/* ---------- moves made on the board ---------- */
function onMove(from, to, promo, dropped) {
  const c0 = cur(), f = c0.fen, c = C(f), r = c.move({ from, to, promotion: promo || 'q' });
  if (!r) { drawBoard(); play('illegal'); return; }
  const m = rec(r), fa = c.fen(), anim = { move: m, dropped }, snd = kindFor(m, fa);
  if (mode === 'retry') { if (!rt.solved) tryRetry(m, fa, anim, snd); return; }
  if (!vr && ply < G.moves.length && G.moves[ply].uci === m.uci) { ply++; renderAll(anim); play(snd); return; }
  if (vr && vr.cur < vr.list.length && vr.list[vr.cur].m.uci === m.uci) { vr.cur++; renderAll(anim); play(snd); return; }
  addNode(m, f, fa); renderAll(anim); play(snd);
  tab('analysis');
}
function addNode(m, f, fa) {
  if (!vr) vr = { base: ply, list: [], cur: 0 };
  vr.list.length = vr.cur;
  const sans = G.moves.slice(0, vr.base).map(q => q.san).concat(vr.list.map(v => v.m.san), [m.san]), key = bookKey(sans);
  const node = { m, f, fa, a1: undefined, cls: null, x: null, msg: '', book: !G.H.FEN && BK.has(key), bn: BK.get(key) };
  vr.list.push(node); vr.cur = vr.list.length;
  rateNode(node);
  return node;
}
async function rateNode(node) {
  try {
    const [a0, a1] = await Promise.all([evx(node.f), evx(node.fa)]);
    node.a1 = a1;
    if (a0) { const x = { f: node.f, fa: node.fa, m: node.m, a0, a1, book: node.book, bn: node.bn, prev: null }; node.cls = rate(x); node.x = x; }
  } catch (e) { node.msg = e.message || 'The engine could not rate this move.'; }
  if (vr && vr.list.includes(node)) refresh();
}
// play an engine line from a position the reader can see
function playLine(fen, ucis) {
  if (!G || !ucis.length) return;
  const c0 = cur();
  if (c0.fen !== fen) {
    if (vr) { const i = vr.list.findIndex(v => v.f === fen); if (i >= 0) vr.cur = i; else if (G.fens[vr.base] === fen) { vr = null; } else return; }
    else if (mode === 'retry') { if (rt.f !== fen) return; const k = rt.k; mode = 'review'; rt = null; ply = k; }
    else { const i = G.fens.indexOf(fen, Math.max(0, ply - 2)); if (i < 0) return; ply = i; }
  }
  if (vr && vr.cur === 0) vr = null;
  let first = null;
  for (const u of ucis) {
    const f = cur().fen, c = C(f), r = c.move(uo(u)); if (!r) break;
    const m = rec(r);
    if (!vr && ply < G.moves.length && G.moves[ply].uci === m.uci) ply++;
    else addNode(m, f, c.fen());
    if (!first) first = m;
  }
  renderAll(ucis.length === 1 && first ? { move: first } : {});
  if (first) play('move');
  tab('analysis');
}

/* ---------- retry a mistake ---------- */
function startRetry(k) {
  if (G.an[k] === undefined || !G.an[k]) return;
  const m = G.moves[k];
  mode = 'retry'; vr = null; rt = { k, f: G.fens[k], side: m.color, solved: false, show: false, msg: '' };
  renderAll(ply === k + 1 ? { move: { from: m.to, to: m.from } } : {});
}
async function tryRetry(m, fa, anim, snd) {
  const r = rt, k = r.k, a0 = G.an[k], best = (a0[1] || '').split(' ')[0];
  const ok = (msg, a, c) => { Object.assign(r, { solved: true, show: false, fa, m, a, cls: c || 'best', msg: 'Correct! ' + numSan(r.f, m.san) + ' ' + msg }); renderAll(anim); play(snd); };
  const syn = s => term(fa) ? null : [neg(s)];
  if (m.uci === G.moves[k].uci) { r.msg = 'That’s the move from the game. Look for something better.'; drawBoard(); refresh(); return; }
  if (m.uci === best) return ok('is the best move.', syn(a0[0]));
  if (a0[2] != null && (a0[3] || '').split(' ')[0] === m.uci && Wof(sc(a0[0])) - Wof(sc(a0[2])) < 0.02) return ok('is as good as the engine’s first choice.', syn(a0[2]));
  r.msg = 'Checking ' + numSan(r.f, m.san) + '…'; drawBoard(); refresh();
  try {
    const [b0, a1] = await Promise.all([evx(r.f), evx(fa)]);
    if (rt !== r) return;
    const x = { f: r.f, fa, m, a0: b0 || a0, a1, book: false, prev: null }, c = rate(x);
    if (c === 'best' || c === 'great' || c === 'brilliant' || c === 'excellent') return ok(c === 'excellent' ? 'is nearly as strong as the best move.' : 'works just as well.', a1, c === 'excellent' ? 'excellent' : 'best');
    r.msg = [numSan(r.f, m.san) + (c === 'good' ? ' is not bad, but there’s something stronger.' : ' would be ' + art(c) + ' ' + CL[c].n.toLowerCase() + '.'), c === 'good' ? '' : why(x).text, 'Try again.'].filter(Boolean).join(' ');
  } catch (e) { r.msg = e.message || 'The engine could not check this move.'; }
  refresh();
}

/* ---------- drawing ---------- */
function renderAll(anim) { if (!G) return; drawBoard(anim); refresh(); }
function refresh() {
  if (!G) return;
  const c = cur();
  board.setBadge(c.last && c.cls && CL[c.cls] ? Object.assign({ sq: c.last.to }, CL[c.cls]) : null);
  live.update(c.fen); drawArrows();
  drawHead(); drawBar(); drawPlayers(); drawCoach(); drawMoves(); drawReport(); drawGraph(); renderLive();
  $('#nLive').setAttribute('aria-pressed', S.live);
}
const paint = throttle(() => { if (G) { refresh(); } }, 250);
function drawBoard(anim) {
  const c = cur(), f = c.fen, ch = C(f);
  board.setPos(f, { last: c.last, check: ch.in_check() ? kingSq(f, stm(f)) : null, anim: anim || null });
  const dests = new Map();
  if (!(mode === 'retry' && rt && rt.solved)) for (const m of ch.moves({ verbose: true })) { if (!dests.has(m.from)) dests.set(m.from, []); dests.get(m.from).push(m.to); }
  board.setMovable(dests.size ? stm(f) : null, dests);
}
function drawArrows() {
  if (!G) return;
  const c = cur(); let a = live.arrows();
  if (!a.length && S.arrows) {
    let best = '';
    if (mode === 'retry' && rt) { if (rt.show) best = (G.an[rt.k][1] || '').split(' ')[0]; }
    else if (c.x && c.cls && !FINE[c.cls] && c.x.a0) best = (c.x.a0[1] || '').split(' ')[0];
    if (best && best !== (c.last && c.last.uci)) a = [{ u: best, c: '#5dbb46', o: 0.85, w: 15 }];
  }
  board.setAuto(a);
}
function drawHead() {
  const H = G.H, res = H.Result && H.Result !== '*' ? H.Result.replace('1/2-1/2', '½-½') : '';
  const bits = [niceDate((H.UTCDate || H.Date || '').replace(/\./g, '-')), tcLabel(H.TimeControl), res, G.open].filter(Boolean);
  const busy = analyzer.has(G.id), done = isDone(G);
  $('#rvHead').innerHTML = '<div class="rh-t"><b>' + esc(name('w')) + ' vs ' + esc(name('b')) + '</b>' + (G.sample ? '<span class="chip">Sample</span>' : '') + '<span class="mu">' + esc(bits.join(' · ')) + '</span></div>' +
    '<div class="rh-a">' + (busy ? '' : '<select id="rhPreset" aria-label="Analysis depth">' + Object.entries(PRESETS).map(([k, p]) => '<option value="' + k + '"' + (k === (G.depth || S.preset) ? ' selected' : '') + '>' + p.n + '</option>').join('') + '</select><button type="button" data-h="analyse">' + (done ? 'Re-analyse' : 'Analyse') + '</button>') +
    '<button type="button" data-h="pgn" title="Download the game with the engine’s ratings">PGN</button>' + (G.rec && /^https:\/\//.test(G.rec.url || '') ? '<a class="btn" href="' + esc(G.rec.url) + '" target="_blank" rel="noopener">Open game</a>' : '') + '</div>';
}
// what each move rating means, in plain words
const RDEF = [
  ['brilliant', 'A sacrifice that works: you give up material on purpose and it is still the best move, or close to it.'],
  ['great', 'The one strong move in a position where the others are clearly worse, often one that turns the game.'],
  ['best', 'The engine’s first choice.'],
  ['excellent', 'Almost as good as the best move.'],
  ['good', 'A sound move that gives away only a little.'],
  ['book', 'A known opening move.'],
  ['inaccuracy', 'Gives away a small part of your position.'],
  ['mistake', 'Gives away a clear part of your advantage, or makes a bad position worse.'],
  ['miss', 'Your opponent made a mistake and you didn’t punish it: there was a winning move you didn’t play.'],
  ['blunder', 'Throws away a lot at once, often a piece or the game.'],
];
function headClick(e) {
  const b = e.target.closest('[data-h]'); if (!b || !G) return;
  if (b.dataset.h === 'analyse') { const p = $('#rhPreset').value; setS('preset', p); review.analyse(p); }
  else if (b.dataset.h === 'pgn') {
    const best = G.ctx.map((x, k) => x && x.a0 && BAD[G.cls[k]] ? numSan(x.f, sanOf(x.f, (x.a0[1] || '').split(' ')[0])) : '');
    download((name('w') + '-vs-' + name('b')).replace(/[^\w.-]+/g, '_') + '.pgn', annotatedPgn(G, best), 'application/x-chess-pgn');
  }
}
// The bar shows the stored analysis of the position, or else the live engine's score. While neither is
// known yet (a move you just tried, or a game still being analysed) it keeps its last reading, so it
// doesn't drop to an even 50/50 and jump back.
let barW = 0.5, barT = '';
function drawBar() {
  const c = cur(), eb = $('#evb'), side = stm(c.fen); let w = null, t = '';
  if (c.a !== undefined) { const ws = Wstm(c.a, c.fen); w = side === 'w' ? ws : 1 - ws; t = evStr(c.a, c.fen); }
  else { const s = live.score(c.fen); if (s !== undefined) { const ws = Wof(sc(s)); w = side === 'w' ? ws : 1 - ws; t = scoreStr(s, side); } }
  if (w == null) { w = barW; t = barT; } else { barW = w; barT = t = t.replace(/^[+−]/, ''); }
  eb.classList.toggle('fl', flip);
  eb.classList.toggle('wait', c.a === undefined);
  eb.querySelector('i').style.height = (w * 100) + '%';
  const sp = eb.querySelector('span'), wl = w >= 0.5;
  barLabel(sp, t); sp.className = wl ? 'onw' : 'onb'; sp.style.top = (wl === flip) ? '0' : 'auto'; sp.style.bottom = (wl === flip) ? 'auto' : '0';
}
// The number on the bar counts to its new value while the bar glides there (both take BAR_MS).
const BAR_MS = 900;
let numShown = null, numRaf = 0;
function barLabel(sp, t) {
  cancelAnimationFrame(numRaf);
  const to = /^\d+(\.\d)?$/.test(t) ? parseFloat(t) : null, from = numShown;
  if (to == null || from == null || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { sp.textContent = t; numShown = to; return; }
  const t0 = performance.now(), ease = x => 1 - Math.pow(1 - x, 3);
  const step = now => {
    const k = Math.min(1, (now - t0) / BAR_MS), v = from + (to - from) * ease(k);
    sp.textContent = k < 1 ? v.toFixed(1) : t; numShown = k < 1 ? v : to;
    if (k < 1) numRaf = requestAnimationFrame(step);
  };
  numRaf = requestAnimationFrame(step);
}
function clockAt(col) {
  if (!G.moves.some(m => m.clk != null)) return null;
  const upto = basePly();
  for (let j = upto - 1; j >= 0; j--) if (G.moves[j].color === col && G.moves[j].clk != null) return G.moves[j].clk;
  const b = (G.H.TimeControl || '').match(/^(\d+)/); return b ? +b[1] : null;
}
const eloOf = c => { const e = c === 'w' ? G.H.WhiteElo : G.H.BlackElo; return e && e !== '?' ? esc(e) : ''; };
function drawPlayers() {
  const top = flip ? 'w' : 'b', f = cur().fen, cap = captured(f, G.H.FEN ? G.fens[0] : null), diff = mat(f, 'w');
  for (const [id, col] of [['#pTop', top], ['#pBot', oth(top)]]) {
    const el = $(id), elo = col === 'w' ? G.H.WhiteElo : G.H.BlackElo, t = clockAt(col);
    const took = cap[oth(col)], adv = col === 'w' ? diff : -diff;
    const pc = oth(col), icons = took.map(p => S.pieces === 'symbols' ? '<i class="cp sym ' + pc + '">' + GL[p] + '</i>' : '<i class="cp ' + pc + '" style="background-image:url(' + pieceUrl(S.pieces, pc + p) + ')"></i>').join('');
    // once the game is analysed: this player's accuracy and a rough rating for how they played it
    const ac = G.acc && isDone(G) && !G.refining ? G.acc[col] : null, gr = ac != null && G.grate ? G.grate[col] : null;
    el.innerHTML = '<span class="av ' + col + '"></span><b class="nm">' + esc(name(col)) + '</b>' + (elo && elo !== '?' ? '<span class="el">' + esc(elo) + '</span>' : '') +
      (ac != null ? '<span class="pacc" title="Accuracy in this game">' + fx(ac) + '</span>' : '') +
      (gr != null ? '<span class="pgr" title="Game rating: roughly the rating this play matches, from how much each move gave away. One game is a rough guide.">≈ ' + gr + '</span>' : '') +
      '<span class="cps">' + icons + (adv > 0 ? '<span class="adv">+' + adv + '</span>' : '') + '</span>' +
      (t != null ? '<span class="clk' + (stm(f) === col ? ' on' : '') + '">' + fmtClock(t) + '</span>' : '');
  }
}

/* ---------- coach ---------- */
function keyList() { const m = getMe(), out = []; G.cls.forEach((c, k) => { if (c && KEY[c] && (!m || G.moves[k].color === m)) out.push(k + 1); }); return out; }
function lineHtml(f, pv, n = 8) {
  const mv = pvMoves(f, pv, n); if (!mv.length) return '';
  return '<span class="pvl" data-f="' + esc(f) + '">' + mv.map((x, j) => (stm(x.f) === 'w' ? '<span class="no">' + moveNo(x.f) + '.</span>' : j === 0 ? '<span class="no">' + moveNo(x.f) + '…</span>' : '') + '<button type="button" class="tk" data-u="' + mv.slice(0, j + 1).map(y => y.uci).join(' ') + '">' + sanTxt(x.m) + '</button>').join('') + '</span>';
}
let crabSaid = '', crabLine = '', crabAt = '', crabSpoken = '';
// The crab says its line out loud (voice.js), once you have used the page: browsers only play sound then.
function speak(say) {
  crabLine = say.mood === 'think' ? '' : say.text;
  if (!voice.on || $('#vReview').hidden || !(navigator.userActivation ? navigator.userActivation.hasBeenActive : true)) { voice.stop(); return; }
  if (!crabLine) { voice.stop(); return; }
  // The same move, with a line reworded because the analysis got deeper: let the crab finish what it is saying.
  const at = (G && G.id) + '|' + ply + '|' + mode + '|' + (vr ? vr.length : 0);
  if (at === crabAt && voice.active) return;
  crabAt = at; crabSpoken = crabLine;
  voice.say(crabLine);
  // the next move's line, made while this one plays
  if (mode === 'review' && !vr && G && ply < G.moves.length && G.cls[ply] && G.ctx[ply]) { try { voice.prefetch(talk(G.ctx[ply], G.cls[ply], { open: G.open }).text); } catch (e) { /* no line */ } }
  // and your next two mistakes, where Next mistake takes you
  if (mode === 'review' && !vr && G && G.cls) for (const q of keyList().filter(q => q > ply + 1).slice(0, 2)) { try { if (G.ctx[q - 1]) voice.prefetch(talk(G.ctx[q - 1], G.cls[q - 1], { open: G.open }).text); } catch (e) { /* no line */ } }
}
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z"/>';
function voiceBits() {
  const on = voice.on, st = voice.status(), p = voice.progress;
  const note = S.voice === 'ai' && st === 'loading' ? 'Getting my voice ready' + (p != null ? ': ' + Math.round(p * 100) + '% of ' + MODEL_MB + ' MB' : '…') + ' (only the first time)'
    : S.voice === 'ai' && st === 'error' ? 'My voice could not load: ' + voice.error : '';
  return '<div class="vrow"><span class="vst">' + esc(note) + '</span>' + (on && S.voice === 'ai' && !note ? '<select class="vpick" aria-label="Crab’s voice" title="Choose the crab’s voice">' + voiceOptions(S.voiceName) + '</select>' : '') + '<button type="button" class="vbtn" data-a="voice" aria-pressed="' + on + '" title="' + (on ? 'Turn the crab’s voice off' : 'Let the crab speak') + '" aria-label="Crab voice">' + SPK +
    (on ? '<path class="w" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>' : '<path class="w" d="M16 9.5l5 5M21 9.5l-5 5"/>') + '</svg></button></div>';
}
function drawCoach() {
  let h = '', t = '', line = '', b = '', mood = 'happy', say = null;
  const ev = a => '<span class="ev">' + esc(a) + '</span>';
  const busy = analyzer.has(G.id), done = isDone(G);
  if (mode === 'retry' && rt) {
    const S2 = rt.side, cls = G.cls[rt.k];
    h = (rt.solved ? badge('best', 1) : '<span class="bg l q">?</span>') + '<b>' + (rt.solved ? 'Solved' : 'Find a better move') + '</b>' + (pq ? '<span class="mu sm" style="margin-left:auto">Puzzle ' + (pq.i + 1) + ' of ' + pq.n + '</span>' : '');
    mood = rt.solved ? 'wow' : rt.msg ? 'hmm' : 'think';
    t = rt.msg || ('It’s ' + (getMe() ? (S2 === getMe() ? 'your' : 'their') : (S2 === 'w' ? 'White’s' : 'Black’s')) + ' move. In the game, ' + numSan(rt.f, G.moves[rt.k].san) + ' was ' + art(cls) + ' ' + CL[cls].n.toLowerCase() + '. Drag a piece or click it, then click a square.');
    if (rt.show) line = lineHtml(rt.f, (G.an[rt.k][1] || '').split(' '));
    const nx = pq && pq.next;
    b = (rt.solved ? '' : '<button data-a="answer" type="button">Show answer</button>') + (nx ? '<button data-a="pnext" type="button" class="' + (rt.solved || rt.show ? 'pri' : '') + '">' + (rt.solved || rt.show ? 'Next puzzle' : 'Skip') + '</button>' : '') + '<button data-a="cont" type="button" class="' + (rt.solved && !nx ? 'pri' : '') + '">Back to the game</button>';
  } else if (vr) {
    const v = vr.list[vr.cur - 1];
    h = (v.cls ? badge(v.cls, 1) : '') + '<b>' + (v.cls ? esc(headline(numSan(v.f, v.m.san), v.cls)) : esc(numSan(v.f, v.m.san))) + '</b>' + (v.a1 !== undefined ? ev(evStr(v.a1, v.fa)) : '');
    t = v.msg || (v.x ? note(v.x, v.cls) : 'Checking this move…');
    say = v.msg ? { mood: 'hmm', text: v.msg } : v.x ? talk(v.x, v.cls, { open: G.open }) : { mood: 'think', text: pickWait(v.f) };
    if (v.x && v.cls && !FINE[v.cls] && v.x.a0) line = lineHtml(v.f, (v.x.a0[1] || '').split(' '));
    b = '<button data-a="undo" type="button">Take back</button><button data-a="cont" type="button">Back to the game</button>';
  } else if (G.err) { h = '<b>Analysis stopped</b>'; t = G.err; mood = 'worried'; b = '<button data-a="resume" type="button" class="pri">Try again</button>'; }
  else if (ply === 0) {
    const a = G.acc, m = getMe(), ks = keyList();
    h = '<b>' + (G.sample ? 'Sample review: the Opera Game' : 'Game review') + '</b>';
    if (a && (a.w != null || a.b != null)) t = (m ? 'Your accuracy: ' + fx(a[m]) + '. Opponent: ' + fx(a[oth(m)]) + '. ' : 'Accuracy: White ' + fx(a.w) + ', Black ' + fx(a.b) + '. ') + (ks.length ? (m ? 'You' : 'The game') + ' had ' + plural(ks.length, 'big mistake') + ', marked on the graph. ' : '') + 'Step through with the arrow keys, or click any move.';
    else t = busy ? 'Moves get their ratings as the engine reaches them.' : 'This game hasn’t been analysed yet. Choose a depth above and press Analyse.';
    if (G.sample && !busy) t += ' Morphy’s famous game from 1858, reviewed in advance by Stockfish 19. Use Import games to review your own.';
    if (a && (a.w != null || a.b != null)) t = 'Let’s look at this game together! ' + t; else mood = busy ? 'think' : 'happy';
    b = (ks.length ? '<button data-a="next" type="button" class="pri">First mistake</button>' : '') + '<button data-a="step" type="button"' + (ks.length ? '' : ' class="pri"') + '>Start review</button>';
  } else {
    const k = ply - 1, m = G.moves[k], c = G.cls[k];
    if (!c) { h = '<b>' + label(G.fens[k], m) + '</b>'; t = busy ? 'Waiting for the engine to reach this move.' : 'Not analysed yet.'; mood = 'think'; if (busy) t = pickWait(G.fens[k + 1]); }
    else {
      h = badge(c, 1) + '<b>' + esc(headline(numSan(G.fens[k], m.san), c)) + '</b>' + ev(evStr(G.an[ply], G.fens[ply]));
      t = note(G.ctx[k], c, G.open);
      say = talk(G.ctx[k], c, { open: G.open });
      if (!FINE[c] && G.ctx[k].a0) line = lineHtml(G.fens[k], (G.ctx[k].a0[1] || '').split(' '));
      if (BAD[c]) b += '<button data-a="retry" type="button" class="pri">Retry</button>';
    }
    const ks = keyList(), nx = ks.find(p => p > ply), pv = [...ks].reverse().find(p => p < ply);
    if (pv) b += '<button data-a="prev" type="button">Previous mistake</button>';
    if (nx) b += '<button data-a="next" type="button">Next mistake</button>';
  }
  if (busy) b += '<button data-a="stop" type="button">Stop analysis</button>';
  else if (!G.sample && !done && !G.err && G.an.some(a => a !== undefined)) b += '<button data-a="resume" type="button">Finish analysis</button>';
  const prog = busy && !G.refining ? progress() : '';
  let body = '<p class="ch-tx">' + esc(t) + '</p>';
  if (S.crab) {
    if (!say) say = { mood, text: t };
    const hop = say.text !== crabSaid; crabSaid = say.text;
    if (hop) speak(say);
    const atNow = (G && G.id) + '|' + ply + '|' + mode + '|' + (vr ? vr.length : 0);
    if (voice.active && crabSpoken && atNow === crabAt && say.mood !== 'think') say = { ...say, text: crabSpoken };
    body = '<div class="crabrow"><div class="crab m-' + say.mood + (hop ? ' hop' : '') + (voice.talking && !hop ? ' talk' : '') + '" role="img" aria-label="Coach crab">' + CRAB_SVG + '</div><div class="bubble"><p class="ch-tx">' + esc(say.text) + '</p>' + voiceBits() + '</div></div>';
  }
  $('#coach').innerHTML = '<div class="ch-hd">' + h + '</div>' + body + (line ? '<div class="ch-ln"><span class="mu">Best line</span>' + line + '</div>' : '') + prog + (b ? '<div class="bt">' + b + '</div>' : '');
}
const WAIT = ['Hmm, let me think about this one…', 'Counting the attackers and defenders…', 'Thinking… beep boop.', 'Give me a second to look deeper…', 'Checking every capture and check…'];
const pickWait = f => { let h = 0; for (let i = 0; i < f.length; i++) h = (h * 31 + f.charCodeAt(i)) | 0; return WAIT[Math.abs(h) % WAIT.length]; };
// while a quick report is upgraded to the chosen depth: a slim bar and a line above the report
function refining() {
  const r = analyzer.refined(G.id) || [0, 1], P = PRESETS[G.depth] || PRESETS.standard;
  return '<div class="refine" id="refine"><div class="pg"><i style="width:' + (r[0] / Math.max(1, r[1]) * 100).toFixed(1) + '%"></i></div><p class="mu sm">' + (G.rec && G.rec.depth !== 'quick' ? 'Showing the earlier analysis while every move is checked again at ' : 'Quick report. Checking every move again at ') + esc(P.n) + ' depth: ' + r[0] + ' of ' + r[1] + '. The report updates when that finishes.</p></div>';
}
function refineNote() { const el = $('#refine'); if (el) el.outerHTML = refining(); }
function progress() {
  const n = G.an.length, d = G.an.filter(a => a !== undefined).length, eng = analyzer.current(), first = eng && eng.g === G;
  const sec = perPos(S.engine, G.depth || S.preset) ?? (PRESETS[G.depth || S.preset] || PRESETS.standard).est, left = Math.round((n - d) * sec);
  return '<div class="pg"><i style="width:' + (d / n * 100).toFixed(1) + '%"></i></div><p class="mu sm">' + (first ? 'Analysing position ' + Math.min(d + 1, n) + ' of ' + n + (left > 5 ? ' · about ' + fmtDur(left) + ' left' : '') : 'Waiting for the engine…') + '</p>';
}
function coachClick(e) {
  const tk = e.target.closest('button.tk');
  if (tk) { const f = tk.closest('.pvl').dataset.f; playLine(f, tk.dataset.u.split(' ')); return; }
  const b = e.target.closest('button[data-a]'); if (!b || !G) return;
  const a = b.dataset.a, ks = keyList();
  if (a === 'retry') startRetry(ply - 1);
  else if (a === 'pnext') { if (pq && pq.next) pq.next(); }
  else if (a === 'next') { const p = ks.find(q => q > ply); if (p) go(p); }
  else if (a === 'prev') { const p = [...ks].reverse().find(q => q < ply); if (p) go(p); }
  else if (a === 'step') go(1);
  else if (a === 'answer') { rt.show = true; rt.msg = 'Best was ' + numSan(rt.f, sanOf(rt.f, (G.an[rt.k][1] || '').split(' ')[0])) + ' (green arrow).'; refresh(); }
  else if (a === 'cont') { const p = vr ? vr.base : rt ? rt.k + 1 : ply; vr = null; mode = 'review'; rt = null; ply = p; renderAll({}); }
  else if (a === 'undo') back();
  else if (a === 'stop') { analyzer.remove(G.id); renderAll(); }
  else if (a === 'voice') { if (voice.on) { setS('voice', 'off'); voice.stop(); } else { setS('voice', S.voiceLast === 'device' || S.voiceLast === 'mine' ? S.voiceLast : 'ai'); voice.warm(); if (crabLine) voice.say(crabLine); } drawCoach(); }
  else if (a === 'resume') { G.err = ''; analyzer.add(G, G.depth || S.preset, front()); renderAll(); }
}

/* ---------- move list ---------- */
function drawMoves() {
  const n = G.moves.length, off = G.moves[0].color === 'b' ? 1 : 0, no0 = moveNo(G.fens[0]);
  const p = vr || mode === 'retry' ? -1 : ply, T = G.time;
  let h = '';
  const cell = k => {
    if (k < 0 || k >= n) return '<span class="mc e"></span>';
    const m = G.moves[k], c = G.cls[k], th = T && T.think[k];
    return '<button type="button" class="mc' + (p === k + 1 ? ' on' : '') + '" data-p="' + (k + 1) + '" aria-label="' + (m.color === 'w' ? 'White' : 'Black') + ' ' + esc(m.san) + (c ? ', ' + CL[c].n : '') + '">' +
      (c && LISTED[c] ? badge(c) : '<span class="bg sp"></span>') + '<span class="sn">' + sanTxt(m) + '</span>' +
      (th != null ? '<span class="tt" title="Time spent">' + (th >= 60 ? fmtDur(th) : th.toFixed(th < 10 ? 1 : 0) + 's') + '</span>' : '') + '</button>';
  };
  const varBlock = () => {
    let s = '<div class="var" role="group" aria-label="Your line">';
    vr.list.forEach((v, i) => { s += (stm(v.f) === 'w' || i === 0 ? '<span class="no">' + moveNo(v.f) + (stm(v.f) === 'w' ? '.' : '…') + '</span>' : '') + '<button type="button" class="vm' + (vr.cur === i + 1 ? ' on' : '') + '" data-v="' + (i + 1) + '">' + (v.cls && LISTED[v.cls] ? badge(v.cls) : '') + sanTxt(v.m) + '</button>'; });
    return s + '<button type="button" class="vx" data-vx="1" aria-label="Close this line">✕</button></div>';
  };
  const vRow = vr ? Math.floor((vr.base + off) / 2) : -1;
  for (let r = 0; r * 2 < n + off; r++) {
    h += '<div class="mr"><span class="no">' + (no0 + r) + '.</span>' + cell(r * 2 - off) + cell(r * 2 + 1 - off) + '</div>';
    if (r === vRow) h += varBlock();
  }
  if (vr && vRow * 2 >= n + off) h += varBlock();
  const box = $('#moves'); box.innerHTML = h;
  showOn();
}
// keep the current move in view (again when the tab is shown: a hidden list has no size to scroll by)
function showOn() {
  const box = $('#moves'), a = box && box.querySelector('.on');
  if (a && box.clientHeight) { const top = a.offsetTop; if (top < box.scrollTop + 8 || top > box.scrollTop + box.clientHeight - 48) box.scrollTop = top - box.clientHeight / 2; }
}

/* ---------- report ---------- */
function drawReport() {
  const box = $('#report'), a = G.acc, me = getMe(), cnt = { w: {}, b: {} };
  G.cls.forEach((c, k) => { if (c) { const s = G.moves[k].color; cnt[s][c] = (cnt[s][c] || 0) + 1; } });
  const done = isDone(G), busy = analyzer.has(G.id);
  const res = G.H.Result || '*', won = c => (res === '1-0' && c === 'w') || (res === '0-1' && c === 'b');
  const pl = c => '<div class="rp-pl' + (me === c ? ' me' : '') + '"><div class="rp-who"><span class="nm"><span class="av ' + c + '"></span><b>' + esc(name(c)) + '</b></span>' + (me === c ? '<span class="chip">You</span>' : '') + (won(c) ? '<span class="chip win">Won</span>' : '') + '</div>' +
    '<div class="rp-acc">' + fx(a && a[c]) + '</div><div class="rp-sub">Accuracy' + (G.acpl && G.acpl[c] != null ? ' · ' + (G.acpl[c] / 100).toFixed(2) + ' pawns lost per move' : '') + '</div>' +
    (done && G.grate && G.grate[c] != null ? '<div class="rp-gr"><span class="mu">Game rating</span> <b>' + G.grate[c] + '</b>' + (eloOf(c) ? ' <span class="mu">· rated ' + eloOf(c) + '</span>' : '') + '</div>' : '') + '</div>';
  let s = (G.refining ? refining() : busy ? progress() : !done ? '<p class="mu">' + (G.an.some(x => x !== undefined) ? 'Part of this game is analysed. Finish the analysis for the full report.' : 'Analyse this game to get the report.') + '</p>' : '');
  s += '<div class="rp-top">' + pl('w') + pl('b') + '</div>';
  // classification table: icon | name | White | Black
  // column heads in words: You / Them when one side is yours, else White / Black
  const mine = getMe(), hd = col => mine ? (col === mine ? 'You' : 'Them') : (col === 'w' ? 'White' : 'Black');
  s += '<div class="rg"><span></span><span class="rg-h">Move ratings</span>' + ['w', 'b'].map(col => '<span class="rg-c" title="' + esc(name(col)) + '"><span class="av ' + col + '"></span>' + hd(col) + '</span>').join('');
  for (const c of ORD) {
    const w = cnt.w[c] || 0, b = cnt.b[c] || 0;
    s += '<span class="rg-i">' + badge(c) + '</span><span class="rg-n">' + CL[c].n + '</span>' +
      ['w', 'b'].map(col => { const v = col === 'w' ? w : b; return '<button type="button" class="rg-v' + (v ? '' : ' z') + '" data-c="' + c + '" data-s="' + col + '"' + (v ? '' : ' disabled') + ' aria-label="' + v + ' ' + CL[c].n + ' by ' + esc(name(col)) + '">' + v + '</button>'; }).join('');
  }
  s += '</div>';
  s += '<details class="rgdef"><summary>What the ratings mean</summary><dl>' + RDEF.map(([c, d]) => '<dt>' + badge(c) + CL[c].n + '</dt><dd>' + d + '</dd>').join('') + '</dl></details>';
  // phases
  if (G.phAcc) {
    s += '<div class="rg"><span></span><span class="rg-h">Accuracy by phase</span><span class="rg-c">White</span><span class="rg-c">Black</span>';
    PHASES.forEach((p, i) => {
      const v = [G.phAcc.w[i], G.phAcc.b[i]];
      s += '<span class="rg-i"><i class="ph ph' + i + '"></i></span><span class="rg-n">' + p + '</span>' + v.map(x => '<span class="rg-v">' + (x == null ? '<span class="z">–</span>' : '<span class="gd" style="--c:' + CL[gradeOf(x)].c + '"></span>' + x.toFixed(0)) + '</span>').join('');
    });
    s += '</div>';
  }
  // game stats
  const T = G.time, rows = [];
  if (G.acpl) rows.push(['Pawns lost per move', G.acpl.w != null ? (G.acpl.w / 100).toFixed(2) : '–', G.acpl.b != null ? (G.acpl.b / 100).toFixed(2) : '–']);
  rows.push(['Moves', G.moves.filter(m => m.color === 'w').length, G.moves.filter(m => m.color === 'b').length]);
  const bk = { w: 0, b: 0 }; G.book.forEach((x, k) => { if (x) bk[G.moves[k].color]++; }); rows.push(['Book moves', bk.w, bk.b]);
  if (G.adv && done) rows.push(['Biggest advantage', advStr(G.adv.w), advStr(G.adv.b)]);
  if (T) {
    rows.push(['Time used', fmtDur(T.w.used), fmtDur(T.b.used)]);
    rows.push(['Average per move', T.w.n ? fmtDur(T.w.used / T.w.n) : '–', T.b.n ? fmtDur(T.b.used / T.b.n) : '–']);
    rows.push(['Longest think', thinkBtn(T.w), thinkBtn(T.b)]);
    rows.push(['Moves with under ' + T.thr + 's left', T.w.low, T.b.low]);
  }
  s += '<div class="rg"><span></span><span class="rg-h">Game stats</span><span class="rg-c">White</span><span class="rg-c">Black</span>' + rows.map(([l, w, b]) => '<span></span><span class="rg-n">' + l + '</span><span class="rg-v">' + w + '</span><span class="rg-v">' + b + '</span>').join('') + '</div>';
  // key moments
  const km = done ? keyMoments(G) : [];
  if (km.length) {
    s += '<h3 class="rp-h">Key moments</h3><div class="km">' + km.map(({ k, c }) => {
      const x = G.ctx[k], code = G.code[k];
      return '<button type="button" class="kmc" data-k="' + k + '">' + badge(c) + '<span class="km-m">' + label(G.fens[k], G.moves[k]) + '</span><span class="km-c">' + CL[c].n + (code && TAGS[code] && code !== 'positional' ? ' · ' + TAGS[code] : '') + '</span><span class="km-e">' + esc(evStr(G.an[k], G.fens[k])) + ' → ' + esc(evStr(G.an[k + 1], G.fens[k + 1])) + '</span></button>';
    }).join('') + '</div>';
  }
  // mistake causes
  const tg = ['w', 'b'].filter(c => Object.keys(G.tags[c]).length);
  if (done && tg.length) {
    s += '<h3 class="rp-h">Why the mistakes happened</h3><div class="tg">' + tg.map(c => '<div><span class="av ' + c + '"></span>' + Object.entries(G.tags[c]).sort((x, y) => y[1] - x[1]).map(([k, v]) => '<span class="chip">' + TAGS[k] + (v > 1 ? ' ×' + v : '') + '</span>').join('') + '</div>').join('') + '</div>';
  }
  // opening
  const outK = G.book.length ? G.book.filter(Boolean).length : 0;
  s += '<h3 class="rp-h">Opening</h3><p class="op">' + esc(G.open || 'Unknown opening') + (G.H.ECO ? ' <span class="chip">' + esc(G.H.ECO) + '</span>' : '') + (outK < G.moves.length && outK > 0 ? '<br><span class="mu">Left the book with ' + label(G.fens[outK], G.moves[outK]) + '</span>' : '') + '</p>';
  if (T) s += '<h3 class="rp-h">Clock</h3><div class="clk-leg"><span><i style="background:var(--s1)"></i>White</span><span><i style="background:var(--s2)"></i>Black</span></div><div id="clockBox" class="chart"><svg id="clockSvg" role="img" aria-label="Clock time left after each move"></svg><div class="tip" hidden></div></div>';
  box.innerHTML = s;
  if (S.tab === 'report') drawClock();
}
const advStr = v => v == null ? '–' : v >= 1000 ? 'Mate' : v <= 0 ? '–' : '+' + (v / 100).toFixed(1);
const thinkBtn = o => o.maxK >= 0 ? '<button type="button" class="lnk" data-k="' + o.maxK + '" title="' + esc(numSan(G.fens[o.maxK], G.moves[o.maxK].san)) + '">' + fmtDur(o.max) + '</button>' : '–';
function reportClick(e) {
  const v = e.target.closest('.rg-v[data-c]');
  if (v) {
    const c = v.dataset.c, s = v.dataset.s, list = [];
    G.cls.forEach((x, k) => { if (x === c && G.moves[k].color === s) list.push(k + 1); });
    const t = list.find(p => p > ply) || list[0]; if (t) { go(t); tab('analysis'); }
    return;
  }
  const k = e.target.closest('[data-k]'); if (k) { go(+k.dataset.k + 1); tab('analysis'); }
}
function drawClock() {
  const sv = $('#clockSvg'); if (!sv || !G || !G.time) return;
  const w = sv.clientWidth, h = 120; if (!w) return;
  const pts = { w: [], b: [] }, n = G.moves.length, base = G.time.base || Math.max(...G.moves.map(m => m.clk || 0));
  if (G.time.base) { pts.w.push([0, base]); pts.b.push([0, base]); }
  G.moves.forEach((m, k) => { if (m.clk != null) pts[m.color].push([k + 1, m.clk]); });
  const L = 42, X = i => L + i / Math.max(1, n) * (w - L - 6), Y = v => 8 + (1 - v / Math.max(1, base)) * (h - 22);
  let s = '';
  for (const f of [1, 0.5, 0]) s += '<line x1="' + L + '" x2="' + w + '" y1="' + Y(base * f).toFixed(1) + '" y2="' + Y(base * f).toFixed(1) + '" class="' + (f ? 'gl' : 'ax') + '"/><text x="' + (L - 6) + '" y="' + (Y(base * f) + 4).toFixed(1) + '" class="tk" text-anchor="end">' + fmtClock(base * f) + '</text>';
  for (const [c, v] of [['w', 's1'], ['b', 's2']]) if (pts[c].length) s += '<path d="M' + pts[c].map(([i, t]) => X(i).toFixed(1) + ',' + Y(t).toFixed(1)).join('L') + '" fill="none" stroke="var(--' + v + ')" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
  const cx = X(basePly()); s += '<line x1="' + cx + '" x2="' + cx + '" y1="0" y2="' + (h - 14) + '" class="cur"/>';
  s += '<text x="' + L + '" y="' + (h - 2) + '" class="tk">Start</text><text x="' + w + '" y="' + (h - 2) + '" class="tk" text-anchor="end">Move ' + Math.ceil(n / 2) + '</text>';
  sv.setAttribute('viewBox', '0 0 ' + w + ' ' + h); sv.setAttribute('height', h); sv.innerHTML = s;
  sv.onpointermove = e => {
    const r = sv.getBoundingClientRect(), i = clamp(Math.round((e.clientX - r.left - L) / (w - L - 6) * n), 1, n), m = G.moves[i - 1], tip = sv.nextElementSibling;
    const cw = [...G.moves.slice(0, i)].reverse().find(q => q.color === 'w' && q.clk != null), cb = [...G.moves.slice(0, i)].reverse().find(q => q.color === 'b' && q.clk != null);
    tip.hidden = false; tip.style.left = clamp(X(i), 70, w - 70) + 'px';
    tip.innerHTML = '<b>' + label(G.fens[i - 1], m) + '</b><br>White ' + fmtClock(cw ? cw.clk : base) + ' · Black ' + fmtClock(cb ? cb.clk : base);
  };
  sv.onpointerleave = () => { sv.nextElementSibling.hidden = true; };
}

/* ---------- eval graph ---------- */
function graphIdx(e) { if (!G) return null; const r = $('#graph').getBoundingClientRect(); return clamp(Math.round((e.clientX - r.left) / r.width * (G.fens.length - 1)), 0, G.fens.length - 1); }
function drawGraph() {
  const sv = $('#graph'); if (!G || !sv) return;
  const w = sv.clientWidth, h = sv.clientHeight; if (!w) return;
  const n = G.fens.length, X = i => n > 1 ? i / (n - 1) * w : 0, pts = [];
  for (let i = 0; i < n; i++) { const v = Ww(G, i); pts.push([X(i), v == null ? null : (1 - v) * h]); }
  let d = 'M0,' + h, lx = 0; for (const [x, y] of pts) { if (y == null) break; d += 'L' + x.toFixed(1) + ',' + y.toFixed(1); lx = x; } d += 'L' + lx.toFixed(1) + ',' + h + 'Z';
  let s = '<rect width="' + w + '" height="' + h + '" class="gbg"/><path d="' + d + '" class="gw"/><line x1="0" y1="' + h / 2 + '" x2="' + w + '" y2="' + h / 2 + '" class="gm"/>';
  if (G.ph && isDone(G)) for (const [i, lb] of [[G.ph.mg, 'Middlegame'], [G.ph.eg, 'Endgame']]) if (i > 0 && i < n - 1) { const yv = pts[i] && pts[i][1], top = yv == null || yv > h / 2; const left = X(i) + 4 + lb.length * 6.2 > w; // no room after the line: put the label before it
    s += '<line x1="' + X(i).toFixed(1) + '" x2="' + X(i).toFixed(1) + '" y1="0" y2="' + h + '" class="gp"/><text x="' + (left ? X(i) - 4 : X(i) + 4).toFixed(1) + '" y="' + (top ? 11 : h - 4) + '"' + (left ? ' text-anchor="end"' : '') + ' class="gpl">' + lb + '</text>'; }
  G.cls.forEach((c, k) => { if (c && (KEY[c] || c === 'brilliant' || c === 'great')) { const [x, y] = pts[k + 1]; if (y != null) s += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="4.5" fill="' + CL[c].c + '" class="gk"/>'; } });
  const p = basePly(); s += '<line x1="' + X(p).toFixed(1) + '" y1="0" x2="' + X(p).toFixed(1) + '" y2="' + h + '" class="gc"/>';
  const tip = $('#graphTip');
  if (hoverI != null) {
    s += '<line x1="' + X(hoverI).toFixed(1) + '" y1="0" x2="' + X(hoverI).toFixed(1) + '" y2="' + h + '" class="gh"/>';
    const k = hoverI - 1, c = k >= 0 ? G.cls[k] : null;
    tip.innerHTML = hoverI === 0 ? 'Start · ' + esc(evStr(G.an[0], G.fens[0]) || '–') : '<b>' + label(G.fens[k], G.moves[k]) + '</b> ' + esc(evStr(G.an[hoverI], G.fens[hoverI]) || '') + (c ? ' · ' + badge(c) + ' ' + CL[c].n : '');
    tip.hidden = false; tip.style.left = clamp(X(hoverI), 80, w - 80) + 'px';
  } else tip.hidden = true;
  sv.setAttribute('viewBox', '0 0 ' + w + ' ' + h); sv.innerHTML = s;
}
