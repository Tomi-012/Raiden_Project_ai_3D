import requests

from config import CONFIG, root_path
from voices import STYLES, voice_profile

SOVITS = CONFIG.get("sovits", {})
DEFAULT_URL = "http://127.0.0.1:9880"


def _payload(text, voice_id='shogun', style='neutral', speed=1.0):
    profile = voice_profile(voice_id)
    preset = STYLES.get(style, STYLES['neutral'])
    refs = profile.get('style_references')
    styled = refs.get(style, {}) if isinstance(refs, dict) else {}
    profile = {**profile, **styled}
    ref = root_path(profile.get("ref_audio_path", ""))
    if not ref.is_file():
        raise FileNotFoundError(
            f"ref_audio_path not found: {ref}. Fix 'sovits.ref_audio_path' in character_config.yaml."
        )
    return {
        "text": text,
        "text_lang": profile.get("text_lang", "ja"),
        "ref_audio_path": str(ref),
        "prompt_text": profile.get("prompt_text", ""),
        "prompt_lang": profile.get("prompt_lang", "ja"),
        "speed_factor": round(max(0.8, min(1.25, speed * preset['speed'])), 3),
        "temperature": preset['temperature'],
        "top_k": 15,
        "top_p": 0.9,
        "text_split_method": "cut0",
        "batch_size": 1,
        "fragment_interval": 0.12,
        "parallel_infer": False,
        "seed": 42,
        "media_type": "wav",
    }


def _tts_url():
    return SOVITS.get("url", DEFAULT_URL).rstrip("/") + "/tts"


def sovits_bytes(text, text_lang=None, timeout=45, voice_id='shogun', style='neutral', speed=1.0) -> bytes:
    payload = _payload(text, voice_id, style, speed)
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
