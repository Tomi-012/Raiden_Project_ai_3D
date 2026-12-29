import os
import sys
import types
import time

import numpy as np
import sounddevice as sd
import soundfile as sf

TARGET_SR = 16000


def _stub_av():
    stub = types.ModuleType("av")

    def _unavailable(*args, **kwargs):
        raise RuntimeError("PyAV unavailable on this system (blocked by Windows policy). Only decoded audio (wav) is supported.")

    setattr(stub, "open", _unavailable)
    logging = types.ModuleType("av.logging")
    setattr(stub, "logging", logging)
    sys.modules["av"] = stub
    sys.modules["av.logging"] = logging


def load_whisper(local_files_only=False):
    cfg_model, cfg_device, cfg_compute = "base", "cpu", "int8"
    try:
        from config import CONFIG
        cfg = CONFIG.get("whisper", {})
        cfg_model = cfg.get("model", cfg_model)
        cfg_device = cfg.get("device", cfg_device)
        cfg_compute = cfg.get("compute_type", cfg_compute)
    except Exception:
        pass
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        _stub_av()
        from faster_whisper import WhisperModel
    return WhisperModel(cfg_model, device=cfg_device, compute_type=cfg_compute,
                        cpu_threads=4, num_workers=1, local_files_only=local_files_only)


def load_audio(path):
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    data = data.mean(axis=1)
    if sr != TARGET_SR:
        n = int(len(data) * TARGET_SR / sr)
        data = np.interp(np.linspace(0.0, len(data) - 1.0, n), np.arange(len(data), dtype=np.float64), data).astype("float32")
    return data


def record_audio(output_file="recording.wav", samplerate=TARGET_SR, max_seconds=60):
    if os.path.exists(output_file):
        os.remove(output_file)

    print("Press ENTER to start recording...")
    input()
    print("Recording... Press ENTER to stop")

    recording = sd.rec(
        int(max_seconds * samplerate),
        samplerate=samplerate,
        channels=1,
        dtype="float64",
    )
    started = time.monotonic()
    input()
    sd.stop()
    print("Saving audio...")
    actual_frames = max(1, min(len(recording), int((time.monotonic() - started) * samplerate)))
    sf.write(output_file, recording[:actual_frames], samplerate)


def transcribe_array(model, audio):
    segments, _ = model.transcribe(audio, beam_size=1, vad_filter=True,
                                  vad_parameters={'min_silence_duration_ms': 400}, condition_on_previous_text=False)
    return " ".join(segment.text for segment in segments).strip()


def transcribe_file(model, path):
    # ponytail: no PyAV/ffmpeg fallback for exotic containers; client & CLI always send 16k-mono wav
    return transcribe_array(model, load_audio(path))


def record_and_transcribe(model, output_file="recording.wav", samplerate=TARGET_SR):
    record_audio(output_file, samplerate)
    print("Transcribing...")
    text = transcribe_file(model, output_file)
    print(f"Transcription: {text}")
    return text


if __name__ == "__main__":
    model = load_whisper()
    print(f"Got: '{record_and_transcribe(model)}'")
