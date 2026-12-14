# Your own voice for the coach crab (optional)

A small program for your own computer. It clones your voice from a 15-second recording, using
[Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS) (Apache-2.0), and the crab speaks its lines in it.
Your recording never leaves your computer. Only clone your own voice, or a voice you have permission to use.

It needs an NVIDIA graphics card for good speed (it also runs on the processor, slowly), and about 6 GB
of downloads: PyTorch, and the 0.6B model from Hugging Face the first time it starts.

## Set up, once (Linux, with [uv](https://docs.astral.sh/uv/))

```sh
uv venv --python 3.12 ~/.local/share/openshark-voice/venv
. ~/.local/share/openshark-voice/venv/bin/activate
uv pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu130
uv pip install qwen-tts soundfile
```

## Use

```sh
voice/start.sh
```

Then in OpenShark: Settings → Crab voice → **My own voice (this computer)** → **Record my voice**.
While the program isn't running, the crab uses the AI voice instead.

It listens only on `127.0.0.1:8643` and answers only OpenShark's pages (the published site and the local
server). Recordings are kept in `~/.local/share/openshark-voice/`; **Delete my recording** in Settings removes them.
Chrome may ask once whether the published site may "access other apps and services on this device": allow it
so the page can reach the program.
