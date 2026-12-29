import os
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
_ENV_PATTERN = re.compile(r'\$\{([A-Za-z0-9_|]+)\}')


def _expand_env(value):
    if isinstance(value, str):
        def replace(match):
            for var in match.group(1).split('|'):
                resolved = os.environ.get(var.strip())
                if resolved:
                    return resolved
            return ''
        return _ENV_PATTERN.sub(replace, value)
    if isinstance(value, list):
        return [_expand_env(item) for item in value]
    if isinstance(value, dict):
        return {k: _expand_env(v) for k, v in value.items()}
    return value


def _deep_merge(base, override):
    result = dict(base)
    for key, value in (override or {}).items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _deep_merge(result[key], value)
        else:
            result[key] = value
    return result


def _apply_provider_keys(config, key_map):
    if not isinstance(key_map, dict):
        return
    for provider in config.get('providers', []):
        if not isinstance(provider, dict):
            continue
        for lookup in (provider.get('name'), provider.get('group')):
            if lookup and key_map.get(lookup):
                provider['api_key'] = str(key_map[lookup])
                break


def load_config():
    with open(ROOT / 'character_config.yaml', 'r', encoding='utf-8') as f:
        data = yaml.safe_load(f) or {}
    local_path = ROOT / 'character_config.local.yaml'
    local_data = {}
    if local_path.is_file():
        with open(local_path, 'r', encoding='utf-8') as f:
            local_data = yaml.safe_load(f) or {}
    provider_keys = local_data.pop('provider_keys', None) if isinstance(local_data, dict) else None
    merged = _deep_merge(data, local_data)
    expanded = _expand_env(merged)
    if provider_keys:
        _apply_provider_keys(expanded, _expand_env(provider_keys))
    return expanded


CONFIG = load_config()


def root_path(rel) -> Path:
    p = Path(rel)
    return p if p.is_absolute() else ROOT / p


def _valid_key(value) -> bool:
    if not isinstance(value, str):
        return False
    text = value.strip()
    return bool(text) and 'YOUR' not in text and '${' not in text


def api_key_is_set() -> bool:
    if _valid_key(CONFIG.get('OPENAI_API_KEY', '')):
        return True
    return any(_valid_key(p.get('api_key', '')) for p in CONFIG.get('providers', []) if isinstance(p, dict))
