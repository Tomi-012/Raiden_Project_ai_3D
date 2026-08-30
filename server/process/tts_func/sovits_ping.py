import requests

from config import CONFIG, root_path

SOVITS = CONFIG.get("sovits", {})
DEFAULT_URL = "http://127.0.0.1:9880"


def _payload(text):
    ref = root_path(SOVITS.get("ref_audio_path", ""))
    if not ref.is_file():
        raise FileNotFoundError(
            f"ref_audio_path not found: {ref}. Fix 'sovits.ref_audio_path' in character_config.yaml."
        )
    return {
        "text": text,
        "text_lang": SOVITS.get("text_lang", "en"),
        "ref_audio_path": str(ref),
        "prompt_text": SOVITS.get("prompt_text", ""),
        "prompt_lang": SOVITS.get("prompt_lang", "en"),
    }


def _tts_url():
    return SOVITS.get("url", DEFAULT_URL).rstrip("/") + "/tts"


def sovits_bytes(text, text_lang=None, timeout=120) -> bytes:
    payload = _payload(text)
    if text_lang:
        payload["text_lang"] = text_lang
    response = requests.post(_tts_url(), json=payload, timeout=timeout)
    response.raise_for_status()
    return response.content


def sovits_gen(text, output_wav_path="output.wav", timeout=120):
    data = sovits_bytes(text, timeout=timeout)
    with open(output_wav_path, "wb") as f:
        f.write(data)
    return output_wav_path


def play_audio(path):
    import sounddevice as sd
    import soundfile as sf

    data, samplerate = sf.read(path)
    sd.play(data, samplerate)
    sd.wait()


if __name__ == "__main__":
    import time

    start = time.time()
    out = sovits_gen("if you hear this, that means it is set up correctly", "output.wav")
    print(f"saved {out} in {time.time() - start:.2f}s")
