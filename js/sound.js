// Board sounds, synthesised with Web Audio (no recordings are shipped), or the user's own files.
// A piece set down on a board is a sharp click followed by a few short, inharmonic resonances of the
// wood and a low knock from the board itself. Each sound set below is that model with its own
// materials; captures are two hits (piece on piece, then on the board), castling two set-downs.
import { S } from './settings.js';
import { C } from './chessx.js';
import { db } from './store.js';

export const KINDS = ['move', 'capture', 'castle', 'check', 'promote', 'end', 'illegal', 'wrong'];
export const KIND_NAMES = { move: 'Move', capture: 'Capture', castle: 'Castle', check: 'Check', promote: 'Promotion', end: 'Game end', illegal: 'Illegal move', wrong: 'Wrong move' };
export const SOUNDSETS = {
  wood: 'Wooden board (default)', classic: 'Tournament set (deeper)', marble: 'Marble', plastic: 'Club set (plastic)',
  soft: 'Soft', beeps: 'Electronic beeps', custom: 'My own sound files', off: 'Off',
};
let ctx = null, out = null, noise = null, lastT = 0, lastKind = '';
const PRE = 1;
const custom = new Map();

function graph(x) {
  // a soft clipper keeps overlapping hits from clipping; unlike a compressor it has no memory, so
  // every hit comes out at the same level however soon it follows the last one
  const lim = x.createWaveShaper(), N = 2048, curve = new Float32Array(N);
  for (let i = 0; i < N; i++) { const v = i / (N - 1) * 2 - 1, a = Math.abs(v); curve[i] = Math.sign(v) * (a <= 0.7 ? a : 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3)); }
  lim.curve = curve;
  const g = x.createGain(), pre = x.createGain(); pre.gain.value = PRE; g.connect(pre).connect(lim).connect(x.destination);
  const n = x.createBuffer(1, Math.floor(x.sampleRate * 0.1), x.sampleRate), d = n.getChannelData(0);
  let s = 12345; for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
  return { g, n };
}
function ac() {
  if (!ctx) {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
    ctx = new A({ latencyHint: 'interactive' }); const r = graph(ctx); out = r.g; noise = r.n;
  }
  if (ctx.state === 'suspended') ctx.resume();
  out.gain.value = S.volume;
  return ctx;
}

// envelope: silence, a fast rise to `peak`, then an exponential fall lasting about `dec` seconds
const env = (p, t, peak, att, dec) => { p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(peak, t + att); p.setTargetAtTime(0.0001, t + att, dec / 4.6); };

// One hit. m = material: click (filtered noise), modes [[Hz, seconds, gain], ...], body [Hz, seconds, gain]
function hit(x, dst, nz, t, m, o = {}) {
  const p = o.p || 1, g = (o.g ?? 1) * (m.g ?? 1), dm = o.dm || 1;
  // the click
  const src = x.createBufferSource(); src.buffer = nz; src.playbackRate.value = 1 + (o.v || 0) * 0.08;
  const bp = x.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = m.click[0] * p; bp.Q.value = m.click[1];
  const cg = x.createGain(); env(cg.gain, t, m.click[2] * g, 0.0008, m.click[3]);
  let node = src.connect(bp);
  if (m.lp) { const lp = x.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = m.lp; node = node.connect(lp); }
  node.connect(cg).connect(dst); src.start(t); src.stop(t + m.click[3] + 0.03);
  // the resonances: each starts a little sharp and settles, which is what makes a knock sound wooden
  for (const [f, dec, a] of m.modes.concat(m.body ? [m.body] : [])) {
    const os = x.createOscillator(); os.type = 'sine';
    const fr = f * p * (1 + (o.v || 0) * 0.015);
    os.frequency.setValueAtTime(fr * (m.glide || 1.04), t); os.frequency.exponentialRampToValueAtTime(fr, t + 0.012);
    const og = x.createGain(); env(og.gain, t, a * g, 0.0015, dec * dm);
    let on = os;
    if (m.lp) { const lp = x.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = m.lp; on = os.connect(lp); }
    on.connect(og).connect(dst); os.start(t); os.stop(t + dec * dm * 1.6 + 0.02);
  }
}
function tone(x, dst, t, f, dur, g = 0.2, type = 'sine', lp) {
  const os = x.createOscillator(); os.type = type; os.frequency.value = f;
  const og = x.createGain(); env(og.gain, t, g, 0.005, dur);
  let node = os;
  if (lp) { const l = x.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = lp; node = os.connect(l); }
  node.connect(og).connect(dst); os.start(t); os.stop(t + dur * 1.6 + 0.03);
}

// Materials. click: [band Hz, Q, gain, seconds]; modes and body: [Hz, seconds, gain]
const MAT = {
  wood: {
    set: { click: [3400, 1.1, 0.75, 0.006], modes: [[980, 0.032, 0.36], [1720, 0.022, 0.2], [2650, 0.013, 0.1]], body: [215, 0.045, 0.42] },
    hit: { click: [5200, 1.4, 0.95, 0.005], modes: [[1380, 0.022, 0.32], [2470, 0.016, 0.2], [3900, 0.01, 0.1]], body: [330, 0.02, 0.15] },
  },
  classic: {
    set: { click: [2300, 0.9, 0.7, 0.008], modes: [[640, 0.05, 0.4], [1130, 0.034, 0.22], [1890, 0.02, 0.1]], body: [140, 0.07, 0.55], glide: 1.05 },
    hit: { click: [3600, 1.2, 0.9, 0.006], modes: [[930, 0.03, 0.32], [1650, 0.02, 0.18], [2800, 0.012, 0.08]], body: [210, 0.035, 0.2] },
  },
  marble: {
    set: { click: [6200, 1.6, 0.8, 0.004], modes: [[2100, 0.09, 0.2], [3560, 0.06, 0.12], [5230, 0.04, 0.07]], body: [420, 0.025, 0.18], glide: 1.01, g: 1.45 },
    hit: { click: [7800, 2, 0.9, 0.003], modes: [[2900, 0.08, 0.2], [4700, 0.05, 0.1]], body: [600, 0.02, 0.1], glide: 1.01, g: 1.45 },
  },
  plastic: {
    set: { click: [4300, 1.3, 0.85, 0.004], modes: [[1900, 0.016, 0.3], [3100, 0.01, 0.14]], body: [260, 0.022, 0.3], glide: 1.02, g: 1.4 },
    hit: { click: [6000, 1.5, 0.95, 0.003], modes: [[2400, 0.012, 0.28], [3700, 0.008, 0.12]], body: [380, 0.012, 0.12], glide: 1.02, g: 1.3 },
  },
};
MAT.soft = { set: Object.assign({}, MAT.wood.set, { lp: 1500, g: 0.55 }), hit: Object.assign({}, MAT.wood.hit, { lp: 1700, g: 0.5 }) };

// the sounds of one set, built from its material
function board(M) {
  const set = (x, d, n, t, o) => hit(x, d, n, t, M.set, o), clack = (x, d, n, t, o) => hit(x, d, n, t, M.hit, o);
  const soft = M === MAT.soft ? 0.6 : 1;
  return {
    move: (x, d, n, t) => set(x, d, n, t, { v: Math.random() - 0.5 }),
    capture: (x, d, n, t) => { clack(x, d, n, t, { g: 1.05 }); set(x, d, n, t + 0.018, { g: 0.8, p: 0.96 }); },
    castle: (x, d, n, t) => { set(x, d, n, t, { p: 1.02 }); set(x, d, n, t + 0.12, { p: 0.95, g: 0.9 }); },
    check: (x, d, n, t) => { clack(x, d, n, t, { g: 0.9 }); set(x, d, n, t + 0.012, { g: 0.7 }); tone(x, d, t + 0.02, 1568, 0.16, 0.13 * soft); tone(x, d, t + 0.02, 2349, 0.1, 0.06 * soft); },
    promote: (x, d, n, t) => { set(x, d, n, t); tone(x, d, t + 0.06, 784, 0.16, 0.16 * soft, 'triangle'); tone(x, d, t + 0.15, 1175, 0.3, 0.16 * soft, 'triangle'); },
    end: (x, d, n, t) => { [523, 659, 784].forEach((f, i) => tone(x, d, t + 0.11 * i, f, 0.5, 0.26 * soft, 'triangle', 2400)); },
    illegal: (x, d, n, t) => tone(x, d, t, 125, 0.12, 0.32 * soft, 'square', 520),
    // a wrong move (a failed puzzle try, or stepping onto a mistake): a soft falling two-note 'uh-oh'
    wrong: (x, d, n, t) => { tone(x, d, t, 466, 0.13, 0.2 * soft, 'triangle', 1800); tone(x, d, t + 0.13, 349, 0.26, 0.22 * soft, 'triangle', 1500); },
  };
}
const beeps = {
  move: (x, d, n, t) => tone(x, d, t, 740, 0.06, 0.6),
  capture: (x, d, n, t) => { tone(x, d, t, 988, 0.05, 0.6); tone(x, d, t + 0.055, 659, 0.07, 0.56); },
  castle: (x, d, n, t) => { tone(x, d, t, 740, 0.05, 0.56); tone(x, d, t + 0.085, 880, 0.06, 0.56); },
  check: (x, d, n, t) => { tone(x, d, t, 1319, 0.06, 0.52); tone(x, d, t + 0.075, 1319, 0.08, 0.52); },
  promote: (x, d, n, t) => [784, 988, 1175].forEach((f, i) => tone(x, d, t + 0.065 * i, f, 0.07, 0.5)),
  end: (x, d, n, t) => [523, 659, 784, 1047].forEach((f, i) => tone(x, d, t + 0.1 * i, f, 0.2, 0.4)),
  illegal: (x, d, n, t) => tone(x, d, t, 196, 0.1, 0.36, 'square', 700),
  wrong: (x, d, n, t) => { tone(x, d, t, 523, 0.09, 0.45); tone(x, d, t + 0.11, 392, 0.16, 0.45); },
};
const SYN = { wood: board(MAT.wood), classic: board(MAT.classic), marble: board(MAT.marble), plastic: board(MAT.plastic), soft: board(MAT.soft), beeps };

export function play(kind, set = S.sound) {
  if (set === 'off' || !(S.volume > 0)) return;
  // the same sound twice within 35 ms (two paths reporting one move) plays once
  const now = performance.now(); if (now - lastT < 35 && kind === lastKind) return; lastT = now; lastKind = kind;
  if (!ac()) return;
  const t = ctx.currentTime + 0.004;
  if (set === 'custom' && custom.has(kind)) { const s = ctx.createBufferSource(); s.buffer = custom.get(kind); s.connect(out); s.start(t); return; }
  const fn = (SYN[set] || SYN.wood)[kind]; if (fn) fn(ctx, out, noise, t);
}
// Render one sound offline (for tests): resolves to the samples.
export async function render(set, kind, rate = 48000) {
  const x = new OfflineAudioContext(1, Math.floor(rate * 0.8), rate), r = graph(x); r.g.gain.value = 1;
  SYN[set][kind](x, r.g, r.n, 0.01);
  return (await x.startRendering()).getChannelData(0);
}
// the right sound for a move just played, given the position after it
export function kindFor(m, fa) {
  const c = C(fa);
  if (c && (c.in_checkmate() || c.in_stalemate() || c.in_draw())) return 'end';
  if (c && c.in_check()) return 'check';
  if (m.promotion) return 'promote';
  if (/[kq]/.test(m.flags)) return 'castle';
  if (m.captured) return 'capture';
  return 'move';
}
export const unlock = () => { if (S.sound !== 'off') ac(); };

// custom sounds: files loaded in Settings (kept in the browser) win over files in sounds/custom/
export async function loadCustom() {
  custom.clear();
  if (S.sound !== 'custom' || !ac()) return 0;
  for (const k of KINDS) {
    let buf = null;
    try { const b = await db.blob('sound:' + k); if (b) buf = await b.arrayBuffer(); } catch (e) { /* none */ }
    // the sounds/custom folder only exists in a copy on your computer; a website would answer 404s
    if (!buf && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) for (const ext of ['mp3', 'ogg', 'wav']) {
      try { const r = await fetch('sounds/custom/' + k + '.' + ext); if (r.ok && /audio|octet/.test(r.headers.get('content-type') || '')) { buf = await r.arrayBuffer(); break; } } catch (e) { /* not there */ }
    }
    if (buf) { try { custom.set(k, await ctx.decodeAudioData(buf)); } catch (e) { /* not audio */ } }
  }
  return custom.size;
}
export const customKinds = () => [...custom.keys()];
