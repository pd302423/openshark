#!/usr/bin/env python3
"""Make the recorded lines of OpenShark's Coach bots and crab: sounds/lines/<who>/<event>-<n>.mp3.

The texts and voice descriptions live in js/bots.js. For each character:
  1. Qwen3-TTS VoiceDesign makes its voice from the written description, speaking one sample line;
  2. Qwen3-TTS Base copies that sample's voice onto every line, so the character always sounds the same.
Only lines whose text changed are made again (sounds/lines/index.json remembers the texts).

Set-up, once (about 10 GB, needs an NVIDIA graphics card):
  uv venv -p 3.12 ~/.local/share/openshark-voice/venv
  uv pip install --python ~/.local/share/openshark-voice/venv/bin/python torch torchaudio qwen-tts soundfile
Run from the app folder:
  ~/.local/share/openshark-voice/venv/bin/python voice/make_lines.py [--only deja,vix] [--limit 2]
Needs node (to read js/bots.js) and ffmpeg (to trim, even out the loudness and encode MP3).
"""
import argparse, json, os, subprocess, sys, tempfile, time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

APP = Path(__file__).resolve().parent.parent
OUT = APP / 'sounds' / 'lines'
REFS = Path(os.environ.get('OPENSHARK_VOICE_REFS', Path.home() / '.local/share/openshark-voice/refs'))
DESIGN = 'Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign'
BASE = 'Qwen/Qwen3-TTS-12Hz-1.7B-Base'
SEED = 20261215

# the sample line each voice is designed with (in character, about ten seconds)
SAMPLE = {
    'deja': 'Ooooh, hello there. I remember every game you ever played, you know. Every single move. Shall we play one again?',
    'vix': 'Well, hello there. I have been watching your games, and I know all your little habits. Shall we play?',
    'page': 'Oh, hi! I have read every single one of your games, and I took lots and lots of notes. Openings are my favourite thing!',
    'tank': 'Hm. I am Tank. I am old, I am slow, and I do not go down easily. Take your time. I have got plenty of it.',
    'crab': 'Good game! Let us go through it together, and see what went well and where things slipped.',
}
# a little sound treatment per character, as ffmpeg filters (the ghost gets an echo)
EFFECT = {'deja': 'aecho=0.8:0.6:70|140:0.22|0.12'}


def read_bots():
    js = "import('./js/bots.js').then(m => { const v = {}; for (const c of Object.values(m.CHARS)) v[c.id] = c.voice; v.crab = m.COACH_VOICE; console.log(JSON.stringify({ voices: v, lines: m.LINES })); })"
    r = subprocess.run(['node', '--input-type=module', '-e', js], cwd=APP, capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def load(name):
    from qwen_tts import Qwen3TTSModel
    return Qwen3TTSModel.from_pretrained(name, device_map='cuda:0', dtype=torch.bfloat16)


def encode(wav, sr, dest, who):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix='.wav') as t:
        sf.write(t.name, wav, sr)
        trim = 'silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.04,areverse,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.08,areverse'
        chain = ','.join(f for f in [trim, EFFECT.get(who, ''), 'loudnorm=I=-17:TP=-1.5:LRA=9', 'aresample=24000'] if f)
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', t.name, '-af', chain, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '56k', str(dest)], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='', help='comma-separated characters (deja, vix, page, tank, crab)')
    ap.add_argument('--limit', type=int, default=0, help='at most this many lines per character (for a quick try)')
    ap.add_argument('--batch', type=int, default=2)   # more at once runs out of memory on an 8 GB card
    a = ap.parse_args()
    data = read_bots()
    who_all = [w for w in data['lines'] if not a.only or w in a.only.split(',')]
    idx_path = OUT / 'index.json'
    index = json.loads(idx_path.read_text()) if idx_path.exists() else {}

    # what needs making
    todo = {}
    for who in who_all:
        n_done = 0
        for ev, texts in data['lines'][who].items():
            for n, text in enumerate(texts):
                key = f'{who}/{ev}-{n}.mp3'
                if index.get(key) == text and (OUT / key).exists():
                    continue
                if a.limit and n_done >= a.limit:
                    continue
                todo.setdefault(who, []).append((key, text)); n_done += 1
    if not todo:
        print('Every line is up to date.'); return
    print('To make:', {w: len(v) for w, v in todo.items()})

    # 1. the voices, designed from their descriptions (once; kept in REFS)
    REFS.mkdir(parents=True, exist_ok=True)
    need = [w for w in todo if not (REFS / f'{w}.wav').exists() or (REFS / f'{w}.txt').read_text() != data['voices'][w]]
    if need:
        m = load(DESIGN)
        for w in need:
            torch.manual_seed(SEED)
            wavs, sr = m.generate_voice_design(text=SAMPLE[w], instruct=data['voices'][w], language='English')
            sf.write(REFS / f'{w}.wav', wavs[0], sr)
            (REFS / f'{w}.txt').write_text(data['voices'][w])
            print('designed', w, f'{len(wavs[0]) / sr:.1f}s')
        del m; torch.cuda.empty_cache()

    # 2. every line in that voice
    m = load(BASE)
    t0, made = time.time(), 0
    for who, items in todo.items():
        prompt = m.create_voice_clone_prompt(ref_audio=str(REFS / f'{who}.wav'), ref_text=SAMPLE[who])
        for i in range(0, len(items), a.batch):
            chunk = items[i:i + a.batch]
            torch.manual_seed(SEED + i)
            wavs, sr = m.generate_voice_clone(text=[t for _, t in chunk], language=['English'] * len(chunk), voice_clone_prompt=prompt * len(chunk))
            for (key, text), wav in zip(chunk, wavs):
                encode(np.asarray(wav, dtype=np.float32), sr, OUT / key, who)
                index[key] = text; made += 1
            idx_path.write_text(json.dumps(index, indent=0, ensure_ascii=False, sort_keys=True))
            print(f'{who}: {min(i + a.batch, len(items))}/{len(items)} · {made} lines in {time.time() - t0:.0f}s', flush=True)
    print('done')


if __name__ == '__main__':
    sys.exit(main())
