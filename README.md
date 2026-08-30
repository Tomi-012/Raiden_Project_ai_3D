# Project Raiden Ei

Project Raiden Ei is an anime focused LLM companion by Just Rayen. She listens, and remembers your conversations. It combines OpenAI's GPT, GPT-SoVITS voice synthesis, and Faster-Whisper ASR into a fully configurable conversational pipeline.

**tested with python 3.10 Windows >10 and Linux Ubuntu**

## ✨ Features

- 💬 **LLM-based dialogue** using OpenAI API (configurable system prompts)
- 🧠 **Conversation memory** (auto-trimmed history in `chat_history.json`)
- 🔊 **Voice generation** via GPT-SoVITS API
- 🎧 **Speech recognition** using Faster-Whisper
- 🌐 **Web client** (`client/index.html`) — chat by text or push-to-talk mic from the browser
- 📁 Clean YAML-based config for personality configuration

## ⚙️ Configuration

All prompts and parameters live in `character_config.yaml` (project root).

```yaml
OPENAI_API_KEY: sk-YOURAPIKEY        # <- put your real key here
model: "gpt-4.1-mini"
max_history_messages: 40

presets:
  default:
    system_prompt: |
      You are a helpful assistant named Raiden Ei.
      You speak like a snarky anime girl.
      Always refer to the user as "darling".

whisper:
  model: "base.en"
  device: "cpu"

sovits:
  url: "http://127.0.0.1:9880"
  ref_audio_path: character_files/main_sample.wav   # relative to project root
```

## 🛠️ Setup

```bash
pip install uv
uv pip install -r extra-req.txt
```

(`requirements.txt` / `install_reqs.sh` only contain GPT-SoVITS runtime deps — install them
inside your GPT-SoVITS environment, not here.)

For GPU Faster-Whisper you also need CUDA & cuDNN, plus `ffmpeg` for audio processing.

## 🧪 Usage

### 1. Web mode (recommended)

```bash
python server/web_api.py
```

Open http://127.0.0.1:8000 — type or hold the mic button to talk. Voice replies play
automatically when the GPT-SoVITS API is running.

### 2. CLI mode (push-to-talk in terminal)

```bash
python server/main_chat.py
```

Flow per turn: mic → Whisper transcribe → GPT (with history) → GPT-SoVITS voice → playback.

### Self-check

```bash
python server/test_pipeline.py
```

## 📌 Notes

- Voice output requires the [GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS) API running
  on `sovits.url` (default `http://127.0.0.1:9880`). Without it you still get text replies.
- `ref_audio_path` in the config is resolved relative to the project root.

## 🧑‍🎤 Credits

* Voice synthesis powered by [GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS)
* ASR via [Faster-Whisper](https://github.com/SYSTRAN/faster-whisper)
* Language model via [OpenAI GPT](https://platform.openai.com)

## 📜 License

MIT — feel free to clone, modify, and build your own waifu voice companion.
