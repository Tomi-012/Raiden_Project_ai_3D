import itertools
import json
import re
import threading
from datetime import datetime

from openai import OpenAI

from config import CONFIG, root_path

HISTORY_FILE = root_path(CONFIG.get("history_file", "chat_history.json"))
MAX_HISTORY = int(CONFIG.get("max_history_messages", 40))
SYSTEM_PROMPT_TEXT = CONFIG["presets"]["default"]["system_prompt"]
MEMORY_FILE = root_path(CONFIG.get("memory", {}).get("file", "raiden_memory.json"))
MEMORY_EVERY = int(CONFIG.get("memory", {}).get("update_every", 6))

# Providers: round-robin rotation + automatic failover to the next on error.
PROVIDERS = []
_legacy_key = CONFIG.get("OPENAI_API_KEY", "")
if _legacy_key and _legacy_key != "sk-YOURAPIKEY":
    PROVIDERS.append({
        "name": "openai",
        "api_key": _legacy_key,
        "api_base": CONFIG.get("llm", {}).get("api_base"),
        "model": CONFIG.get("model", "gpt-4.1-mini"),
    })
for p in CONFIG.get("providers", []):
    if p.get("api_key"):
        PROVIDERS.append(p)

_rr = itertools.cycle(range(len(PROVIDERS))) if PROVIDERS else None
_rr_lock = threading.Lock()


def _rotate():
    with _rr_lock:
        return next(_rr)


def _system_message():
    facts = load_memory()
    content = SYSTEM_PROMPT_TEXT
    content += (f"\n\n[WAKTU NYATA SAAT INI: {_now_str()}] "
                "ATURAN WAJIB: jika darling bertanya jam/berapa waktu/tanggal/hari, "
                "kamu HARUS menyebutkan angka waktu nyata di atas di dalam jawabanmu "
                "(tetap dalam gaya bicara Raiden, jangan berfilosofi menghindar).")
    if facts:
        content += "\n\n[FAKTA YANG KAMU INGAT TENTANG DARLING — pakai bila relevan, jangan dibacakan]\n" + "\n".join("- " + f for f in facts)
    return {"role": "system", "content": content}


_DAYS_ID = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]
_MONTHS_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli",
              "Agustus", "September", "Oktober", "November", "Desember"]


def _now_str():
    try:
        from zoneinfo import ZoneInfo
        now = datetime.now(ZoneInfo("Asia/Jakarta"))
    except Exception:
        now = datetime.now()
    return (f"{_DAYS_ID[now.weekday()]}, {now.day} {_MONTHS_ID[now.month - 1]} {now.year} "
            f"pukul {now.strftime('%H.%M')} WIB")


# ==== Long-term memory: auto-learn facts about the user ====
_mem_lock = threading.Lock()
_turn_count = 0


def load_memory():
    try:
        with open(MEMORY_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return []


def _save_memory(facts):
    MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(MEMORY_FILE, "w", encoding="utf-8") as f:
        json.dump(facts[:40], f, ensure_ascii=False, indent=1)


def _update_memory_async(provider, recent_messages):
    def work():
        try:
            convo = "\n".join(f"{m['role']}: {m['content']}" for m in recent_messages[-8:])
            client = OpenAI(api_key=provider["api_key"], base_url=provider.get("api_base"))
            r = client.chat.completions.create(
                model=provider["model"],
                messages=[
                    {"role": "system", "content": (
                        "Ekstrak fakta penting TAHAN-LAMA tentang user dari percakapan ini "
                        "(nama, panggilan, hobi, kebiasaan, pekerjaan, hal yang disukai/benci, "
                        "info pribadi yang berulang). Balas HANYA JSON array of strings, "
                        "maksimal 5 item, bahasa Indonesia. Jika tidak ada fakta baru balas []."
                    )},
                    {"role": "user", "content": convo},
                ],
                temperature=0.3,
                max_tokens=300,
            )
            raw = (r.choices[0].message.content or "").strip()
            raw = raw.split("```")[-1].strip("`\n ")
            if raw.startswith("["):
                new_facts = json.loads(raw)
                if isinstance(new_facts, list):
                    with _mem_lock:
                        cur = load_memory()
                        seen = {f.casefold() for f in cur}
                        for f in new_facts:
                            if isinstance(f, str) and f.strip() and f.strip().casefold() not in seen:
                                cur.append(f.strip())
                                seen.add(f.strip().casefold())
                        _save_memory(cur)
                    print(f"[memory] updated: +{len(new_facts)} facts (total {len(cur)})")
        except Exception as e:
            print(f"[memory] update skipped: {e}")

    threading.Thread(target=work, daemon=True).start()


def _normalize_entry(entry):
    if isinstance(entry.get("content"), list):
        entry["content"] = " ".join(p.get("text", "") for p in entry["content"])
    return entry


def load_history():
    if HISTORY_FILE.exists():
        try:
            with open(HISTORY_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if data and data[0].get("role") == "system":
                return [_normalize_entry(e) for e in data]
        except Exception:
            pass
    return [_system_message()]


def save_history(history):
    HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(HISTORY_FILE, "w", encoding="utf-8") as f:
        json.dump(history, f, indent=2, ensure_ascii=False)


def clear_history():
    save_history(load_history()[:1])


def _trim(history):
    system, rest = history[:1], history[1:]
    return system + rest[-MAX_HISTORY:]


def _call(provider, messages):
    client = OpenAI(api_key=provider["api_key"], base_url=provider.get("api_base"))
    kwargs = {}
    if str(provider.get("model", "")).lower().startswith("glm"):
        kwargs["extra_body"] = {"thinking": {"type": "disabled"}}  # 3x faster for chat persona
    response = client.chat.completions.create(
        model=provider["model"],
        messages=messages,
        temperature=1,
        top_p=1,
        max_tokens=400,
        **kwargs,
    )
    return response.choices[0].message.content or ""


_TIME_HINT = re.compile(r"\b(jam|pukul|tanggal|hari apa|hari ini|waktu|sekarang|what time|date|time)\b", re.I)


def llm_response(user_input):
    if user_input is None or not str(user_input).strip():
        raise ValueError("user_input is empty")
    if not PROVIDERS:
        raise RuntimeError(
            "No LLM provider configured. Set 'providers' (or OPENAI_API_KEY) in character_config.yaml."
        )

    messages = load_history()
    user_text = str(user_input)
    if _TIME_HINT.search(user_text):
        user_text += f"\n\n(catatan sistem, WAJIB dipatuhi: sekarang {_now_str()} — sebutkan angka ini saat menjawab soal waktu)"
    messages.append({"role": "user", "content": user_text})

    start = _rotate()
    errors = []
    for i in range(len(PROVIDERS)):
        provider = PROVIDERS[(start + i) % len(PROVIDERS)]
        try:
            reply = _call(provider, messages)
            if not reply.strip():
                raise RuntimeError("empty reply")
            messages.append({"role": "assistant", "content": reply})
            save_history(_trim(messages))
            global _turn_count
            with _mem_lock:
                _turn_count += 1
                do_learn = (_turn_count % MEMORY_EVERY == 0)
            if do_learn:
                learner = next((p for p in PROVIDERS if p.get("name") == "gemini"), PROVIDERS[0])
                _update_memory_async(learner, messages)
            return reply
        except Exception as e:
            errors.append(f"[{provider.get('name', '?')}] {type(e).__name__}: {e}")

    raise RuntimeError("All providers failed -> " + " | ".join(errors))


if __name__ == "__main__":
    print(llm_response("Hello Raiden!"))
