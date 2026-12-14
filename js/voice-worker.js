// The coach crab's voice, made in its own thread so the board never waits for it.
// Kokoro-82M (Apache-2.0) through kokoro-js. The model (about 92 MB) comes from Hugging Face the first
// time and is kept by the browser; the speech runtime and the voices come with this app.
import { KokoroTTS, env } from '../vendor/kokoro/kokoro.web.js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const HF_VOICE = v => 'https://huggingface.co/' + MODEL + '/resolve/main/voices/' + v + '.bin';
// only the .wasm file: its JavaScript loader is already inside kokoro.web.js
env.wasmPaths = { wasm: new URL('../vendor/kokoro/ort-wasm-simd-threaded.jsep.wasm', import.meta.url).href };

let tts = null, loading = null, busy = false, minGen = 0;
const queue = [];   // { id, gen, text, voice, speed, play }: lines to be spoken go before lines made in advance

function load() {
  if (tts) return Promise.resolve(tts);
  loading = loading || KokoroTTS.from_pretrained(MODEL, {
    dtype: 'q8', device: 'wasm',
    progress_callback: p => { if (p.status === 'progress' && /\.onnx$/.test(p.file || '')) postMessage({ type: 'progress', loaded: p.loaded, total: p.total }); },
  }).then(t => { tts = t; return t; }, e => { loading = null; throw e; });
  return loading;
}
// kokoro-js looks for voices in its own cache under their Hugging Face address: put ours there first
async function seed(v) {
  if (!/^[a-z]{2}_[a-z]+$/.test(v)) throw new Error('unknown voice');
  const c = await caches.open('kokoro-voices'), key = HF_VOICE(v);
  if (await c.match(key)) return;
  const r = await fetch(new URL('../vendor/kokoro/voices/' + v + '.bin', import.meta.url));
  if (!r.ok) throw new Error('voice file missing');
  await c.put(key, new Response(await r.arrayBuffer()));
}
// Lines already made, kept in this browser: about 150 KB each, the newest 500 kept.
const KEEP = 500, keyOf = j => 'https://crab.local/' + encodeURIComponent(j.voice + '|' + (j.speed || 1) + '|' + j.text);
async function fromDisk(j) {
  try {
    const r = await (await caches.open('crab-audio')).match(keyOf(j)); if (!r) return null;
    const rate = +r.headers.get('x-rate'), i16 = new Int16Array(await r.arrayBuffer()), f = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32767;
    return { audio: f, rate };
  } catch (e) { return null; }
}
let puts = 0;
async function toDisk(j, a, rate) {
  try {
    const i16 = new Int16Array(a.length); for (let i = 0; i < a.length; i++) i16[i] = Math.max(-1, Math.min(1, a[i])) * 32767;
    const c = await caches.open('crab-audio');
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
      await seed(job.voice);
      const t = await load();
      if (job.play && job.gen < minGen) { postMessage({ type: 'dropped', id: job.id }); continue; }   // moved on while we got ready
      const a = await t.generate(job.text, { voice: job.voice, speed: job.speed || 1 });
      await toDisk(job, a.audio, a.sampling_rate);
      postMessage({ type: 'audio', id: job.id, audio: a.audio, rate: a.sampling_rate }, [a.audio.buffer]);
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
