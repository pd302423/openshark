#!/usr/bin/env python3
"""OpenShark: your own voice for the coach crab, made on this computer.

A small local program. It clones the voice in a short recording of you (Qwen3-TTS, Apache-2.0) and says
the crab's lines in it. It runs on your graphics card when there is one (NVIDIA, CUDA), otherwise on the
processor (much slower).

It only listens on this computer (127.0.0.1) and only answers OpenShark's own pages. Your recording and
everything made from it stay in the data folder below; nothing is sent anywhere.

    python server.py            # then choose "My own voice" in OpenShark's Settings
"""
import hashlib, io, json, os, shutil, sys, threading, time, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from urllib.parse import unquote

PORT = int(os.environ.get('OPENSHARK_VOICE_PORT', '8643'))
HOST = '127.0.0.1'
MODEL = os.environ.get('OPENSHARK_VOICE_MODEL', 'Qwen/Qwen3-TTS-12Hz-0.6B-Base')
DATA = Path(os.environ.get('OPENSHARK_VOICE_DATA', Path.home() / '.local/share/openshark-voice'))
REC, REC_TEXT, CACHE = DATA / 'my-voice.wav', DATA / 'my-voice.txt', DATA / 'lines'   # lines already said, kept
# the pages allowed to use it: the published app and the local one
ORIGINS = {'https://pd302423.github.io', 'http://127.0.0.1:8642', 'http://localhost:8642'}
ORIGINS |= set(filter(None, os.environ.get('OPENSHARK_VOICE_ORIGINS', '').split(',')))
HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}
MAX_TEXT, MAX_REC = 400, 8 * 1024 * 1024

state = {'model': None, 'prompt': None, 'device': None, 'error': '', 'loading': True}
gpu = threading.Lock()


def load():
    try:
        import torch
        from qwen_tts import Qwen3TTSModel
        cuda = torch.cuda.is_available()
        state['device'] = torch.cuda.get_device_name(0) if cuda else 'processor'
        state['model'] = Qwen3TTSModel.from_pretrained(
            MODEL, device_map='cuda:0' if cuda else 'cpu',
            dtype=torch.bfloat16 if cuda else torch.float32, attn_implementation='sdpa')
        if REC.exists() and REC_TEXT.exists():
            make_prompt()
        print(f'Ready on {state["device"]}. Recording: {"yes" if state["prompt"] else "not yet"}.', flush=True)
    except Exception as e:  # shown in OpenShark's settings
        state['error'] = f'{type(e).__name__}: {e}'
        print('Could not load the voice model:', state['error'], file=sys.stderr, flush=True)
    finally:
        state['loading'] = False


def make_prompt():
    """Read the recording once; every line after that reuses it."""
    import soundfile as sf
    a, sr = sf.read(str(REC), dtype='float32', always_2d=False)
    if a.ndim > 1:
        a = a.mean(axis=1)
    with gpu:
        state['prompt'] = state['model'].create_voice_clone_prompt(
            ref_audio=(a, sr), ref_text=REC_TEXT.read_text().strip(), x_vector_only_mode=False)


# The graphics card makes several pieces together almost as fast as one (6 pieces: about 6 s for 18 s of speech),
# so pieces that arrive while it is busy wait and are made together. Pieces to be spoken go first; pieces for a
# line you left are dropped.
BATCH = int(os.environ.get('OPENSHARK_VOICE_BATCH', '6'))
jobs, jobs_cv, min_gen = [], threading.Condition(), {}   # page id -> lines before this one are no longer wanted


class Job:
    def __init__(self, text, play, gen, page):
        self.text, self.play, self.gen, self.page, self.done, self.out, self.err = text, play, gen, page, threading.Event(), None, None


def kept(text):
    return CACHE / (hashlib.sha1(text.encode()).hexdigest() + '.wav')


def say(text, play=True, gen=0, page=''):
    f = kept(text)
    if f.exists():
        return f.read_bytes()
    j = Job(text, play, gen, page)
    with jobs_cv:
        jobs.append(j); jobs_cv.notify()
    j.done.wait()
    if j.err:
        raise j.err
    return j.out


def maker():
    while True:
        with jobs_cv:
            while not jobs:
                jobs_cv.wait()
            # the other pieces of the same line arrive a few milliseconds later: gather them
            end = time.time() + 0.06
            while len(jobs) < BATCH and time.time() < end:
                jobs_cv.wait(end - time.time())
            for j in [j for j in jobs if j.play and j.gen < min_gen.get(j.page, 0)]:
                jobs.remove(j); j.err = LookupError('skipped'); j.done.set()
            jobs.sort(key=lambda j: not j.play)            # stable: in order, spoken ones first
            take = jobs[:BATCH]; del jobs[:BATCH]
        if not take:
            continue
        t = time.time()
        try:
            with gpu:
                n = len(take)
                # at most about one second per 10 letters (+2): a poor recording can make the model ramble on
                cap = int(12.5 * (max(len(j.text) for j in take) / 10 + 2))
                wavs, sr = state['model'].generate_voice_clone(text=[j.text for j in take], language=['English'] * n, voice_clone_prompt=state['prompt'], max_new_tokens=cap)
            CACHE.mkdir(parents=True, exist_ok=True)
            for j, w in zip(take, wavs):
                j.out = wav_bytes(np.asarray(w, dtype=np.float32), sr)
                try:
                    kept(j.text).write_bytes(j.out)
                except OSError:
                    pass
            print(f'{time.time() - t:.2f}s for {sum(len(w) for w in wavs) / sr:.2f}s of speech in {n} pieces', flush=True)
        except Exception as e:
            for j in take:
                j.err = e
        for j in take:
            j.done.set()


def wav_bytes(a, sr):
    b = io.BytesIO()
    with wave.open(b, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((np.clip(a, -1, 1) * 32767).astype('<i2').tobytes())
    return b.getvalue()


class H(BaseHTTPRequestHandler):
    server_version = 'OpenSharkVoice'

    def log_message(self, fmt, *args):
        pass

    def allowed(self):
        return self.headers.get('Host') in HOSTS and self.headers.get('Origin') in ORIGINS

    def head(self, code, type_=None, length=0, extra=None):
        self.send_response(code)
        o = self.headers.get('Origin')
        if o in ORIGINS:
            self.send_header('Access-Control-Allow-Origin', o)
            self.send_header('Vary', 'Origin')
        self.send_header('Cross-Origin-Resource-Policy', 'cross-origin')
        self.send_header('Cache-Control', 'no-store')
        if type_:
            self.send_header('Content-Type', type_)
        self.send_header('Content-Length', str(length))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def reply(self, code, obj=None, body=None, type_='application/json', extra=None):
        data = body if body is not None else json.dumps(obj).encode()
        self.head(code, type_, len(data), extra)
        self.wfile.write(data)

    def do_OPTIONS(self):
        if not self.allowed():
            return self.reply(403, {'error': 'not allowed'})
        self.head(204, extra={
            'Access-Control-Allow-Methods': 'GET, POST',
            'Access-Control-Allow-Headers': 'Content-Type, X-Text',
            'Access-Control-Allow-Private-Network': 'true',
            'Access-Control-Expose-Headers': 'X-Rate',
            'Access-Control-Max-Age': '600'})

    def do_GET(self):
        if not self.allowed():
            return self.reply(403, {'error': 'not allowed'})
        if self.path == '/status':
            return self.reply(200, {'app': 'openshark-voice', 'loading': state['loading'], 'ready': state['model'] is not None,
                                    'recorded': state['prompt'] is not None, 'device': state['device'], 'error': state['error'],
                                    'model': MODEL.split('/')[-1]})
        self.reply(404, {'error': 'not found'})

    def body(self, cap):
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > cap:
            raise ValueError('too large or empty')
        return self.rfile.read(n)

    def do_POST(self):
        if not self.allowed():
            return self.reply(403, {'error': 'not allowed'})
        try:
            if self.path == '/say':
                if state['prompt'] is None:
                    return self.reply(409, {'error': 'Record your voice first.' if state['model'] else 'The voice model is not loaded.'})
                req = json.loads(self.body(4096))
                text = str(req.get('text', '')).strip()[:MAX_TEXT]
                if not text:
                    return self.reply(400, {'error': 'no text'})
                try:
                    data = say(text, bool(req.get('play', True)), int(req.get('gen', 0)), str(req.get('page', ''))[:40])
                except LookupError:
                    return self.reply(410, {'error': 'skipped'})
                return self.reply(200, body=data, type_='audio/wav')
            if self.path == '/voice':
                if state['model'] is None:
                    return self.reply(409, {'error': 'The voice model is not loaded.'})
                text = (self.headers.get('X-Text') or '').strip()
                data = self.body(MAX_REC)
                if not text or data[:4] != b'RIFF':
                    return self.reply(400, {'error': 'Send a WAV recording and what it says.'})
                DATA.mkdir(parents=True, exist_ok=True)
                REC.write_bytes(data)
                shutil.rmtree(CACHE, ignore_errors=True)       # lines in the old voice
                REC_TEXT.write_text(unquote(text))  # sent URL-encoded: headers carry only plain characters
                make_prompt()
                return self.reply(200, {'recorded': True})
            if self.path == '/cancel':     # you moved on: drop the pieces of earlier lines that were still waiting
                req = json.loads(self.body(256)); page, g = str(req.get('page', ''))[:40], int(req.get('gen', 0))
                with jobs_cv:
                    if len(min_gen) > 200:
                        min_gen.clear()
                    min_gen[page] = max(min_gen.get(page, 0), g); jobs_cv.notify()
                return self.reply(200, {'ok': True})
            if self.path == '/forget':
                for p in (REC, REC_TEXT):
                    p.unlink(missing_ok=True)
                shutil.rmtree(CACHE, ignore_errors=True)
                state['prompt'] = None
                return self.reply(200, {'recorded': False})
        except Exception as e:
            return self.reply(500, {'error': f'{type(e).__name__}: {e}'})
        self.reply(404, {'error': 'not found'})


if __name__ == '__main__':
    threading.Thread(target=load, daemon=True).start()
    threading.Thread(target=maker, daemon=True).start()
    print(f'OpenShark voice on http://{HOST}:{PORT} (data in {DATA}). Loading {MODEL}...', flush=True)
    ThreadingHTTPServer((HOST, PORT), H).serve_forever()
