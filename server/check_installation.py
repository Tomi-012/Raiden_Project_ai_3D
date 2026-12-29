import argparse
import importlib
import json
from pathlib import Path
import subprocess
import sys
from typing import Any

from config import ROOT, api_key_is_set, root_path
from voices import profiles


def check():
    checks: list[dict[str, Any]] = []
    for module in ['fastapi', 'uvicorn', 'httpx', 'numpy', 'scipy', 'soundfile', 'sounddevice', 'pykakasi', 'psutil']:
        try:
            importlib.import_module(module)
            checks.append({'check': 'import:' + module, 'ok': True})
        except Exception as exc:
            checks.append({'check': 'import:' + module, 'ok': False, 'error': type(exc).__name__})
    checks.append({'check': 'llm_configured', 'ok': api_key_is_set(), 'note': 'Keberadaan konfigurasi; bukan uji kuota/provider.'})
    import soundfile as sf
    for key, profile in profiles().items():
        try:
            info = sf.info(root_path(profile['ref_audio_path']))
            valid = 3 <= info.duration <= 10 and bool(profile.get('prompt_text'))
            checks.append({'check': 'voice:' + key, 'ok': valid, 'seconds': round(info.duration, 3)})
        except Exception as exc:
            checks.append({'check': 'voice:' + key, 'ok': False, 'error': type(exc).__name__})
    for file in ['client/vendor/three/build/three.module.js', 'client/vendor/three-vrm/three-vrm.module.min.js',
                 'GPT-SoVITS/api_v2.py', 'GPT-SoVITS/venv/Scripts/python.exe',
                 'GPT-SoVITS/GPT_SoVITS/pretrained_models/gsv-v2final-pretrained/s2G2333k.pth']:
        checks.append({'check': 'file:' + file, 'ok': (ROOT / file).is_file()})
    engine = ROOT / 'GPT-SoVITS/venv/Scripts/python.exe'
    if engine.is_file():
        command = 'import torch, torchaudio; print(torch.__version__); print("cuda_available="+str(torch.cuda.is_available()))'
        try:
            result = subprocess.run([str(engine), '-B', '-c', command], cwd=ROOT / 'GPT-SoVITS',
                                    capture_output=True, text=True, timeout=25)
            checks.append({'check': 'engine_imports', 'ok': result.returncode == 0, 'details': result.stdout.strip(),
                           'note': 'CPU didukung; GPU memerlukan lingkungan CUDA terpisah yang diuji.'})
        except Exception as exc:
            checks.append({'check': 'engine_imports', 'ok': False, 'error': type(exc).__name__})
    return {'ok': all(c['ok'] for c in checks), 'checks': checks}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    result = check()
    if args.json:
        print(json.dumps(result, ensure_ascii=True, indent=2))
    else:
        for item in result['checks']:
            print(('OK   ' if item['ok'] else 'FAIL ') + str(item['check']))
        print('Pemeriksaan instalasi lulus.' if result['ok'] else 'Ada komponen yang perlu diperbaiki.')
    sys.exit(0 if result['ok'] else 1)
