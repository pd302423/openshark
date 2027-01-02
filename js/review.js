// The review screen: board, eval bar, players, coach, move list, report and eval graph.
import { $, $$, esc, bus, throttle, fmtClock, fmtDur, niceDate, plural, toast, download, clamp } from './util.js';
import { reviewExport } from './review-export.js';
import { S, setS, meColor } from './settings.js';
import { C, uo, rec, stm, oth, term, Wstm, Ww, cpW, evStr, scoreStr, sc, Wof, neg, numSan, sanOf, pvMoves, figSan, captured, mat, kingSq, setMe, getMe, moveNo, GL, VAL } from './chessx.js';
import { CL, ORD, BAD, KEY, LISTED, FINE, art, rate, reviewGame, isDone, keyMoments, PHASES } from './classify.js';
import { why, note, headline, TAGS } from './coach.js';
import { talk, CRAB_SVG } from './crab.js';
import { coachEntry } from './bots.js';
import { speakCrab, stopCrab } from './crab-voice.js';
import { parseGame, annotatedPgn, tcLabel } from './pgn.js';
import { openingAt } from './book.js';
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
const TOUCH = globalThis.matchMedia?.('(pointer: coarse)').matches;
let reportDirty = true, reportKey = '', headKey = '', playersKey = '', coachKey = '', movesKey = '', graphKey = '', showOnRaf = 0;
const resetRenderKeys = () => { reportDirty = true; reportKey = headKey = playersKey = coachKey = movesKey = graphKey = ''; };
const badge = (c, big) => c && CL[c] ? '<span class="bg' + (big ? ' l' : '') + '" style="--c:' + CL[c].c + ';--t:' + CL[c].t + '" title="' + CL[c].n + '">' + CL[c].s + '</span>' : '';
const sanTxt = m => esc(S.notation === 'figurine' ? figSan(m.san, m.color) : m.san);
const label = (f, m) => esc(moveNo(f) + (stm(f) === 'w' ? '. ' : '… ')) + sanTxt(m);
const name = c => G ? ((c === 'w' ? G.H.White : G.H.Black) || (c === 'w' ? 'White' : 'Black')) : '';
const fx = v => v == null ? '–' : v.toFixed(1);
const gradeOf = a => a == null ? null : a >= 90 ? 'best' : a >= 80 ? 'excellent' : a >= 65 ? 'good' : a >= 50 ? 'inaccuracy' : a >= 35 ? 'mistake' : 'blunder';

export const review = {
  init() {
    board = new Board($('#board'), { onMove, onIllegal: () => play('illegal'), onDrag: on => analyzer.setDrag(on) });
    applyLook();
    $('#nFirst').onclick = () => go(0);
    $('#nPrev').onclick = back;
    $('#nNext').onclick = fwd;
    $('#nLast').onclick = () => go(G ? G.moves.length : 0);
    $('#nFlip').onclick = () => { flip = !flip; board.flip(flip ? 'b' : 'w'); renderAll(); };
    $('#nLive').onclick = () => live.set(!S.live);
    for (const b of $$('.ptabs button')) b.onclick = () => {
      tab(b.dataset.t);
      if (innerWidth < 1000 && b.dataset.t === 'analysis') showBoard();
    };
    $('[data-review-back]').onclick = () => { tab('report'); $('.panel[aria-label="Review panel"]').scrollIntoView({ block:'start' }); $('.ptabs [data-t="report"]').focus({ preventScroll:true }); };
    $('#moves').addEventListener('click', e => {
      const b = e.target.closest('[data-p]'); if (b) { go(+b.dataset.p); return; }
      const v = e.target.closest('[data-v]'); if (v && vr) { const to = +v.dataset.v; vr.cur = to; renderAll({}); return; }
      if (e.target.closest('[data-vx]')) { const b0 = vr.base; vr = null; ply = b0; renderAll({}); }
    });
    $('#coach').addEventListener('click', coachClick);
    // On phones the coach sits right under the board, where you look; on wider screens, in the Analysis tab.
    const narrow = matchMedia('(max-width: 860px)'), place = () => {
      (narrow.matches ? $('#coachSlot') : $('#analysis')).prepend($('#coach'));
      if (narrow.matches && G) drawCoach();
      else if ($('#analysis').hidden) stopCrab();
    };
    place(); narrow.addEventListener('change', place);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopCrab(); });
    addEventListener('pagehide', stopCrab);
    $('#report').addEventListener('click', reportClick);
    $('#rvHead').addEventListener('click', headClick);
    const gr = $('#graph');
    let grRaf = 0, grNext = undefined;
    const queueGraph = i => {
      if (i === hoverI && grNext === undefined) return;
      grNext = i;
      if (!grRaf) grRaf = requestAnimationFrame(() => { grRaf = 0; const next = grNext; grNext = undefined; if (next !== hoverI) { hoverI = next; drawGraph(); } });
    };
    gr.addEventListener('pointermove', e => queueGraph(graphIdx(e)));
    gr.addEventListener('pointerleave', () => queueGraph(null));
    gr.addEventListener('click', e => {
      const i = graphIdx(e); if (i == null) return;
      go(i);
      if (innerWidth < 1000) { tab('analysis'); showBoard(); }
    });
    let szRaf = 0;
    new ResizeObserver(() => { if (!szRaf) szRaf = requestAnimationFrame(() => { szRaf = 0; drawGraph(); drawClock(); }); }).observe($('#graphBox'));
    document.addEventListener('keydown', onKey);
    $('#keysX').onclick = () => $('#dKeys').close();
    // every icon button says what it does (and its key) when you point at it
    for (const b of $$('.nav button')) if (!b.title && b.getAttribute('aria-label')) b.title = b.getAttribute('aria-label') + ' · ? for all shortcuts';
    live.init({ onPlay: playLine, onArrows: () => { drawArrows(); if (G) drawBar(); } });
    tab(S.tab);
    bus.on('analysis', ev => {
      if (!ev.g || ev.g !== G) return;
      // Refinement replaces scores without changing the number of analysed positions.
      if (['done', 'quick', 'error', 'stopped'].includes(ev.state)) { resetRenderKeys(); renderAll(); }
      else if (G.refining && ev.state === 'progress') refineNote();
      else paint();
    });
    bus.on('settings', k => {
      if (k === 'crabVoice') updateVoiceControls();
      if ((k === 'crabVoice' && !S.crabVoice) || (k === 'crab' && !S.crab) ||
          (k === 'sound' && S.sound === 'off') || (k === 'volume' && !S.volume)) stopCrab();
      if (['theme', 'pieces', 'coords', 'anim', 'hlLast'].includes(k)) { resetRenderKeys(); applyLook(); }
      if (['me', 'notation', 'arrows', 'crab', 'coachAvatar'].includes(k) && G) { setMe(meColor(G.H.White, G.H.Black)); resetRenderKeys(); renderAll(); }
      if (k === 'lines' || k === 'engine' || k === 'threads' || k === 'hash') live.restart();
    });
  },
  get game() { return G; },
  // open a saved library record; preset = analyse it now if not analysed
  async openRec(r, preset) {
    pq = null;
    const g = parseGame(r.pgn); g.rec = r; g.an = unpack(r.an, g.fens.length); g.depth = PRESETS[r.targetDepth] ? r.targetDepth : r.depth; g.engine = r.engine;
    load(g);
    if (preset && !isDone(g)) analyzer.add(g, preset, front());
    setS('lastId', r.id);
  },
  // A practice game from the Coach: shown and analysed like any game, but not saved to the library, so it never mixes
  // into your stats. an: the engine's results the Coach already has for each position; the rest are worked out here.
  openPractice(pgn, an = []) {
    pq = null;
    const g = parseGame(pgn); g.sample = true; g.practice = true;
    g.an = g.fens.map((_, i) => an[i] === undefined ? undefined : an[i]); g.depth = 'standard'; g.engine = S.engine;
    load(g);
    if (!isDone(g)) analyzer.add(g, 'quick', front());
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
    if (G.depth !== preset && mode === 'retry') { ply = rt ? rt.k + 1 : ply; mode = 'review'; rt = null; }
    analyzer.add(G, preset, front()); renderAll();
  },
  render: () => renderAll(),
  goto(p) { go(p); tab('analysis'); if (innerWidth < 1000) showBoard(); },
  // play move k again as a puzzle; q = { i, n, next } when it is one of a series from the stats page
  // An analysed game opens on your first mistake, with the coach, rather than on the report card.
  firstMistake() {
    if (!G || !G.cls || G.refining) return false;
    const ks = keyList(); if (!ks.length) return false;
    go(ks[0]); tab('analysis'); return true;
  },
  practise(k, q) { pq = q || null; go(k + 1); tab('analysis'); startRetry(k); if (innerWidth < 1000) setTimeout(() => $('#coach').scrollIntoView({ block: 'start', behavior: 'smooth' }), 150); },
  show() { drawGraph(); drawClock(); },
  hide() { stopCrab(); board.endDrag(); },
};

function applyLook() {
  board.theme(S.theme); board.pieceSet(S.pieces); board.showCoords(S.coords); board.speed = S.anim; board.hlLast = S.hlLast; board.drawHl();
  if (G) renderAll();
}
function load(g) {
  stopCrab();
  clearTimeout(rateT); analyzer.cancelExplore();
  live.update(null);
  const mc = meColor(g.H.White, g.H.Black); setMe(mc);
  reviewGame(g);
  G = g; ply = 0; vr = null; mode = 'review'; rt = null; barW = 0.5; barT = '';
  resetRenderKeys();
  flip = mc === 'b'; board.flip(flip ? 'b' : 'w');
  board.setPos(g.fens[0], {});
  renderAll();
  tab('report');
  $('#moves').scrollTop = 0;
}
const tab = t => {
  setS('tab', t);
  $('#vReview').dataset.reviewMode = t;
  for (const b of $$('.ptabs button')) b.setAttribute('aria-selected', b.dataset.t === t);
  $('#report').hidden = t !== 'report';
  $('#analysis').hidden = t !== 'analysis';
  $('#coachSlot').hidden = t !== 'analysis';
  if (t !== 'analysis' && !$('#coachSlot').contains($('#coach'))) stopCrab();
  if (!G) return;
  if (t === 'report') { if (reportDirty) { drawReport(); reportDirty = false; } else drawClock(); }
  else { drawCoach(); drawMoves(); renderLive(); showOn(); }
};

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
  clearTimeout(rateT); analyzer.cancelExplore(); analyzer.hold(250);
  let anim = {}, snd = null;
  if (!vr && mode === 'review') {
    if (p === ply + 1) { const m = G.moves[ply]; anim = { move: m }; snd = kindFor(m, G.fens[p]); if (G.cls && KEY[G.cls[ply]]) wrongSoon(); }
    else if (p === ply - 1) { const m = G.moves[p]; anim = { move: { from: m.to, to: m.from }, slow: true }; snd = 'move'; }
  }
  vr = null; mode = 'review'; rt = null; ply = p;
  renderAll(anim); if (snd) play(snd);
}
// stepping onto a mistake, a miss or a blunder: the wrong-move sound, just after the move's own sound
function wrongSoon() { setTimeout(() => play('wrong'), 230); }
function fwd() {
  if (!G) return;
  if (vr) { if (vr.cur < vr.list.length) { const v = vr.list[vr.cur]; vr.cur++; renderAll({ move: v.m }); play(kindFor(v.m, v.fa)); if (KEY[v.cls]) wrongSoon(); } return; }
  if (mode === 'retry') { go(rt.k + 1); return; }
  go(ply + 1);
}
function back() {
  if (!G) return;
  if (vr) {
    const v = vr.list[vr.cur - 1];
    if (vr.cur > 1) vr.cur--; else { ply = vr.base; vr = null; }
    renderAll({ move: { from: v.m.to, to: v.m.from }, slow: true }); play('move'); return;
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
  else if (k === 'f' || k === 'F') $('#nFlip').click(); else if (k === 'l' || k === 'L') live.set(!S.live);
  else if (k === '?') $('#dKeys').showModal();
  else return;
  e.preventDefault();
}

/* ---------- moves made on the board ---------- */
function onMove(from, to, promo, dropped) {
  analyzer.hold(500);
  const c0 = cur(), f = c0.fen, c = C(f), r = c.move({ from, to, promotion: promo || 'q' });
  if (!r) { drawBoard(); play('illegal'); return; }
  const m = rec(r), fa = c.fen(), anim = { move: m, dropped }, snd = kindFor(m, fa);
  if (mode === 'retry') { if (!rt.solved) tryRetry(m, fa, anim, snd); return; }
  if (!vr && ply < G.moves.length && G.moves[ply].uci === m.uci) { ply++; renderAll(anim); play(snd); return; }
  if (vr && vr.cur < vr.list.length && vr.list[vr.cur].m.uci === m.uci) { vr.cur++; renderAll(anim); play(snd); return; }
  addNode(m, f, fa); renderAll(anim); play(snd);
  tab('analysis');
}
let rateT = null;
function scheduleRate(node) {
  clearTimeout(rateT);
  analyzer.cancelExplore([node.f, node.fa]);
  // Let piece animation and paint complete before waking Stockfish for exploratory moves.
  rateT = setTimeout(() => { rateT = null; if (vr && vr.list.includes(node)) rateNode(node); }, 320);
}
function addNode(m, f, fa) {
  if (!vr) vr = { base: ply, list: [], cur: 0 };
  vr.list.length = vr.cur;
  const hit = !G.H.FEN && openingAt(fa, vr.base + vr.list.length + 1);
  const previous = vr.list.at(-1)?.m || G.moves[vr.base - 1];
  const recap = !!(previous?.captured && m.captured && previous.to === m.to);
  const node = { m, f, fa, a1: undefined, cls: null, x: null, msg: '', book: !!hit, bn: hit?.name, recap };
  vr.list.push(node); vr.cur = vr.list.length;
  scheduleRate(node);
  return node;
}
function knownEval(fen) {
  if (!G) return undefined;
  const i = G.fens.indexOf(fen);
  if (i >= 0 && G.an[i] !== undefined) return G.an[i];
  const hit = vr?.list.find(v => v.fa === fen && v.a1 !== undefined);
  return hit ? hit.a1 : undefined;
}
async function rateNode(node) {
  try {
    const pre = knownEval(node.f);
    const [a0, a1] = await Promise.all([
      pre !== undefined ? Promise.resolve(pre) : evx(node.f),
      evx(node.fa),
    ]);
    if (!vr || !vr.list.includes(node) || (a1 === null && !term(node.fa))) return;
    node.a1 = a1;
    if (a0) { const elo = +(node.m.color === 'w' ? G.H?.WhiteElo : G.H?.BlackElo) || null; const x = { f: node.f, fa: node.fa, m: node.m, a0, a1, book: node.book, bn: node.bn, recap: node.recap, elo, prev: null }; node.cls = rate(x); node.x = x; }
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
  if (m.uci === G.moves[k].uci) { r.msg = 'That’s the move from the game. Look for something better.'; drawBoard(); refresh(); play('wrong'); return; }
  if (m.uci === best) return ok('is the best move.', syn(a0[0]));
  if (a0[2] != null && (a0[3] || '').split(' ')[0] === m.uci) {
    const s0 = sc(a0[0]), s2 = sc(a0[2]);
    if (!(s0.mate > 0 && !(s2.mate > 0)) && Wof(s0) - Wof(s2) < 0.02) return ok('is as good as the engine’s first choice.', syn(a0[2]));
  }
  r.msg = 'Checking ' + numSan(r.f, m.san) + '…'; drawBoard(); refresh();
  try {
    const [b0, a1] = await Promise.all([evx(r.f), evx(fa)]);
    if (rt !== r) return;
    const elo = +(m.color === 'w' ? G.H?.WhiteElo : G.H?.BlackElo) || null;
    const x = { f: r.f, fa, m, a0: b0 || a0, a1, book: false, elo, prev: null }, c = rate(x);
    if (c === 'best' || c === 'great' || c === 'brilliant' || c === 'excellent') return ok(c === 'excellent' ? 'is nearly as strong as the best move.' : 'works just as well.', a1, c === 'excellent' ? 'excellent' : 'best');
    if (c !== 'good') play('wrong');
    r.msg = [numSan(r.f, m.san) + (c === 'good' ? ' is not bad, but there’s something stronger.' : ' would be ' + art(c) + ' ' + CL[c].n.toLowerCase() + '.'), c === 'good' ? '' : why(x).text, 'Try again.'].filter(Boolean).join(' ');
  } catch (e) { r.msg = e.message || 'The engine could not check this move.'; }
  refresh();
}

/* ---------- drawing ---------- */
function renderAll(anim) { if (!G) return; drawBoard(anim); refresh(); }
function refresh(fromTick = false) {
  if (!G) return;
  $('#vReview').dataset.reviewReady = String(isDone(G));
  const c = cur();
  board.setBadge(c.last && c.cls && CL[c.cls] ? Object.assign({ sq: c.last.to }, CL[c.cls]) : null);
  live.update(c.fen); drawArrows();
  const busy = analyzer.has(G.id), done = isDone(G);
  const hk = G.id + '|' + busy + '|' + done + '|' + (G.depth || '') + '|' + (G.open || '');
  if (hk !== headKey) { headKey = hk; drawHead(); }
  drawBar();
  // Variations and retries can change material at the same point in the game.
  const pk = c.fen + '|' + flip + '|' + basePly() + '|' + (done && !G.refining ? '1' : '0') + '|' + S.pieces + '|' + (getMe() || '');
  if (pk !== playersKey) { playersKey = pk; drawPlayers(); }
  const anCount = busy ? G.an.filter(a => a !== undefined).length : done ? G.an.length : -1;
  const onAnalysis = !$('#analysis').hidden;
  const narrowCoach = $('#coach').closest('#coachSlot');
  if (onAnalysis || narrowCoach) {
    const ck = c.fen + '|' + ply + '|' + mode + '|' + (rt ? rt.k + ':' + rt.solved + ':' + rt.show + ':' + rt.msg : '') + '|' +
      (vr ? vr.base + ':' + vr.cur + ':' + vr.list.length + ':' + (vr.list[vr.cur - 1]?.cls || '') + ':' + (vr.list[vr.cur - 1]?.msg || '') : '') +
      '|' + (ply > 0 ? G.cls[ply - 1] || '' : '') + '|' + (G.an[ply] ? G.an[ply][0] : '') + '|' + (G.err || '') + '|' + busy + '|' + done + '|' + anCount + '|' + S.crab + '|' + S.notation + '|' + (G.refining ? '1' : '0') + '|' + (getMe() || '');
    if (ck !== coachKey) { coachKey = ck; drawCoach(); }
  }
  if (onAnalysis) {
    drawMoves();
    if (!fromTick) renderLive();
  }
  const rk = G.id + '|' + done + '|' + (G.refining ? '1' : '0') + '|' + busy + '|' + anCount + '|' + (G.depth || '') + '|' + S.pieces + '|' + S.coachAvatar + '|' + (getMe() || '') + '|' + (G.open || '');
  if (!$('#report').hidden) {
    if (rk !== reportKey || reportDirty) { reportKey = rk; reportDirty = false; drawReport(); }
    else drawClock();
  } else if (rk !== reportKey) reportDirty = true;
  const gk = G.id + '|' + basePly() + '|' + anCount + '|' + done + '|' + hoverI;
  if (gk !== graphKey) { graphKey = gk; drawGraph(); }
  $('#nLive').setAttribute('aria-pressed', S.live);
}
const paint = throttle(() => { if (G) { refresh(true); } }, TOUCH ? 500 : 320);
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
  const optionsOpen = $('#rvHead .review-options')?.open;
  $('#rvHead').innerHTML = '<div class="rh-t"><h1>Game review' + (G.sample ? ' <span class="review-versus">· Sample</span>' : '') + '</h1>' +
    (done ? '' : '<b>' + esc(name('w')) + ' vs ' + esc(name('b')) + '</b>') + '<span class="mu">' + esc(bits.join(' · ')) + '</span></div>' +
    '<details class="review-options"' + (optionsOpen ? ' open' : '') + '><summary>Game options</summary><div class="rh-a">' + (busy ? '' : '<select id="rhPreset" aria-label="Analysis depth">' + Object.entries(PRESETS).map(([k, p]) => '<option value="' + k + '"' + (k === (G.depth || S.preset) ? ' selected' : '') + '>' + p.n + '</option>').join('') + '</select><button type="button" data-h="analyse">' + (done ? 'Re-analyse' : 'Analyse') + '</button>') +
    '<button type="button" data-h="pgn" title="Download the game with the engine’s ratings">PGN</button>' + (G.rec && /^https:\/\//.test(G.rec.url || '') ? '<a class="btn" href="' + esc(G.rec.url) + '" target="_blank" rel="noopener">Open game</a>' : '') + '</div></details>';
}
// what each move rating means, in plain words
const RDEF = [
  ['brilliant', 'A sound piece sacrifice that leaves you equal or better when the position isn’t already completely winning (scaled like Chess.com by player rating when known).'],
  ['great', 'The one strong move in a position where the others are clearly worse, often one that turns the game.'],
  ['tricky', 'A fork, mate threat or lasting sacrifice with a narrow engine identified defence. This is a limited tactical estimate.'],
  ['best', 'The engine’s first choice.'],
  ['excellent', 'Almost as good as the best move.'],
  ['good', 'A sound move that gives away only a little.'],
  ['book', 'A known opening move.'],
  ['inaccuracy', 'Gives away a small part of your position.'],
  ['mistake', 'Gives away a clear part of your advantage, or makes a bad position worse.'],
  ['miss', 'Your opponent made a mistake and you didn’t punish it: there was a winning move you didn’t play.'],
  ['blunder', 'Throws away a lot at once, often a piece or the game.'],
  ['forced', 'The only legal move in the position.'],
];
function headClick(e) {
  const exportButton = e.target.closest('[data-h="chatgpt"]');
  if (exportButton && G) {
    try {
      const data = reviewExport(G);
      download('openshark-review-' + data.id + '.json', JSON.stringify(data), 'application/json');
      toast('Review exported. Attach the JSON file to ChatGPT and ask OpenShark to explain this game.', 6500);
    } catch (err) { toast(err.message); }
    return;
  }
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
  const nextT = 'scaleY(' + w + ')', fill = eb.querySelector('i');
  if (fill.style.transform !== nextT) fill.style.transform = nextT;
  const sp = eb.querySelector('span'), wl = w >= 0.5;
  if (sp.textContent !== t) sp.textContent = t;
  sp.className = wl ? 'onw' : 'onb'; sp.style.top = (wl === flip) ? '0' : 'auto'; sp.style.bottom = (wl === flip) ? 'auto' : '0';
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
      (gr != null ? '<span class="pgr" title="Game estimate: a rough guide based mainly on accuracy, with average pawn loss also considered. This is not an official rating.">≈ ' + gr + '</span>' : '') +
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
let coachAvatarId = '', coachBoxReady = false;
function patchCoach(h, bodyHtml, lineHtmlStr, prog, b, say, hop) {
  const root = $('#coach');
  if (!S.crab || !coachBoxReady || coachAvatarId !== S.coachAvatar || !root.querySelector('.crabrow')) {
    root.innerHTML = '<div class="ch-hd">' + h + '</div><div class="ch-body">' + bodyHtml + lineHtmlStr + prog + '</div>' + (b ? '<div class="bt">' + b + '</div>' : '');
    coachAvatarId = S.coachAvatar;
    coachBoxReady = !!S.crab && !!root.querySelector('.crabrow');
    return;
  }
  const hd = root.querySelector('.ch-hd'); if (hd.innerHTML !== h) hd.innerHTML = h;
  const av = root.querySelector('.crab');
  av.className = 'crab m-' + say.mood + (hop ? ' hop' : '');
  const bub = root.querySelector('.bubble .ch-tx'); if (bub.textContent !== say.text) bub.textContent = say.text;
  const cb = root.querySelector('.ch-body');
  const oldLn = cb.querySelector('.ch-ln'); if (oldLn) oldLn.remove();
  const oldPg = cb.querySelectorAll('.pg, .pg + p'); oldPg.forEach(x => x.remove());
  if (lineHtmlStr || prog) cb.insertAdjacentHTML('beforeend', lineHtmlStr + prog);
  const oldBt = root.querySelector(':scope > .bt');
  if (b) { if (oldBt) { if (oldBt.innerHTML !== b) oldBt.innerHTML = b; } else root.insertAdjacentHTML('beforeend', '<div class="bt">' + b + '</div>'); }
  else if (oldBt) oldBt.remove();
}
let crabSaid = '', crabLine = '', crabMood = '';
function updateVoiceControls() {
  const toggle = $('#coach [data-a="crabVoice"]');
  if (!toggle) return;
  toggle.setAttribute('aria-pressed', S.crabVoice);
  toggle.title = S.crabVoice ? 'Turn off Coach voice' : 'Read review notes aloud with a local English voice';
  $('#coach [data-a="replay"]').disabled = !S.crabVoice || !crabLine;
}
function drawCoach() {
  let h = '', t = '', line = '', lineTitle = 'Best line', b = '', mood = 'happy', say = null;
  const explain = (x, rating, next) => {
    if (S.crab) say = talk(x, rating, { open: G.open, next });
    else t = note(x, rating, G.open);
  };
  const showExchange = x => {
    const { moves, recovered } = x.exchange;
    lineTitle = 'If they take';
    line = lineHtml(x.fa, moves.map(step => step.uci), recovered >= 0 ? recovered + 2 : 8);
  };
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
    if (v.x && !v.msg) explain(v.x, v.cls);
    else { t = v.msg || pickWait(v.f); mood = v.msg ? 'hmm' : 'think'; }
    if (v.x?.exchange && FINE[v.cls]) showExchange(v.x);
    else if (v.x && v.cls && !FINE[v.cls] && v.x.a0) line = lineHtml(v.f, (v.x.a0[1] || '').split(' '));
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
      explain(G.ctx[k], c, G.ctx[k + 1]);
      if (G.ctx[k].exchange && FINE[c]) showExchange(G.ctx[k]);
      else if (!FINE[c] && G.ctx[k].a0) line = lineHtml(G.fens[k], (G.ctx[k].a0[1] || '').split(' '));
      if (BAD[c]) b += '<button data-a="retry" type="button" class="pri">Retry</button>';
    }
    const ks = keyList(), nx = ks.find(p => p > ply), pv = [...ks].reverse().find(p => p < ply);
    if (pv) b += '<button data-a="prev" type="button">Previous mistake</button>';
    if (nx) b += '<button data-a="next" type="button">Next mistake</button>';
  }
  if (busy) b += '<button data-a="stop" type="button">Stop analysis</button>';
  else if (!G.sample && !done && !G.err && G.an.some(a => a !== undefined)) b += '<button data-a="resume" type="button">Finish analysis</button>';
  const prog = busy && !G.refining ? progress() : '';
  let body = '<p class="ch-tx">' + esc(t) + '</p>', hopRef = false;
  if (S.crab) {
    if (!say) say = { mood, text: t };
    hopRef = say.text !== crabSaid; crabSaid = say.text;
    body = '<div class="crabrow"><div class="crab-tools">' +
      '<button type="button" data-a="crabVoice" aria-label="Coach voice"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z"/><path class="waves" d="M16 8q4 4 0 8M19 5q7 7 0 14"/><path class="muted" d="m16 10 5 5m0-5-5 5"/></svg>Voice</button>' +
      '<button type="button" data-a="replay" class="crab m-' + say.mood + (hopRef ? ' hop' : '') + '" aria-label="Replay coach note" title="Replay coach note">' + CRAB_SVG() + '</button></div>' +
      '<div class="bubble"><p class="ch-tx">' + esc(say.text) + '</p></div></div>';
    crabMood = say.mood;
    crabLine = say.mood === 'think' || G.err || vr?.list[vr.cur - 1]?.msg || rt?.msg?.startsWith('Checking ') ? '' : say.text;
    if (!ply && !vr && !rt) crabLine = 'Let’s look at this game together. Pick a move and I’ll explain it.';
  }
  const lineBlock = line ? '<div class="ch-ln"><span class="mu">' + lineTitle + '</span>' + line + '</div>' : '';
  if (S.crab) patchCoach(h, body, lineBlock, prog, b, say, hopRef);
  else {
    coachBoxReady = false;
    $('#coach').innerHTML = '<div class="ch-hd">' + h + '</div><div class="ch-body">' + body + lineBlock + prog + '</div>' + (b ? '<div class="bt">' + b + '</div>' : '');
  }
  if (S.crab) updateVoiceControls();
  if (S.crab && S.crabVoice && !$('#vReview').hidden && (ply || vr || rt)) speakCrab(crabLine, crabMood);
  else stopCrab();
}
const WAIT = ['Let me check the replies…', 'I’m looking for a stronger continuation…', 'I’m checking this position…'];
const pickWait = f => { let h = 0; for (let i = 0; i < f.length; i++) h = (h * 31 + f.charCodeAt(i)) | 0; return WAIT[Math.abs(h) % WAIT.length]; };
// while a quick report is upgraded to the chosen depth: a slim bar and a line above the report
function refining() {
  const r = analyzer.refined(G.id) || [0, 1], P = PRESETS[G.depth] || PRESETS.standard;
  return '<div class="refine" id="refine"><div class="pg"><i style="transform:scaleX(' + (r[0] / Math.max(1, r[1])).toFixed(4) + ')"></i></div><p class="mu sm">' + (G.rec && G.rec.depth !== 'quick' ? 'Showing the earlier analysis while every move is checked again at ' : 'Quick report. Checking every move again at ') + esc(P.n) + ' depth: ' + r[0] + ' of ' + r[1] + '. The report updates when that finishes.</p></div>';
}
function refineNote() { const el = $('#refine'); if (el) el.outerHTML = refining(); }
function progress() {
  const n = G.an.length, d = G.an.filter(a => a !== undefined).length, eng = analyzer.current(), first = eng && eng.g === G;
  const sec = perPos(S.engine, G.depth || S.preset) ?? (PRESETS[G.depth || S.preset] || PRESETS.standard).est, left = Math.round((n - d) * sec);
  return '<div class="pg"><i style="transform:scaleX(' + (d / Math.max(1, n)).toFixed(4) + ')"></i></div><p class="mu sm">' + (first ? 'Analysing position ' + Math.min(d + 1, n) + ' of ' + n + (left > 5 ? ' · about ' + fmtDur(left) + ' left' : '') : 'Waiting for the engine…') + '</p>';
}
function coachClick(e) {
  const tk = e.target.closest('button.tk');
  if (tk) { const f = tk.closest('.pvl').dataset.f; playLine(f, tk.dataset.u.split(' ')); return; }
  const b = e.target.closest('button[data-a]'); if (!b || !G) return;
  const a = b.dataset.a, ks = keyList();
  if (a === 'crabVoice' || a === 'replay') {
    if (a === 'crabVoice') setS('crabVoice', !S.crabVoice);
    if (S.crabVoice) {
      if (a === 'crabVoice') toast('Coach voice on. Tap the avatar to replay a note.');
      speakCrab(crabLine || 'I’ll read each move when the analysis is ready.', crabMood, true);
    }
  }
  else if (a === 'retry') startRetry(ply - 1);
  else if (a === 'pnext') { if (pq && pq.next) pq.next(); }
  else if (a === 'next') { const p = ks.find(q => q > ply); if (p) go(p); }
  else if (a === 'prev') { const p = [...ks].reverse().find(q => q < ply); if (p) go(p); }
  else if (a === 'step') go(1);
  else if (a === 'answer') { rt.show = true; rt.msg = 'Best was ' + numSan(rt.f, sanOf(rt.f, (G.an[rt.k][1] || '').split(' ')[0])) + ' (green arrow).'; refresh(); }
  else if (a === 'cont') { const p = vr ? vr.base : rt ? rt.k + 1 : ply; vr = null; mode = 'review'; rt = null; ply = p; renderAll({}); }
  else if (a === 'undo') back();
  else if (a === 'stop') { analyzer.remove(G.id); renderAll(); }
  else if (a === 'resume') { G.err = ''; analyzer.add(G, G.depth || S.preset, front()); renderAll(); }
}

/* ---------- move list ---------- */
function drawMoves() {
  const box = $('#moves');
  const n = G.moves.length, off = G.moves[0].color === 'b' ? 1 : 0, no0 = moveNo(G.fens[0]);
  const p = vr || mode === 'retry' ? -1 : ply, T = G.time;
  const mk = G.id + '|' + mode + '|' + S.notation + '|' + (vr ? 'v' + vr.base + ':' + vr.cur + ':' + vr.list.map(x => x.m.uci + (x.cls || '')).join(',') : '') + '|' + (G.cls ? G.cls.join(',') : '');
  if (mk === movesKey && box.firstElementChild) {
    const prev = box.querySelector('.mc.on');
    const next = p > 0 ? box.querySelector('.mc[data-p="' + p + '"]') : null;
    if (prev !== next) { if (prev) prev.classList.remove('on'); if (next) next.classList.add('on'); }
    showOn();
    return;
  }
  movesKey = mk;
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
  box.innerHTML = h;
  showOn();
}
// keep the current move in view, batched in rAF so rapid arrow stepping never forces sync layout
function showOn() {
  cancelAnimationFrame(showOnRaf);
  showOnRaf = requestAnimationFrame(() => {
    const box = $('#moves'), a = box && box.querySelector('.on');
    if (a && box.clientHeight) { const top = a.offsetTop; if (top < box.scrollTop + 8 || top > box.scrollTop + box.clientHeight - 48) box.scrollTop = top - box.clientHeight / 2; }
  });
}

/* ---------- report ---------- */
function gradeMark(c) {
  const paths = {
    brilliant:'M12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9Z',
    great:'M12 3 21 10 12 21 3 10Z M3 10h18',
    best:'M12 3 14.8 9 21 10 16.4 14.5 17.5 21 12 17.5 6.5 21 7.6 14.5 3 10 9.2 9Z',
    excellent:'m3 12 4 4 7-8 m-3 8 9-10', good:'m5 12 5 5 9-10',
    tricky:'m4 15 6-7 4 5 6-8 m-4 0h4v4', inaccuracy:'M12 5v9 m0 4v1',
    mistake:'m6 6 12 12 M18 6 6 18', miss:'M5 5h14v14H5Z m3 4 8 6 m0-6-8 6',
    blunder:'M6 6 18 18 M18 6 6 18 M4 12h3 m10 0h3',
    book:'M3 5c4-1 7 0 9 3 2-3 5-4 9-3v13c-4-1-7 0-9 2-2-2-5-3-9-2Z M12 8v12',
    forced:'M4 12h15 m-6-6 6 6-6 6'
  };
  return '<span class="grade-mark" style="--grade:' + CL[c].c + ';--grade-ink:' + CL[c].t + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[c] || paths.forced) + '"/></svg></span>';
}
function drawReport() {
  const box = $('#report'), a = G.acc, me = getMe(), cnt = { w: {}, b: {} };
  const expanded = ['rp-more', 'rgdef', 'rp-advanced'].map(c => box.querySelector('.' + c)?.open || false);
  G.cls.forEach((c, k) => { if (c) { const s = G.moves[k].color; cnt[s][c] = (cnt[s][c] || 0) + 1; } });
  const done = isDone(G), busy = analyzer.has(G.id);
  const res = G.H.Result || '*', won = c => (res === '1-0' && c === 'w') || (res === '0-1' && c === 'b');
  const avatar = c => '<span class="rp-avatar ' + c + '" aria-hidden="true">' + (S.pieces === 'symbols' ? (c === 'w' ? '♔' : '♚') : '<img alt="" src="' + esc(pieceUrl(S.pieces, c + 'k')) + '">') + '</span>';
  const pl = c => '<div class="rp-pl' + (me === c ? ' me' : '') + '"><div class="rp-who"><span class="nm">' + avatar(c) + '<b>' + esc(name(c)) + '</b></span>' + (me === c ? '<span class="chip">You</span>' : '') + (won(c) ? '<span class="chip win">Won</span>' : '') + '</div>' +
    '<div class="rp-acc">' + fx(a && a[c]) + (a && a[c] != null ? '%' : '') + '</div><div class="rp-sub">' + (c === 'w' ? 'White' : 'Black') + ' accuracy</div>' +
    (done && G.grate && G.grate[c] != null ? '<div class="rp-gr"><span class="mu" title="A relative estimate based mainly on accuracy, with pawn loss and available player rating considered. It is not an official rating.">Game estimate</span> <b>' + G.grate[c] + '</b>' + (eloOf(c) ? ' <span class="mu">· rated ' + eloOf(c) + '</span>' : '') + '</div>' : '') + '</div>';
  let s = (G.refining ? refining() : busy ? progress() : !done ? '<p class="mu">' + (G.an.some(x => x !== undefined) ? 'Part of this game is analysed. Finish the analysis for the full report.' : 'Analyse this game to get the report.') + '</p>' : '');
  let insight = '';
  if (done) {
    const priority = { blunder:3, miss:2, mistake:1 };
    const target = G.cls.map((c, k) => ({ c, k, side:G.moves[k].color }))
      .filter(x => priority[x.c] && (!me || x.side === me))
      .sort((x, y) => priority[y.c] - priority[x.c] || x.k - y.k)[0];
    let advice = '';
    if (target) {
      const { k, c, side } = target, f = G.fens[k], m = G.moves[k];
      const phase = G.ph ? PHASES[k < G.ph.mg ? 0 : k < G.ph.eg ? 1 : 2].toLowerCase() : 'game';
      advice = esc(me ? 'Your ' + CL[c].n.toLowerCase() : (side === 'w' ? 'White’s ' : 'Black’s ') + CL[c].n.toLowerCase()) + ' in the ' + phase + ' at <button type="button" class="rp-note-link" data-k="' + k + '">' + esc(numSan(f, m.san)) + '</button>. Compare the alternatives and look for the opponent’s strongest reply.';
    } else {
      const best = PHASES.flatMap((p, i) => ['w', 'b'].filter(c => G.ph && G.phAcc?.[c]?.[i] != null && (!me || c === me) &&
        G.moves.filter((m, k) => m.color === c && G.mAcc?.[k] != null && (k < G.ph.mg ? 0 : k < G.ph.eg ? 1 : 2) === i).length >= 4)
        .map(c => ({ p, c, v:G.phAcc[c][i] }))).sort((x, y) => y.v - x.v)[0];
      advice = best ? esc(name(best.c)) + ' scored ' + best.v.toFixed(1) + '% in the ' + best.p.toLowerCase() + '. Review a few moves to see which ideas worked.' : 'Step through the game and compare each move with the engine’s alternatives.';
    }
    const coachName = coachEntry(S.coachAvatar).name;
    insight = '<div class="rp-insight"><span class="crab m-happy" aria-hidden="true">' + CRAB_SVG() + '</span><p><b>' + esc(coachName) + '’s note</b><br>' + advice + '</p></div>';
  }
  s += '<section class="review-scorecard" aria-label="Game scorecard"><div class="scorecard-head"><h2>Game scorecard</h2><button class="pri rp-start" type="button" data-report-start>' + (done ? 'Start review' : 'Explore board') + ' <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></div><div class="rp-top">' + pl('w') + pl('b') + '</div>';
  // classification table: icon | name | White | Black
  // column heads in words: You / Them when one side is yours, else White / Black
  const mine = getMe(), hd = col => mine ? (col === mine ? 'You' : 'Them') : (col === 'w' ? 'White' : 'Black');
  s += '<div class="rg"><span></span><span class="rg-h">Move ratings</span>' + ['w', 'b'].map(col => '<span class="rg-c" title="' + esc(name(col)) + '"><span class="av ' + col + '"></span>' + hd(col) + '</span>').join('');
  const row = c => {
    const w = cnt.w[c] || 0, b = cnt.b[c] || 0;
    return '<span class="rg-i">' + gradeMark(c) + '</span><span class="rg-n">' + CL[c].n + '</span>' +
      ['w', 'b'].map(col => { const v = col === 'w' ? w : b; return '<button type="button" class="rg-v' + (v ? '' : ' z') + '" data-c="' + c + '" data-s="' + col + '"' + (v ? '' : ' disabled') + ' aria-label="' + v + ' ' + CL[c].n + ' by ' + esc(name(col)) + '">' + v + '</button>'; }).join('');
  };
  const primary = [...['brilliant', 'great'].filter(c => cnt.w[c] || cnt.b[c]), 'best', 'excellent', 'good', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder', 'book'];
  s += primary.filter(c => CL[c]).map(row).join('') + '</div>';
  if (ORD.some(c => !primary.includes(c) && (cnt.w[c] || cnt.b[c]))) s += '<details class="rp-more"' + (expanded[0] ? ' open' : '') + '><summary>Other move ratings</summary><div class="rg">' + ORD.filter(c => !primary.includes(c) && (cnt.w[c] || cnt.b[c])).map(row).join('') + '</div></details>';
  s += '</section>' + insight;
  s += '<details class="rgdef"' + (expanded[1] ? ' open' : '') + '><summary>What the ratings mean</summary><dl>' + RDEF.filter(([c]) => CL[c]).map(([c, d]) => '<dt>' + badge(c) + CL[c].n + '</dt><dd>' + d + '</dd>').join('') + '</dl></details>';
  s += '<details class="rp-advanced"' + (expanded[2] ? ' open' : '') + '><summary>Advanced stats</summary>';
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
  const bk = { w: 0, b: 0 }; G.cls.forEach((x, k) => { if (x === 'book') bk[G.moves[k].color]++; }); rows.push(['Book moves', bk.w, bk.b]);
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
  const outK = G.cls.lastIndexOf('book') + 1;
  s += '<h3 class="rp-h">Opening</h3><p class="op">' + esc(G.open || 'Unknown opening') + (G.eco ? ' <span class="chip">' + esc(G.eco) + '</span>' : '') + (outK < G.moves.length && outK > 0 ? '<br><span class="mu">Left the book with ' + label(G.fens[outK], G.moves[outK]) + '</span>' : '') + '</p>';
  if (T) s += '<h3 class="rp-h">Clock</h3><div class="clk-leg"><span><i style="background:var(--s1)"></i>White</span><span><i style="background:var(--s2)"></i>Black</span></div><div id="clockBox" class="chart"><svg id="clockSvg" role="img" aria-label="Clock time left after each move"></svg><div class="tip" hidden></div></div>';
  s += '</details>';
  if (done) s += '<div class="rp-export"><button type="button" data-h="chatgpt">Export for ChatGPT</button><p class="mu sm">Download this game’s saved evaluations and coaching. Attach the file to ChatGPT with the OpenShark MCP connected.</p></div>';
  box.innerHTML = s;
  if (S.tab === 'report') drawClock();
}
const advStr = v => v == null ? '–' : v >= 1000 ? 'Mate' : v <= 0 ? '–' : '+' + (v / 100).toFixed(1);
const thinkBtn = o => o.maxK >= 0 ? '<button type="button" class="lnk" data-k="' + o.maxK + '" title="' + esc(numSan(G.fens[o.maxK], G.moves[o.maxK].san)) + '">' + fmtDur(o.max) + '</button>' : '–';
function showBoard() { $('#board').scrollIntoView({ block:'start' }); }
function reportJump(p) { go(p); tab('analysis'); if (innerWidth < 1000) showBoard(); }
function reportClick(e) {
  if (e.target.closest('[data-h="chatgpt"]')) { headClick(e); return; }
  if (e.target.closest('[data-report-start]')) {
    go(0); tab('analysis'); showBoard(); $('#nNext').focus({ preventScroll:true }); return;
  }
  const v = e.target.closest('.rg-v[data-c]');
  if (v) {
    const c = v.dataset.c, s = v.dataset.s, list = [];
    G.cls.forEach((x, k) => { if (x === c && G.moves[k].color === s) list.push(k + 1); });
    const t = list.find(p => p > ply) || list[0]; if (t) reportJump(t);
    return;
  }
  const k = e.target.closest('[data-k]'); if (k) reportJump(+k.dataset.k + 1);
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
  G.cls.forEach((c, k) => { if (c && (KEY[c] || c === 'brilliant' || c === 'great' || c === 'tricky')) { const [x, y] = pts[k + 1]; if (y != null) s += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="4.5" fill="' + CL[c].c + '" class="gk"/>'; } });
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
