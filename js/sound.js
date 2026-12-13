// Board sounds, synthesised with Web Audio (no recordings are shipped), or the user's own files.
import { S } from './settings.js';
import { C } from './chessx.js';
import { db } from './store.js';

export const KINDS = ['move', 'capture', 'castle', 'check', 'promote', 'end', 'illegal'];
export const SOUNDSETS = { wood: 'Wood (default)', soft: 'Soft', custom: 'My own files', off: 'Off' };
let ctx = null, out = null, noise = null, lastT = 0;
const custom = new Map();

function ac() {
  if (!ctx) {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
    ctx = new A(); out = ctx.createGain(); out.connect(ctx.destination);
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.25), ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  out.gain.value = S.volume;
  return ctx;
}
const env = (g, t, peak, att, dec) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + att + dec); };
// A wooden knock: a short band-passed noise click plus a quickly fading body tone with two overtones.
function knock(t, o = {}) {
  const f = o.f || 560, dec = o.dec || 0.075, g = o.g ?? 1;
  const n = ctx.createBufferSource(); n.buffer = noise;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = o.bp || 2600; bp.Q.value = o.q || 1.3;
  const ng = ctx.createGain(); env(ng, t, 0.85 * g, 0.0015, o.cd || 0.028);
  let node = n.connect(bp);
  if (o.lp) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.lp; node = node.connect(lp); }
  node.connect(ng).connect(out); n.start(t); n.stop(t + 0.07);
  for (const [m, a, dd] of [[1, 0.5, 1], [2.31, 0.22, 0.55], [3.87, 0.09, 0.32]]) {
    const os = ctx.createOscillator(); os.type = 'sine';
    os.frequency.setValueAtTime(f * m * 1.07, t); os.frequency.exponentialRampToValueAtTime(f * m, t + 0.016);
    const og = ctx.createGain(); env(og, t, a * g, 0.002, dec * dd);
    os.connect(og).connect(out); os.start(t); os.stop(t + dec * dd + 0.03);
  }
}
function tone(t, f, dur, g = 0.2, type = 'sine', lp) {
  const os = ctx.createOscillator(); os.type = type; os.frequency.value = f;
  const og = ctx.createGain(); env(og, t, g, 0.006, dur);
  let node = os;
  if (lp) { const l = ctx.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = lp; node = os.connect(l); }
  node.connect(og).connect(out); os.start(t); os.stop(t + dur + 0.05);
}
const mkSet = k => ({
  move: t => knock(t, { f: 560 * k.p, dec: 0.08, g: k.g, lp: k.lp }),
  capture: t => { knock(t, { f: 700 * k.p, dec: 0.06, g: 1.15 * k.g, bp: 3300, lp: k.lp }); knock(t + 0.017, { f: 500 * k.p, dec: 0.09, g: 0.8 * k.g, bp: 2100, lp: k.lp }); },
  castle: t => { knock(t, { f: 520 * k.p, dec: 0.08, g: k.g, lp: k.lp }); knock(t + 0.105, { f: 600 * k.p, dec: 0.08, g: k.g, lp: k.lp }); },
  check: t => { knock(t, { f: 600 * k.p, dec: 0.07, g: k.g, lp: k.lp }); tone(t + 0.012, 988 * k.p, 0.22, 0.11 * k.g); tone(t + 0.012, 1480 * k.p, 0.16, 0.05 * k.g); },
  promote: t => { knock(t, { f: 560 * k.p, dec: 0.07, g: k.g, lp: k.lp }); tone(t + 0.05, 784 * k.p, 0.12, 0.1 * k.g, 'triangle'); tone(t + 0.13, 1175 * k.p, 0.22, 0.1 * k.g, 'triangle'); },
  end: t => [523, 659, 784].forEach((f, i) => tone(t + 0.13 * i, f * k.p, 0.55, 0.11 * k.g, 'triangle')),
  illegal: t => tone(t, 140, 0.13, 0.16 * k.g, 'square', 600),
});
const SYN = { wood: mkSet({ p: 1, g: 1 }), soft: mkSet({ p: 0.78, g: 0.55, lp: 1800 }) };

export function play(kind) {
  if (S.sound === 'off' || !(S.volume > 0)) return;
  const now = performance.now(); if (now - lastT < 35) return; lastT = now;
  if (!ac()) return;
  const t = ctx.currentTime + 0.005;
  if (S.sound === 'custom' && custom.has(kind)) { const s = ctx.createBufferSource(); s.buffer = custom.get(kind); s.connect(out); s.start(t); return; }
  const set = SYN[S.sound] || SYN.wood; if (set[kind]) set[kind](t);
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
    if (!buf) for (const ext of ['mp3', 'ogg', 'wav']) {
      try { const r = await fetch('sounds/custom/' + k + '.' + ext); if (r.ok) { buf = await r.arrayBuffer(); break; } } catch (e) { /* not there */ }
    }
    if (buf) { try { custom.set(k, await ctx.decodeAudioData(buf)); } catch (e) { /* not audio */ } }
  }
  return custom.size;
}
