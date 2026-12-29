import uuid
from pathlib import Path

from process.asr_func.asr_push_to_talk import load_whisper, record_and_transcribe
from process.llm_funcs.llm_scr import llm_response, parse_reply
from process.tts_func.sovits_ping import play_audio, sovits_gen

AUDIO_DIR = Path(__file__).resolve().parent / "audio"

whisper_model = load_whisper()

print("\n========= Starting Chat (CLI)... =========\n")
while True:
    try:
        AUDIO_DIR.mkdir(parents=True, exist_ok=True)
        user_text = record_and_transcribe(whisper_model, AUDIO_DIR / "conversation.wav")
        if not user_text:
            continue

        reply = llm_response(user_text)
        print(f"Riko: {reply}")

        out_path = AUDIO_DIR / f"output_{uuid.uuid4().hex}.wav"
        if sovits_gen(parse_reply(reply)['spoken_ja'] or reply, out_path):
            play_audio(out_path)

        for fp in AUDIO_DIR.glob("*.wav"):
            fp.unlink(missing_ok=True)
    except KeyboardInterrupt:
        print("\nBye!")
        break
    except Exception as e:
        print(f"Error: {e}")
