// The bots' and the crab's voices: lines recorded ahead of time (sounds/lines/<who>/<event>-<n>.mp3, made by
// voice/make_lines.py from the texts in bots.js), played one at a time. Off when the voice setting is off.
import { S } from './settings.js';

let cur = null, queue = [];
const url = l => new URL('../sounds/lines/' + l.who + '/' + l.ev + '-' + l.n + '.mp3', import.meta.url).href;
// say one line, or several one after another; a new call cuts off whatever is playing
export function speak(...lines) {
  hush();
  if (S.voice === false) return;
  queue = lines.filter(Boolean);
  next();
}
function next() {
  const l = queue.shift(); if (!l) { cur = null; return; }
  if (['ember','sable','dash'].includes(l.who)) {
    const synth = globalThis.speechSynthesis;
    const voice = synth?.getVoices().find(v => v.localService && /^en(-|_)/i.test(v.lang));
    if (!voice || !globalThis.SpeechSynthesisUtterance) { next(); return; }
    const u = new SpeechSynthesisUtterance(l.text);
    u.voice = voice; u.volume = Math.max(0, Math.min(1, S.volume ?? .8));
    u.rate = l.who === 'dash' ? 1.12 : l.who === 'sable' ? .88 : 1;
    u.onend = u.onerror = () => { if (cur === u) next(); };
    cur = u; synth.speak(u); return;
  }
  const a = new Audio(url(l));
  a.volume = Math.max(0, Math.min(1, (S.volume == null ? 0.8 : S.volume) * 1.15));
  a.onended = a.onerror = () => { if (cur === a) next(); };
  cur = a;
  a.play().catch(() => { if (cur === a) next(); });
}
// say these once whatever is playing now has finished
export function after(...lines) {
  if (S.voice === false) return;
  queue.push(...lines.filter(Boolean));
  if (!cur) next();
}
export function hush() { queue = []; if (cur) { if (typeof cur.pause === 'function') { cur.onended = cur.onerror = null; cur.pause(); } else { cur.onend = cur.onerror = null; globalThis.speechSynthesis?.cancel(); } cur = null; } }
export const speaking = () => !!cur;
