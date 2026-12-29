"""Self-check for the Riko pipeline. Run: python server/test_pipeline.py"""
import sys
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import CONFIG, ROOT, api_key_is_set, root_path
from process.llm_funcs import llm_scr
from process.tts_func import sovits_ping


def test_config_loads():
    assert CONFIG["presets"]["default"]["system_prompt"], "system prompt missing"
    assert (ROOT / "character_config.yaml").is_file()
    print("ok: config loads, ROOT =", ROOT)


def test_api_key_guard():
    if api_key_is_set():
        print("ok: api key is set (live check skipped)")
        return
    try:
        llm_scr.llm_response("hi")
    except RuntimeError as e:
        assert "Provider" in str(e)
        print("ok: placeholder api key raises clear RuntimeError")
        return
    raise AssertionError("expected RuntimeError for placeholder key")


def test_history_trim():
    fake = [llm_scr._system_message()]
    for i in range(100):
        fake.append({"role": "user", "content": [{"type": "input_text", "text": str(i)}]})
    trimmed = llm_scr._trim(fake)
    assert trimmed[0]["role"] == "system"
    assert len(trimmed) == 1 + llm_scr.MAX_HISTORY
    assert trimmed[-1]["content"][0]["text"] == "99"
    print(f"ok: history trims to system + {llm_scr.MAX_HISTORY}")


def test_ref_audio_resolves():
    ref = root_path(CONFIG["sovits"]["ref_audio_path"])
    assert ref.is_file(), f"ref audio missing: {ref}"
    payload = sovits_ping._payload("test")
    assert payload["text"] == "test"
    assert Path(payload["ref_audio_path"]).is_file()
    print("ok: ref audio resolves ->", payload["ref_audio_path"])


def test_tts_url():
    assert sovits_ping._tts_url().endswith("/tts")
    print("ok: tts url ->", sovits_ping._tts_url())


def test_sovits_down_is_clean():
    import requests
    with patch.object(sovits_ping.requests, 'post', side_effect=requests.ConnectionError('offline fixture')):
        try:
            sovits_ping.sovits_bytes('test', timeout=1)
        except requests.ConnectionError:
            print('ok: simulated voice outage propagates cleanly (not a live readiness test)')
            return
    raise AssertionError('expected simulated voice outage')


if __name__ == "__main__":
    test_config_loads()
    test_api_key_guard()
    test_history_trim()
    test_ref_audio_resolves()
    test_tts_url()
    test_sovits_down_is_clean()
    print("\nALL CHECKS PASSED")
