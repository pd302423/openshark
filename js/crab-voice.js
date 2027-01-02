// Review notes change with every position. Use only installed English voices,
// and never send a game to a speech service or download a model on startup.
import { NM } from './chessx.js';
import { S, setS } from './settings.js';
import { toast } from './util.js';

const rank = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const square = sq => [...sq].map(c => rank[c] || c.toUpperCase()).join(' ');
const piece = p => NM[p.toLowerCase()];
const san = /\b(?:\d+\.(?:\.\.)?\s*)?(?:(O-O(?:-O)?)|([KQRBN])?([a-h]?[1-8]?)(x)?([a-h][1-8])(?:=([QRBN]))?)([+#])?(?!\w)/g;

export function spokenText(text) {
  let previousEnd = -1;
  return text.replace(san, (match, castle, pc, from, capture, to, promotion, check, offset) => {
    let move;
    if (castle) move = castle === 'O-O' ? 'castles kingside' : 'castles queenside';
    else {
      const who = pc ? piece(pc) + (from ? ' from ' + square(from) : '') : square(from);
      move = who + (capture ? ' takes ' : who ? ' to ' : '') + square(to);
      if (promotion) move += ', promotes to a ' + piece(promotion);
    }
    const pause = previousEnd >= 0 && text.slice(previousEnd, offset).trim() === '';
    previousEnd = offset + match.length;
    const rest = text.slice(previousEnd);
    if (check === '#' && !/^ (is checkmate|ends the game)/.test(rest)) move += ', checkmate';
    if (check === '+' && !/^ (checks|gives check)/.test(rest)) move += ', check';
    return (pause ? 'then ' : '') + move;
  });
}

let last = '', timer, waiting, active;
export function stopCrab() {
  last = '';
  clearTimeout(timer);
  if (waiting) {
    speechSynthesis.removeEventListener('voiceschanged', waiting);
    waiting = null;
  }
  if (active) {
    active = null;
    speechSynthesis.cancel();
  }
}

function unavailable(message) {
  stopCrab();
  setS('crabVoice', false);
  toast(message, 5000);
}

function read(text, mood) {
  const synth = window.speechSynthesis;
  const missing = 'No local English voice found. Install one in your device’s speech settings to hear the coach.';
  const failed = 'Coach voice couldn’t start. Check your device’s speech settings and try again.';
  if (!synth || !window.SpeechSynthesisUtterance) return unavailable('This browser doesn’t support speech. The coach’s notes are still available.');
  try {
    const voices = synth.getVoices().filter(v => v.localService && /^en(?:[-_]|$)/i.test(v.lang));
    const voice = voices.find(v => v.default) || voices.find(v => v.lang === navigator.language) || voices[0];
    if (!voice) {
      // Chrome can return an empty list while the device discovers its voices.
      if (!waiting) {
        waiting = () => read(text, mood);
        synth.addEventListener('voiceschanged', waiting);
        timer = setTimeout(() => unavailable(missing), 2500);
      }
      return;
    }
    if (waiting) {
      clearTimeout(timer);
      synth.removeEventListener('voiceschanged', waiting);
      waiting = null;
    }
    const u = new SpeechSynthesisUtterance(spokenText(text));
    u.voice = voice; u.lang = voice.lang; u.volume = S.volume;
    u.pitch = mood === 'wow' ? 1.2 : mood === 'happy' ? 1.1 : 1;
    u.rate = mood === 'worried' || mood === 'shock' ? 0.92 : 1;
    u.onend = () => { if (active === u) active = null; };
    u.onerror = () => { if (active === u) { active = null; unavailable(failed); } };
    active = u;
    synth.speak(u);
  } catch { unavailable(failed); }
}

// Repainting the same note during analysis must neither restart it nor queue it twice.
export function speakCrab(text, mood, replay = false) {
  if (!S.crab || !S.crabVoice || !text || document.hidden) return stopCrab();
  if (S.sound === 'off' || !(S.volume > 0)) {
    if (replay) toast('Turn on sound and raise the volume to hear the coach.');
    return stopCrab();
  }
  if (!replay && text === last) return;
  stopCrab();
  last = text;
  if (replay) read(text, mood);
  else timer = setTimeout(() => read(text, mood), 200);
}
