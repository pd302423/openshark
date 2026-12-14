// The coach crab's voice, made in its own thread so the board never waits for it.
// Supertonic 2 (model: OpenRAIL-M; code: MIT, Supertone Inc.) on ONNX Runtime Web (MIT), on the processor.
// It makes speech about ten times faster than it is spoken. The model (about 263 MB) comes from Hugging Face
// the first time and is kept by the browser; the runtime and the helper come with this app.
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { TextToSpeech, UnicodeProcessor, Style } from '../vendor/supertonic/helper.js';

ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
// one exact version of the model, so a change upstream never changes the crab's voice
const HF = 'https://huggingface.co/supertone-oss-archive/supertonic-2/resolve/7edbcd0bba8cd579100a353a9e0b2b49cad7c875/';
const PARTS = [['onnx/duration_predictor.onnx', 1.5], ['onnx/text_encoder.onnx', 27.3], ['onnx/vector_estimator.onnx', 132.5], ['onnx/vocoder.onnx', 101.4]];
const MODEL_CACHE = 'supertonic-2', STEPS = 8;
export const VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'];
// the voices are recorded at different loudness: even them out (measured on the same line)
const GAIN = { F1: 1.14, F2: 1.07, F3: 1.67, F4: 1.86, F5: 1.35, M1: 1.5, M2: 1.14, M3: 1.71, M4: 1.62, M5: 1.71 };

let tts = null, loading = null, busy = false, minGen = 0;
const styles = new Map();
const queue = [];   // { id, gen, text, voice, speed, play }: lines to be spoken go before lines made in advance

// A file of the model, from this browser's copy, or downloaded (with progress) and kept.
async function part(path, onBytes) {
  const c = await caches.open(MODEL_CACHE), url = HF + path;
  const hit = await c.match(url); if (hit) { const b = await hit.arrayBuffer(); onBytes && onBytes(b.byteLength); return b; }
  const r = await fetch(url); if (!r.ok) throw new Error('Could not download the voice (' + r.status + ')');
  const chunks = []; let n = 0; const rd = r.body.getReader();
  for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); n += value.length; onBytes && onBytes(value.length, true); }
  const b = new Uint8Array(n); let o = 0; for (const ch of chunks) { b.set(ch, o); o += ch.length; }
  await c.put(url, new Response(b)).catch(() => {});
  return b.buffer;
}
function load() {
  if (tts) return Promise.resolve(tts);
  loading = loading || (async () => {
    // old voice files (Kokoro) are no longer used: free their space
    for (const k of ['transformers-cache', 'kokoro-voices', 'crab-audio']) await caches.delete(k).catch(() => {});
    const total = PARTS.reduce((s, p) => s + p[1], 0) * 1e6; let got = 0, last = 0;
    const tick = (n, net) => { got += n; if (net && Date.now() - last > 250) { last = Date.now(); postMessage({ type: 'progress', loaded: got, total }); } };
    const [cfg, idx] = await Promise.all(['onnx/tts.json', 'onnx/unicode_indexer.json'].map(p => part(p).then(b => JSON.parse(new TextDecoder().decode(b)))));
    const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const ses = [];
    for (const [p] of PARTS) ses.push(await ort.InferenceSession.create(new Uint8Array(await part(p, tick)), opt));
    tts = new TextToSpeech(cfg, new UnicodeProcessor(idx), ...ses);
    // the first line made is about a second slower than the rest (the engine sets itself up): make a short
    // one now, before saying it is ready, so the crab's first real line comes out at full speed
    try { await tts.batch(['Hello there.'], ['en'], await style('M3'), STEPS, 1.05); } catch (e) { /* only a warm-up */ }
    return tts;
  })().catch(e => { loading = null; throw e; });
  return loading;
}
async function style(v) {
  if (!VOICES.includes(v)) v = 'M3';
  if (styles.has(v)) return styles.get(v);
  const j = JSON.parse(new TextDecoder().decode(await part('voice_styles/' + v + '.json')));
  const t = (o) => new ort.Tensor('float32', new Float32Array(o.data.flat(Infinity)), o.dims);
  const s = new Style(t(j.style_ttl), t(j.style_dp)); styles.set(v, s); return s;
}
// Speech for one piece of a line: louder or softer to match the other voices, with soft edges (no clicks).
async function speak(job) {
  const t = await load(), st = await style(job.voice), sr = t.sampleRate;
  const { wav, duration } = await t.batch([job.text], ['en'], st, STEPS, 1.05 * (job.speed || 1));
  const n = Math.min(wav.length, Math.ceil(duration[0] * sr)), g = GAIN[job.voice] || 1.4, a = new Float32Array(n);
  const fin = Math.min(n, Math.round(sr * 0.008)), fout = Math.min(n, Math.round(sr * 0.03));
  for (let i = 0; i < n; i++) {
    let v = wav[i] * g; if (i < fin) v *= i / fin; if (i > n - fout) v *= (n - i) / fout;
    a[i] = v > 0.98 ? 0.98 : v < -0.98 ? -0.98 : v;
  }
  return { audio: a, rate: sr };
}

// Lines already made, kept in this browser (16-bit sound): the newest 500.
const KEEP = 500, AUDIO_CACHE = 'crab-audio-2', keyOf = j => 'https://crab.local/' + encodeURIComponent(j.voice + '|' + (j.speed || 1) + '|' + j.text);
async function fromDisk(j) {
  try {
    const r = await (await caches.open(AUDIO_CACHE)).match(keyOf(j)); if (!r) return null;
    const rate = +r.headers.get('x-rate'), i16 = new Int16Array(await r.arrayBuffer()), f = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32767;
    return { audio: f, rate };
  } catch (e) { return null; }
}
let puts = 0;
async function toDisk(j, a, rate) {
  try {
    const i16 = new Int16Array(a.length); for (let i = 0; i < a.length; i++) i16[i] = a[i] * 32767;
    const c = await caches.open(AUDIO_CACHE);
    await c.put(keyOf(j), new Response(i16.buffer, { headers: { 'x-rate': String(rate) } }));
    if (++puts % 25 === 0) { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - KEEP))) await c.delete(k); }
  } catch (e) { /* storage full or blocked: just not kept */ }
}
async function pump() {
  if (busy) return; busy = true;
  while (queue.length) {
    const i = queue.findIndex(j => j.play), job = queue.splice(i >= 0 ? i : 0, 1)[0];
    if (job.play && job.gen < minGen) { postMessage({ type: 'dropped', id: job.id }); continue; }   // the user moved on
    try {
      const kept = await fromDisk(job);
      if (kept) { postMessage({ type: 'audio', id: job.id, audio: kept.audio, rate: kept.rate }, [kept.audio.buffer]); continue; }
      await load();
      if (job.play && job.gen < minGen) { postMessage({ type: 'dropped', id: job.id }); continue; }   // moved on while we got ready
      const a = await speak(job);
      await toDisk(job, a.audio, a.rate);
      postMessage({ type: 'audio', id: job.id, audio: a.audio, rate: a.rate }, [a.audio.buffer]);
    } catch (e) { postMessage({ type: 'error', id: job.id, msg: String(e && e.message || e) }); }
  }
  busy = false;
}
onmessage = e => {
  const m = e.data;
  if (m.type === 'load') load().then(() => postMessage({ type: 'ready' }), err => postMessage({ type: 'error', msg: String(err && err.message || err) }));
  else if (m.type === 'cancel') { minGen = m.gen; for (let i = queue.length - 1; i >= 0; i--) if (queue[i].play && queue[i].gen < minGen) { postMessage({ type: 'dropped', id: queue[i].id }); queue.splice(i, 1); } }
  // a line made in advance is now wanted at once
  else if (m.type === 'promote') { const j = queue.find(q => q.id === m.id); if (j) { j.play = true; j.gen = m.gen; } }
  else if (m.type === 'say') {
    queue.push(m);
    // keep only the newest few lines made in advance
    const ahead = queue.filter(j => !j.play); for (const j of ahead.slice(0, Math.max(0, ahead.length - 24))) { queue.splice(queue.indexOf(j), 1); postMessage({ type: 'dropped', id: j.id }); }
    pump();
  }
};
