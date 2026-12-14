// The coach crab speaks its lines. Two kinds of voice:
//  - 'ai': Kokoro-82M running in this browser (voice-worker.js). Natural and flowing; the model is
//    downloaded once (about 92 MB) and then works offline.
//  - 'device': the voices of the browser and operating system (speechSynthesis). Instant, but the
//    quality depends on the device, and some browsers send the text to an online service.
// A line is split into sentences: the first plays while the next ones are made, back to back.
import { bus } from './util.js';
import { S, setS } from './settings.js';

// Kokoro's English speakers, best first in each group (grades from the model's makers).
const SPK = [
  ['American women', 'af_heart Heart A|af_bella Bella A-|af_nicole Nicole B-|af_aoede Aoede C+|af_kore Kore C+|af_sarah Sarah C+|af_alloy Alloy C|af_nova Nova C|af_sky Sky C-|af_jessica Jessica D|af_river River D'],
  ['American men', 'am_fenrir Fenrir C+|am_michael Michael C+|am_puck Puck C+|am_echo Echo D|am_eric Eric D|am_liam Liam D|am_onyx Onyx D|am_santa Santa D-|am_adam Adam F+'],
  ['British women', 'bf_emma Emma B-|bf_isabella Isabella C|bf_alice Alice D|bf_lily Lily D'],
  ['British men', 'bm_fable Fable C|bm_george George C|bm_daniel Daniel D|bm_lewis Lewis D+'],
].map(([g, l]) => [g, l.split('|').map(x => x.split(' '))]);
// Characters: an original voice and pace for the crab (not imitations of real people).
export const CHARACTERS = {
  '*coach': ['Coach crab (warm)', 'af_heart', 1],
  '*hype': ['Hype streamer', 'am_puck', 1.15],
  '*gm': ['Calm grandmaster', 'bm_george', 0.9],
  '*prof': ['Old professor', 'bm_fable', 0.92],
  '*rival': ['Friendly rival', 'af_bella', 1.06],
  '*announcer': ['Tournament announcer', 'am_michael', 0.97],
  '*commentator': ['British commentator', 'bf_emma', 1.04],
  '*santa': ['Holiday crab', 'am_santa', 0.95],
};
export const VOICES = Object.fromEntries(SPK.flatMap(([g, l]) => l.map(([id, n]) => [id, n + ' (' + g.split(' ')[0] + ')'])));
// <option>s for a voice picker, grouped
export function voiceOptions(cur) {
  const o = (v, n) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + n + '</option>';
  return '<optgroup label="Characters">' + Object.entries(CHARACTERS).map(([k, c]) => o(k, c[0])).join('') + '</optgroup>' +
    SPK.map(([g, l]) => '<optgroup label="' + g + '">' + l.map(([id, n, gr]) => o(id, n + ' · ' + gr)).join('') + '</optgroup>').join('');
}
// the speaker and pace to use: a character's, or a plain speaker at the chosen speed
const pick = () => { const c = CHARACTERS[S.voiceName]; return c ? { v: c[1], s: +(c[2] * (S.voiceSpeed || 1)).toFixed(2) } : { v: VOICES[S.voiceName] ? S.voiceName : 'af_heart', s: S.voiceSpeed || 1 }; };
export const MODEL_MB = 92;

let worker = null, ready = false, failed = '', prog = null, ctx = null, gain = null;
let gen = 0, srcs = [], nextId = 1, talking = false, endT = null, active = 0;
const waiting = new Map();          // id -> { ok, no }
const made = new Map();             // sentence|voice|speed -> Promise<AudioBuffer>, newest last
const ahead = new Map();            // the same key -> worker job id, while it waits as a line made in advance
const MADE_MAX = 120;

/* ---------- words to say ---------- */
const PIECE = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
const sqSay = s => s[0].toUpperCase() + ' ' + s[1];
// "16. Qb8+" -> "16, queen B 8, check". Squares are spelled as letter names, which every voice reads well.
export function speakable(t) {
  return String(t)
    .replace(/\b(\d+)\.(?:\.\.)?\s+(?=(?:[KQRBN][a-h1-8x]|[a-h](?:[1-8]|x[a-h])|O-O)(?![a-z]{2}))/g, '$1, ')
    .replace(/\bO-O-O([+#]?)/g, (m, c) => 'castles long' + (c === '#' ? ', checkmate' : c ? ', check' : ''))
    .replace(/\bO-O([+#]?)/g, (m, c) => 'castles' + (c === '#' ? ', checkmate' : c ? ', check' : ''))
    .replace(/\b([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([QRBN]))?([+#])?(?![\w])/g, (m, p, df, dr, x, to, pr, ck) => {
      if (!p && !x && !pr && !ck && (df || dr)) return m;                       // not a move
      const from = p ? ((df || '') + (dr || '')).toUpperCase().split('').join(' ') : df ? df.toUpperCase() : '';
      return [p ? PIECE[p] : from && x ? from : '', p && from ? from : '', x ? 'takes' : '', sqSay(to), pr ? 'promotes to ' + PIECE[pr] : '', ck === '#' ? ', checkmate' : ck ? ', check' : '']
        .filter(Boolean).join(' ').replace(' ,', ',');
    })
    .replace(/\s+/g, ' ').trim();
}
// Split after . ! ? or … followed by a space (so 1.5 or e.p. stay whole). A long first sentence is cut at a
// comma too: the first piece is made faster, so the crab starts talking sooner.
const sentences = t => {
  const out = String(t).split(/(?<=[.!?…]["’”)]*)\s+/).map(s => s.trim()).filter(s => /\w/.test(s));
  const res = [];
  for (const s of out) {
    let rest = s;
    while (rest.length > 64) { const c = rest.indexOf(', ', 20); if (c < 0 || c > rest.length - 14) break; res.push(rest.slice(0, c + 1)); rest = rest.slice(c + 2); }
    res.push(rest);
  }
  return res;
};

/* ---------- the AI voice ---------- */
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'progress') { prog = m.total ? m.loaded / m.total : null; bus.emit('voice', { state: 'loading' }); }
    else if (m.type === 'ready') { ready = true; prog = null; failed = ''; bus.emit('voice', { state: 'ready' }); }
    else if (m.type === 'audio' || m.type === 'error' || m.type === 'dropped') {
      if (m.type === 'audio' && !ready) { ready = true; prog = null; bus.emit('voice', { state: 'ready' }); }
      if (m.type === 'error' && !ready) { failed = m.msg; bus.emit('voice', { state: 'error' }); }
      const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id);
      if (m.type === 'audio') w.ok(m); else w.no(new Error(m.msg || 'skipped'));
    }
  };
  worker.onerror = e => { failed = e.message || 'The voice could not start'; bus.emit('voice', { state: 'error' }); };
  worker.postMessage({ type: 'load' });
  bus.emit('voice', { state: 'loading' });
  return worker;
}
function audio() {
  if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)(); gain = ctx.createGain(); gain.connect(ctx.destination); }
  gain.gain.value = S.voiceVol ?? 1;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// One sentence as sound, made once and kept.
function make(text, play) {
  const P = pick(), key = text + '|' + P.v + '|' + P.s;
  if (made.has(key)) {
    const p = made.get(key); made.delete(key); made.set(key, p);
    if (play && ahead.has(key)) { worker.postMessage({ type: 'promote', id: ahead.get(key), gen }); ahead.delete(key); }
    return p;
  }
  const id = nextId++; if (!play) ahead.set(key, id);
  const p = new Promise((ok, no) => {
    waiting.set(id, { ok, no });
    getWorker().postMessage({ type: 'say', id, gen, play, text, voice: P.v, speed: P.s });
  }).then(m => { const c = audio(), b = c.createBuffer(1, m.audio.length, m.rate); b.copyToChannel(m.audio, 0); return b; });
  p.then(() => ahead.delete(key), () => { ahead.delete(key); made.delete(key); });
  made.set(key, p);
  while (made.size > MADE_MAX) made.delete(made.keys().next().value);
  return p;
}
function setTalking(on) { if (!on) active = 0; if (talking !== on) { talking = on; bus.emit('voice', { talking: on }); } }

/* ---------- speaking ---------- */
export const voice = {
  get on() { return S.voice === 'ai' || S.voice === 'device'; },
  // 'off' | 'loading' (with progress 0..1 or null) | 'ready' | 'error'
  status() { return S.voice !== 'ai' ? S.voice : failed ? 'error' : ready ? 'ready' : worker ? 'loading' : 'idle'; },
  get progress() { return prog; },
  get error() { return failed; },
  get talking() { return talking; },
  // a line is being made or spoken
  get active() { return active === gen && gen > 0; },
  // Start downloading or loading the AI voice without saying anything.
  warm() { if (S.voice === 'ai') { failed = ''; getWorker(); } },
  stop() {
    gen++;
    if (worker) worker.postMessage({ type: 'cancel', gen });
    for (const s of srcs) { try { s.stop(); } catch (e) { /* already stopped */ } }
    srcs = []; clearTimeout(endT);
    if (window.speechSynthesis) speechSynthesis.cancel();
    setTalking(false);
  },
  async say(text) {
    this.stop();
    if (!this.on || !text) return;
    const words = speakable(text), my0 = gen; active = gen;
    // the AI voice takes a moment to start: wait for it rather than switch to this device's (robotic) voice.
    // Only while the model is still downloading for the first time, or if it cannot run, does the device voice speak.
    if (S.voice === 'ai' && !ready) {
      getWorker();
      for (let i = 0; i < 300 && !ready && !failed && (prog == null || i < 40); i++) await new Promise(r => setTimeout(r, 100));
      if (my0 !== gen) return;
    }
    if (S.voice === 'device' || !ready) {
      if (!window.speechSynthesis) return;
      const u = new SpeechSynthesisUtterance(words), en = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
      u.voice = en.find(v => v.localService && /natural|neural|premium|enhanced/i.test(v.name)) || en.find(v => v.localService) || en[0] || null;
      u.rate = pick().s; u.volume = S.voiceVol ?? 1;
      u.onstart = () => setTalking(true); u.onend = u.onerror = () => setTalking(false);
      speechSynthesis.speak(u); return;
    }
    const my = gen, texts = sentences(words), parts = texts.map(s => make(s, true));
    // ask the analysis to leave some of the computer free while the lines are made
    bus.emit('voicebusy', true);
    Promise.allSettled(parts).then(() => bus.emit('voicebusy', false));
    let at = 0;
    for (let i = 0; i < parts.length; i++) {
      let b = null;
      try { b = await parts[i]; } catch (e) {
        if (my !== gen) return;
        const P = pick(); made.delete(texts[i] + '|' + P.v + '|' + P.s);
        try { b = await make(texts[i], true); } catch (e2) { b = null; }
      }
      if (my !== gen) return;
      if (!b) continue;
      const c = audio(), src = c.createBufferSource(); src.buffer = b; src.connect(gain);
      at = Math.max(at, c.currentTime + 0.02); src.start(at); srcs.push(src);
      setTalking(true);
      at += b.duration + 0.14;                          // a short breath between sentences
    }
    if (my !== gen) return;
    clearTimeout(endT); endT = setTimeout(() => { if (my === gen) setTalking(false); }, Math.max(0, (at - audio().currentTime) * 1000));
  },
  // Make a line ahead of time (the next move's), so it plays at once when you get there.
  prefetch(text) {
    if (S.voice !== 'ai' || !ready || !text) return;
    // the whole line, in short pieces: what you will hear next is made while you read this one
    for (const s of sentences(speakable(text))) make(s, false).catch(() => {});
  },
  setVolume(v) { if (gain) gain.gain.value = v; },
  // Remove the downloaded model and voices from this browser.
  async forget() {
    this.stop();
    if (worker) { worker.terminate(); worker = null; }
    ready = false; prog = null; failed = ''; made.clear(); ahead.clear();
    for (const k of await caches.keys()) if (k === 'transformers-cache' || k === 'kokoro-voices' || k === 'crab-audio') await caches.delete(k);
    if (S.voice === 'ai') setS('voice', 'off');
    bus.emit('voice', { state: 'off' });
  },
  async downloaded() { try { const c = await caches.open('transformers-cache'); return (await c.keys()).some(r => /model_quantized\.onnx/.test(r.url)); } catch (e) { return false; } },
};
document.addEventListener('visibilitychange', () => { if (document.hidden) voice.stop(); });
