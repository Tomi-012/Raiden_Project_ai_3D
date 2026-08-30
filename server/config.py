from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]

with open(ROOT / "character_config.yaml", "r", encoding="utf-8") as f:
    CONFIG = yaml.safe_load(f)


def root_path(rel) -> Path:
    p = Path(rel)
    return p if p.is_absolute() else ROOT / p


def api_key_is_set() -> bool:
    key = CONFIG.get("OPENAI_API_KEY", "")
    if key and key != "sk-YOURAPIKEY":
        return True
    return any(p.get("api_key") for p in CONFIG.get("providers", []))
