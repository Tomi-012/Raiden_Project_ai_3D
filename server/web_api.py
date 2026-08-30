import base64
import re
import tempfile
from pathlib import Path

import requests
from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles

from config import CONFIG, ROOT, api_key_is_set
from process.llm_funcs import llm_scr
from process.tts_func.sovits_ping import sovits_bytes

app = FastAPI(title="Project Raiden")

JP_RE = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")
ID_WORDS = re.compile(
    r"\b(saya|kamu|aku|yang|dan|ini|itu|tidak|apa|adalah|dengan|untuk|kenapa|bagaimana|"
    r"sudah|belum|mau|boleh|banget|kok|sih|deh|nih|ya|darling)\b",
    re.I,
)

_whisper = None


def get_whisper():
    global _whisper
    if _whisper is None:
        from process.asr_func.asr_push_to_talk import load_whisper

        _whisper = load_whisper()
    return _whisper


@app.get("/api/health")
def health():
    sovits_ok = False
    try:
        requests.get(CONFIG.get("sovits", {}).get("url", "http://127.0.0.1:9880"), timeout=2)
        sovits_ok = True
    except Exception:
        pass
    return {"openai": api_key_is_set(), "sovits": sovits_ok}


@app.get("/api/history")
def history():
    return {"messages": llm_scr.load_history()[1:]}


@app.post("/api/history/clear")
def clear():
    llm_scr.clear_history()
    return {"ok": True}


@app.post("/api/chat/text")
async def chat_text(request: Request):
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(400, "invalid JSON body")
    text = str(body.get("text", "")).strip()
    if not text:
        raise HTTPException(400, "'text' is required")
    return await _chat_reply(text)


@app.post("/api/chat/voice")
async def chat_voice(request: Request):
    audio = await request.body()
    if not audio:
        raise HTTPException(400, "audio body is required")

    ct = request.headers.get("content-type", "")
    suffix = ".wav"
    if "webm" in ct:
        suffix = ".webm"
    elif "ogg" in ct:
        suffix = ".ogg"
    elif "mp4" in ct:
        suffix = ".mp4"

    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(audio)
        path = tmp.name
    try:
        from process.asr_func.asr_push_to_talk import transcribe_file

        text = transcribe_file(get_whisper(), path)
    finally:
        Path(path).unlink(missing_ok=True)

    if not text:
        return {"user_text": "", "reply": "", "audio": None}

    try:
        result = await _chat_reply(text)
    except HTTPException as e:
        return {"user_text": text, "reply": "", "audio": None, "error": e.detail}
    result["user_text"] = text
    return result


async def _tts_reply(reply):
    """Route by language: Japanese -> SoVITS (Raiden voice), Indonesian/other -> gTTS."""
    if JP_RE.search(reply):
        try:
            return base64.b64encode(sovits_bytes(reply, text_lang="ja")).decode("ascii"), "audio/wav", None
        except Exception as e:
            return None, None, str(e)
    try:
        import io

        from gtts import gTTS
        from starlette.concurrency import run_in_threadpool

        lang = "id" if ID_WORDS.search(reply) else "en"
        buf = io.BytesIO()
        await run_in_threadpool(gTTS(reply, lang=lang).write_to_fp, buf)
        mp3 = buf.getvalue()
        if not mp3:
            raise RuntimeError("gTTS produced no audio")
        return base64.b64encode(mp3).decode("ascii"), "audio/mpeg", None
    except Exception as e:
        return None, None, str(e)


JP_LINE = re.compile(r"JP[:ï¼š]\s*(.+)")
ID_LINE = re.compile(r"ID[:ï¼š]\s*(.+)")


def _split_bilingual(reply):
    mjp = JP_LINE.search(reply)
    mid = ID_LINE.search(reply)
    if not mjp:
        return reply, reply
    jp = mjp.group(1).strip()
    idn = mid.group(1).strip() if mid else ""
    display = jp + ("\n" + idn if idn else "")
    return jp, display


async def _chat_reply(text):
    try:
        reply = llm_scr.llm_response(text)
    except RuntimeError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(502, f"LLM error: {e}")

    tts_text, display = _split_bilingual(reply)

    audio_b64 = None
    tts_error = None
    audio_mime = "audio/wav"
    try:
        audio_b64, audio_mime, tts_error = await _tts_reply(tts_text)
    except Exception as e:
        tts_error = str(e)

    return {"reply": display, "audio": audio_b64, "audio_mime": audio_mime, "tts_error": tts_error}


@app.get("/api/models")
def list_models():
    models_dir = ROOT / "client" / "models"
    anims_dir = ROOT / "client" / "animations"
    files = sorted(p.name for p in models_dir.glob("*.vrm")) if models_dir.exists() else []
    anims = (
        sorted(p.name for p in anims_dir.iterdir() if p.suffix.lower() in (".vrma", ".fbx"))
        if anims_dir.exists()
        else []
    )
    preferred = "riko.vrm" if "riko.vrm" in files else (files[0] if files else "")
    return {"models": files, "preferred": preferred, "animations": anims}


app.mount("/", StaticFiles(directory=str(ROOT / "client"), html=True), name="client")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
