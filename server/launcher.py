import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request
import webbrowser

import psutil

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / '.runtime'
REGISTRY = RUNTIME / 'processes.json'


def ready(url, kind):
    try:
        with urllib.request.urlopen(url, timeout=1) as response:
            data = json.load(response)
        return ('/tts' in data.get('paths', {})) if kind == 'voice' else 'queued_speech' in data
    except Exception:
        return False


def read_registry():
    try:
        return json.loads(REGISTRY.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def owned_process(record):
    try:
        process = psutil.Process(record['pid'])
        if abs(process.create_time() - record['created']) > 1:
            return None
        command = ' '.join(process.cmdline())
        if record['script'] not in command or str(ROOT).casefold() not in command.casefold():
            return None
        return process
    except (psutil.Error, KeyError):
        return None


def _free_gpu_vram_mb():
    try:
        result = subprocess.run(
            ['nvidia-smi', '--query-gpu=memory.free', '--format=csv,noheader,nounits'],
            capture_output=True, text=True, timeout=3,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
        )
        if result.returncode == 0 and result.stdout.strip():
            return int(result.stdout.strip().splitlines()[0].strip())
    except Exception:
        pass
    return None


def _should_use_gpu():
    mode = os.environ.get('RAIDEN_TTS_DEVICE', 'auto').strip().lower()
    if mode == 'cpu':
        return False
    gpu_ready = (RUNTIME / 'gpu-ready.json').is_file() and (RUNTIME / 'gpu-python' / 'torch').is_dir()
    if not gpu_ready:
        return False
    if mode == 'cuda':
        return True
    # FP32 GPT-SoVITS needs ~2.4 GB VRAM; falling back to CPU when free VRAM is tight avoids 25-45s PCIe thrashing.
    free_mb = _free_gpu_vram_mb()
    if free_mb is not None and free_mb < 2600:
        print(f'VRAM bebas {free_mb} MiB (< 2600 MiB); memakai profil suara CPU agar stabil dan cepat.', flush=True)
        return False
    return True


def spawn(name, command, cwd, records, gpu=False):
    environment = os.environ.copy()
    environment['PYTHONUTF8'] = '1'
    threads = str(min(8, max(4, (os.cpu_count() or 6) // 2 + 2)))
    environment.setdefault('OMP_NUM_THREADS', threads)
    environment.setdefault('MKL_NUM_THREADS', threads)
    environment['PATH'] = str(ROOT / 'GPT-SoVITS' / 'venv' / 'Scripts') + os.pathsep + environment.get('PATH', '')
    if gpu:
        environment['PYTHONPATH'] = str(RUNTIME / 'gpu-python') + os.pathsep + environment.get('PYTHONPATH', '')
    with open(RUNTIME / (name + '.log'), 'ab') as log:
        process = subprocess.Popen(command, cwd=cwd, env=environment, stdout=log, stderr=log,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    records[name] = {'pid': process.pid, 'created': psutil.Process(process.pid).create_time(), 'script': str(command[3])}
    if name == 'voice':
        records[name]['device'] = 'cuda' if gpu else 'cpu'
    temporary = REGISTRY.with_suffix('.tmp')
    temporary.write_text(json.dumps(records, indent=2), encoding='utf-8')
    temporary.replace(REGISTRY)
    return process


def start(open_browser=True, wait=120):
    RUNTIME.mkdir(parents=True, exist_ok=True)
    lock = RUNTIME / 'launcher.lock'
    try:
        handle = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        try:
            pid = int(lock.read_text())
            if psutil.pid_exists(pid):
                print('Launcher masih menyiapkan aplikasi.'); return 0
        except (ValueError, OSError):
            pass
        lock.unlink(missing_ok=True)
        handle = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    os.write(handle, str(os.getpid()).encode()); os.close(handle)
    try:
        records = read_registry()
        web_ready = ready('http://127.0.0.1:8000/api/health', 'web')
        if not web_ready and not (records.get('web') and owned_process(records['web'])):
            print('Menjalankan server percakapan…', flush=True)
            web = spawn('web', [sys.executable, '-B', '-u', str(ROOT / 'server' / 'web_api.py')], ROOT, records)
        else:
            web = None
        engine_python = Path(os.environ.get('RAIDEN_ENGINE_PYTHON', ROOT / 'GPT-SoVITS' / 'venv' / 'Scripts' / 'python.exe'))
        use_gpu = _should_use_gpu()
        engine_process = None
        if not engine_python.is_file():
            print('Python engine suara tidak ditemukan. Chat teks tetap tersedia. Lihat README untuk pemasangan.', flush=True)
        elif not ready('http://127.0.0.1:9880/openapi.json', 'voice') and not (records.get('voice') and owned_process(records['voice'])):
            print('Memuat model suara; progres ada di .runtime/voice.log…', flush=True)
            command = [str(engine_python), '-B', '-u', str(ROOT / 'GPT-SoVITS' / 'api_v2.py'), '-a', '127.0.0.1', '-p', '9880']
            if use_gpu:
                command += ['-c', str(RUNTIME / 'tts-infer-gpu.yaml')]
                print('Profil suara: GPU CUDA, presisi penuh.', flush=True)
            engine_process = spawn('voice', command, ROOT / 'GPT-SoVITS', records, gpu=use_gpu)
        deadline = time.monotonic() + wait
        opened = False
        while time.monotonic() < deadline:
            web_ready = ready('http://127.0.0.1:8000/api/health', 'web')
            voice_ready = ready('http://127.0.0.1:9880/openapi.json', 'voice')
            if web_ready and not opened:
                if open_browser: webbrowser.open('http://127.0.0.1:8000')
                opened = True
            if web_ready and voice_ready:
                if use_gpu and engine_process:
                    try:
                        from process.tts_func.sovits_ping import _payload
                        payload = json.dumps(_payload('こんにちは。')).encode('utf-8')
                        request = urllib.request.Request('http://127.0.0.1:9880/tts', data=payload, headers={'Content-Type': 'application/json'})
                        with urllib.request.urlopen(request, timeout=45) as response:
                            response.read()
                    except Exception:
                        print('Pemanasan suara belum selesai; aplikasi akan mencoba lagi saat digunakan.', flush=True)
                ready('http://127.0.0.1:8000/api/health', 'web')
                print('Raiden siap: http://127.0.0.1:8000', flush=True); return 0
            if engine_process and engine_process.poll() is not None and use_gpu:
                print('Profil GPU belum siap; kembali ke engine CPU.', flush=True)
                use_gpu = False
                engine_process = spawn('voice', [str(engine_python), '-B', '-u', str(ROOT / 'GPT-SoVITS' / 'api_v2.py'), '-a', '127.0.0.1', '-p', '9880'], ROOT / 'GPT-SoVITS', records)
            if web and web.poll() is not None:
                print('Server gagal dimulai. Periksa .runtime/web.log.', flush=True); return 1
            if not engine_python.is_file() and web_ready:
                return 0
            time.sleep(0.7)
        print('Waktu persiapan habis. Periksa .runtime/web.log dan voice.log. Chat teks dapat digunakan jika server sudah siap.', flush=True)
        return 1
    finally:
        lock.unlink(missing_ok=True)


def stop(component=None):
    records = read_registry()
    for name, record in records.items():
        if component and name != component:
            continue
        process = owned_process(record)
        if not process:
            continue
        children = process.children(recursive=True)
        for child in children: child.terminate()
        process.terminate()
        _, alive = psutil.wait_procs([process] + children, timeout=5)
        for child in alive: child.kill()
        print('Dihentikan:', name)
    if component:
        records.pop(component, None)
        REGISTRY.write_text(json.dumps(records, indent=2), encoding='utf-8')
    else:
        REGISTRY.unlink(missing_ok=True)
    print('Proses aplikasi yang tercatat sudah dihentikan.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['start', 'stop', 'status', 'restart-web'])
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--wait', type=int, default=120)
    args = parser.parse_args()
    if args.action == 'start': sys.exit(start(not args.no_browser, args.wait))
    elif args.action == 'restart-web':
        stop('web')
        sys.exit(start(not args.no_browser, args.wait))
    elif args.action == 'stop': stop()
    else:
        print(json.dumps({'web': ready('http://127.0.0.1:8000/api/health', 'web'),
                          'voice': ready('http://127.0.0.1:9880/openapi.json', 'voice')}, indent=2))
