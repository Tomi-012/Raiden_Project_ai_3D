import asyncio
import io
import json
import logging
import os
import re
import time
import uuid
from collections import OrderedDict
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any, Literal

import httpx
import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StrictStr, field_validator

from config import CONFIG, ROOT, api_key_is_set
from storage import STORE
from voices import STYLES, kana_vowel_sequence, public_profiles, voice_profile
from process.llm_funcs import llm_scr
from process.tts_func.sovits_ping import _payload, _tts_url

log = logging.getLogger('raiden.api')
MAX_AUDIO_BYTES = 4 * 1024 * 1024
AUDIO_TTL = 180
AUDIO_CACHE = OrderedDict()
TURNS = {}
SPEECH_QUEUE = asyncio.Queue(maxsize=24)
_whisper: Any = None
_asr_lock = asyncio.Lock()
_http: httpx.AsyncClient | None = None
_health_cache = (0.0, False)
_engine_busy = False


@dataclass
class Turn:
    id: str
    client: str
    events: asyncio.Queue = field(default_factory=asyncio.Queue)
    cancelled: bool = False
    task: asyncio.Task | None = None
    created: float = field(default_factory=time.monotonic)
    timing: dict = field(default_factory=dict)
    result: dict = field(default_factory=dict)
    sequence: int = 0

    def emit(self, event, data):
        if not self.cancelled:
            self.events.put_nowait({'event': event, 'data': {'turn_id': self.id, **data}})


def prune_audio():
    now = time.monotonic()
    for key in list(AUDIO_CACHE):
        if AUDIO_CACHE[key]['expires'] < now:
            AUDIO_CACHE.pop(key, None)
    while len(AUDIO_CACHE) > 32 or sum(len(x['bytes']) for x in AUDIO_CACHE.values()) > 24 * 1024 * 1024:
        AUDIO_CACHE.popitem(last=False)


async def probe_engine():
    global _health_cache
    ready = False
    if _http is not None:
        try:
            response = await _http.get(CONFIG.get('sovits', {}).get('url', 'http://127.0.0.1:9880').rstrip('/') + '/openapi.json', timeout=1)
            ready = response.status_code == 200 and '/tts' in response.json().get('paths', {})
        except Exception:
            pass
    _health_cache = (time.monotonic(), ready)


async def housekeeping():
    while True:
        prune_audio()
        if not _engine_busy:
            await probe_engine()
        now = time.monotonic()
        for key, turn in list(TURNS.items()):
            if now - turn.created > AUDIO_TTL and (turn.cancelled or turn.task.done()):
                TURNS.pop(key, None)
        await asyncio.sleep(8 if _health_cache[1] else 2.5)


async def speech_worker():
    global _engine_busy
    while True:
        job = await SPEECH_QUEUE.get()
        turn, text, voice, style, speed, future, jp_start, jp_end = job
        try:
            if turn.cancelled:
                continue
            started = time.monotonic()
            payload = _payload(text, voice_id=voice, style=style, speed=speed)
            _engine_busy = True
            if _http is None:
                raise RuntimeError('HTTP client suara belum siap.')
            for attempt in range(3):
                response = await _http.post(_tts_url(), json=payload, timeout=httpx.Timeout(60, connect=3))
                response.raise_for_status()
                data = response.content
                if len(data) > MAX_AUDIO_BYTES:
                    raise ValueError('Audio hasil terlalu panjang.')
                samples, sample_rate = sf.read(io.BytesIO(data), dtype='float32')
                info = sf.info(io.BytesIO(data))
                valid = samples.size and np.isfinite(samples).all() and float(np.sqrt(np.mean(samples * samples))) >= 0.012
                if valid and info.duration >= 0.2:
                    break
                if attempt == 2:
                    raise ValueError('Engine menghasilkan audio kosong atau terlalu pelan.')
                if attempt == 0:
                    payload['seed'] = 31415
                    payload['temperature'] = 0.85
                    payload['top_k'] = 20
                    cleaned = re.sub(r'^(?:うん|ええ|ああ|うーん|えー+|んー?)[、，\s]+', '', payload['text'])
                    if cleaned and cleaned != payload['text']:
                        payload['text'] = cleaned
                else:
                    payload['seed'] = 98765
                    payload['temperature'] = 0.95
                    payload['top_k'] = 25
                    stripped = re.sub(r'^[^、。！？!?]{1,5}[、，\s]+', '', payload['text'])
                    payload['text'] = stripped if len(stripped) >= 3 else ('はい、' + payload['text'].lstrip('、。 '))
                log.info('tts_retry_silent turn=%s attempt=%d', turn.id, attempt + 1)
            if turn.cancelled:
                continue
            audio_id = uuid.uuid4().hex
            AUDIO_CACHE[audio_id] = {'bytes': data, 'expires': time.monotonic() + AUDIO_TTL, 'turn_id': turn.id}
            prune_audio()
            turn.sequence += 1
            if 'audio_ready_ms' not in turn.timing:
                turn.timing['audio_ready_ms'] = round((time.monotonic() - turn.created) * 1000)
            turn.emit('speech', {'audio_url': '/api/audio/' + audio_id, 'spoken_ja': text,
                                'jp_start': jp_start, 'jp_end': jp_end,
                                'visemes': kana_vowel_sequence(text), 'style': style,
                                'gesture': STYLES[style]['gesture'], 'sequence': turn.sequence,
                                'duration': info.duration, 'tts_ms': round((time.monotonic() - started) * 1000)})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.warning('tts_failed turn=%s error=%s', turn.id, type(exc).__name__)
            turn.emit('warning', {'message': 'Suara belum berhasil dibuat. Balasan teks tetap tersedia.'})
        finally:
            _engine_busy = False
            if not future.done():
                future.set_result(None)
            SPEECH_QUEUE.task_done()


async def cancel_turn(turn):
    turn.cancelled = True
    if turn.task and not turn.task.done():
        turn.task.cancel()
        await asyncio.gather(turn.task, return_exceptions=True)
    for key in list(AUDIO_CACHE):
        if AUDIO_CACHE[key]['turn_id'] == turn.id:
            AUDIO_CACHE.pop(key, None)
    turn.events.put_nowait(None)


@asynccontextmanager
async def lifespan(app):
    global _http
    logger = logging.getLogger('raiden')
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(name)s %(message)s'))
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
    _http = httpx.AsyncClient(limits=httpx.Limits(max_connections=8, max_keepalive_connections=4), trust_env=False)
    await asyncio.to_thread(STORE.initialize)
    await asyncio.to_thread(kana_vowel_sequence, '準備')
    worker = asyncio.create_task(speech_worker())
    monitor = asyncio.create_task(housekeeping()) if os.environ.get('RAIDEN_HEALTH_MONITOR', '1') == '1' else None
    warmup = asyncio.create_task(warm_asr()) if os.environ.get('RAIDEN_WARM_ASR', '1') == '1' else None
    llm_warmup = asyncio.create_task(llm_scr.warmup_providers()) if os.environ.get('RAIDEN_WARM_LLM', '1') == '1' else None
    try:
        yield
    finally:
        for turn in list(TURNS.values()):
            await cancel_turn(turn)
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)
        if monitor:
            monitor.cancel()
            await asyncio.gather(monitor, return_exceptions=True)
        if warmup:
            await asyncio.gather(warmup, return_exceptions=True)
        if llm_warmup:
            llm_warmup.cancel()
            await asyncio.gather(llm_warmup, return_exceptions=True)
        await llm_scr.close_clients()
        await _http.aclose()
        AUDIO_CACHE.clear()
        TURNS.clear()


app = FastAPI(title='Project Raiden', lifespan=lifespan)


@app.middleware('http')
async def body_limit(request, call_next):
    try:
        size = int(request.headers.get('content-length', '0'))
    except ValueError:
        return Response('Invalid Content-Length', status_code=400)
    if size > MAX_AUDIO_BYTES:
        return Response('Ukuran permintaan melebihi batas 4 MB.', status_code=413)
    response = await call_next(request)
    if not request.url.path.startswith('/vendor/') and request.url.path != '/api/audio/':
        response.headers['Cache-Control'] = 'no-cache'
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


class ChatInput(BaseModel):
    text: StrictStr = Field(min_length=1, max_length=2000)
    client_id: StrictStr = Field(default='local', pattern=r'^[a-zA-Z0-9_-]{1,64}$')
    voice: StrictStr = Field(default='ei', max_length=32)
    persona: Literal['shogun', 'ei', 'makoto'] = 'ei'
    speed: float = Field(default=1.0, ge=0.85, le=1.2)
    muted: bool = False

    @field_validator('text')
    @classmethod
    def nonempty(cls, value):
        if not value.strip():
            raise ValueError('Pesan tidak boleh kosong.')
        return value.strip()


def check_voice(voice):
    try:
        voice_profile(voice)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


async def produce_turn(turn, body):
    futures = []
    spoken_count = 0
    final: dict[str, Any] | None = None

    async def queue_speech(text, style, base_offset=0):
        if body.muted or not text.strip():
            return
        cursor = 0
        for match in re.finditer(r'[^。！？!?]+[。！？!?]?[」』]?', text):
            raw_phrase = match.group(0)
            lead = len(raw_phrase) - len(raw_phrase.lstrip())
            phrase_start = base_offset + match.start() + lead
            phrase = raw_phrase.strip()
            offset_in_phrase = 0
            while phrase:
                cut = len(phrase)
                if cut > 90:
                    comma = phrase.rfind('、', 15, 90)
                    cut = comma + 1 if comma >= 15 else 90
                part, phrase = phrase[:cut], phrase[cut:]
                part_start = phrase_start + offset_in_phrase
                offset_in_phrase += cut
                part_end = phrase_start + offset_in_phrase
                if not part.strip('「」『』 '):
                    continue
                future = asyncio.get_running_loop().create_future()
                await SPEECH_QUEUE.put((turn, part.strip(), body.voice, style, body.speed, future, part_start, part_end))
                futures.append(future)
            cursor = match.end()
        _ = cursor

    try:
        turn.emit('start', {'state': 'thinking'})
        async for event in llm_scr.stream_response(body.text, body.persona, turn.id):
            if turn.cancelled:
                return
            if event.get('done'):
                reply = event.get('reply')
                if isinstance(reply, dict):
                    final = reply
                    turn.result = {**final, 'provider': event.get('provider')}
                    turn.emit('reply', turn.result)
                continue
            parsed = llm_scr.parse_reply(event['raw'])
            jp = parsed['spoken_ja']
            if jp and 'first_text_ms' not in turn.timing:
                turn.timing['first_text_ms'] = round((time.monotonic() - turn.created) * 1000)
            turn.emit('text', parsed)
            remainder = jp[spoken_count:]
            while True:
                match = re.search(r'[。！？!?](?:[」』])?', remainder)
                if match and match.end() >= 4:
                    phrase = remainder[:match.end()]
                    await queue_speech(phrase, parsed['style'], spoken_count)
                    spoken_count += match.end()
                    remainder = jp[spoken_count:]
                    continue
                if spoken_count == 0 and len(remainder) >= 16:
                    comma = remainder.find('、', 10, 36)
                    if comma != -1:
                        phrase = remainder[:comma + 1]
                        await queue_speech(phrase, parsed['style'], spoken_count)
                        spoken_count += comma + 1
                        remainder = jp[spoken_count:]
                        continue
                break
        if final:
            await queue_speech(final['spoken_ja'][spoken_count:], final['style'], spoken_count)
        if futures:
            turn.emit('state', {'state': 'synthesizing'})
            await asyncio.gather(*futures)
        turn.timing['total_ms'] = round((time.monotonic() - turn.created) * 1000)
        turn.emit('done', {'timing': turn.timing})
        log.info('turn_finished id=%s provider=%s timing=%s', turn.id, turn.result.get('provider'), json.dumps(turn.timing))
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        log.warning('turn_failed id=%s error=%s', turn.id, type(exc).__name__)
        turn.emit('error', {'message': str(exc) if isinstance(exc, RuntimeError) else 'Balasan belum berhasil. Coba kirim ulang.'})
        turn.cancelled = True
    finally:
        turn.events.put_nowait(None)


async def start_turn(body):
    if not body.muted:
        check_voice(body.voice)
    for key, turn in list(TURNS.items()):
        if turn.client == body.client_id and not turn.cancelled:
            await cancel_turn(turn)
        if turn.cancelled or (turn.task and turn.task.done()):
            TURNS.pop(key, None)
    if len(TURNS) >= 8:
        raise HTTPException(429, 'Percakapan sedang sibuk. Coba sebentar lagi.')
    turn = Turn(uuid.uuid4().hex, body.client_id)
    TURNS[turn.id] = turn
    turn.task = asyncio.create_task(produce_turn(turn, body))
    return turn


@app.post('/api/chat/stream')
async def chat_stream(body: ChatInput, request: Request):
    turn = await start_turn(body)

    async def events():
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(turn.events.get(), timeout=1)
                except TimeoutError:
                    yield ': keepalive\n\n'
                    continue
                if event is None:
                    return
                yield 'event: ' + event['event'] + '\ndata: ' + json.dumps(event['data'], ensure_ascii=False) + '\n\n'
        finally:
            if turn.task and not turn.task.done():
                await cancel_turn(turn)
    return StreamingResponse(events(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})


@app.post('/api/chat/text')
async def chat_text(body: ChatInput):
    turn = await start_turn(body)
    async for event in _turn_events(turn):
        if event['event'] == 'error':
            raise HTTPException(502, event['data']['message'])
    return {'turn_id': turn.id, **turn.result, 'reply': '\n'.join(filter(None, [turn.result.get('spoken_ja'), turn.result.get('subtitle_id')])),
            'timing': turn.timing}


async def _turn_events(turn):
    while True:
        event = await turn.events.get()
        if event is None:
            break
        yield event


@app.post('/api/turns/{turn_id}/cancel')
async def cancel(turn_id: str):
    turn = TURNS.get(turn_id)
    if turn:
        await cancel_turn(turn)
    return {'ok': True}


@app.get('/api/audio/{audio_id}')
async def audio_result(audio_id: str):
    prune_audio()
    result = AUDIO_CACHE.get(audio_id)
    if not result:
        raise HTTPException(410, 'Audio sudah kedaluwarsa atau dihentikan.')
    return Response(result['bytes'], media_type='audio/wav')


def get_whisper():
    global _whisper
    if _whisper is None:
        from process.asr_func.asr_push_to_talk import load_whisper
        _whisper = load_whisper()
    return _whisper


async def warm_asr():
    global _whisper
    try:
        async with _asr_lock:
            if _whisper is None:
                from process.asr_func.asr_push_to_talk import load_whisper
                _whisper = await asyncio.to_thread(load_whisper, local_files_only=True)
    except Exception as exc:
        log.info('asr_warmup_skipped error=%s', type(exc).__name__)


def transcribe_bytes(audio):
    import numpy as np
    from process.asr_func.asr_push_to_talk import transcribe_array
    try:
        info = sf.info(io.BytesIO(audio))
        if info.format != 'WAV' or info.duration > 60 or info.duration < 0.15 or info.channels > 2:
            raise ValueError('Gunakan WAV sepanjang 0,15 sampai 60 detik, mono atau stereo.')
        data, sr = sf.read(io.BytesIO(audio), dtype='float32', always_2d=True)
        data = data.mean(axis=1)
        if not np.isfinite(data).all():
            raise ValueError('Audio tidak valid.')
        if float(np.sqrt(np.mean(data * data))) < 0.002:
            return ''
        if sr != 16000:
            from scipy.signal import resample_poly
            from math import gcd
            divisor = gcd(sr, 16000)
            data = resample_poly(data, 16000 // divisor, sr // divisor).astype('float32')
    except (ValueError, RuntimeError) as exc:
        raise ValueError('Audio tidak dapat dibaca. Rekam ulang dalam format WAV.') from exc
    return transcribe_array(get_whisper(), data)


@app.post('/api/chat/voice')
async def chat_voice(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_AUDIO_BYTES:
            raise HTTPException(413, 'Rekaman terlalu besar. Batasi hingga 60 detik.')
    if not data:
        raise HTTPException(422, 'Rekaman kosong.')
    started = time.monotonic()
    try:
        async with _asr_lock:
            text = await asyncio.to_thread(transcribe_bytes, bytes(data))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        log.warning('asr_failed error=%s', type(exc).__name__)
        raise HTTPException(503, 'Pengenal suara belum siap. Gunakan pesan teks atau coba lagi.') from exc
    return {'user_text': text, 'asr_ms': round((time.monotonic() - started) * 1000)}


@app.get('/api/health')
async def health():
    stamp, ready = _health_cache
    if not ready and not _engine_busy and (time.monotonic() - stamp) > 0.25 and _http is not None:
        await probe_engine()
        stamp, ready = _health_cache
    status = llm_scr.provider_status()
    return {'openai': api_key_is_set(), 'sovits': ready, 'llm': 'configured' if api_key_is_set() else 'offline',
            'voice': 'busy' if _engine_busy else 'ready' if ready else 'starting' if not stamp else 'offline', 'asr': 'ready' if _whisper is not None else 'on-demand',
            'queued_speech': SPEECH_QUEUE.qsize(),
            'primary_provider': status['primary'], 'providers_total': status['total'], 'providers_ready': status['ready']}


@app.get('/api/voices')
async def voices():
    return {'voices': public_profiles(), 'default': 'ei'}


@app.get('/api/history')
async def history():
    messages, _ = STORE.history(100)
    return {'messages': [{**m, **(llm_scr.parse_reply(m['content']) if m['role'] == 'assistant' else {})} for m in messages]}


@app.post('/api/history/clear')
async def clear():
    for turn in list(TURNS.values()):
        await cancel_turn(turn)
    STORE.clear()
    return {'ok': True}


@app.get('/api/memory')
async def memory():
    return {'facts': STORE.facts()}


class FactInput(BaseModel):
    content: StrictStr = Field(min_length=1, max_length=400)


@app.post('/api/memory')
async def remember(body: FactInput):
    STORE.remember([body.content])
    return {'facts': STORE.facts()}


@app.delete('/api/memory/{fact_id}')
async def forget(fact_id: int):
    STORE.forget(fact_id)
    return {'ok': True}


@app.get('/api/models')
async def list_models():
    models = sorted(p.name for p in (ROOT / 'client' / 'models').glob('*.vrm'))
    animations = sorted(p.name for p in (ROOT / 'client' / 'animations').iterdir() if p.suffix.lower() in ('.vrma', '.fbx'))
    preferred = next((f for f in ('7676592839582261599.vrm', 'raiden-ei.vrm', 'raiden-test.vrm', 'riko.vrm') if f in models), models[0] if models else '')
    return {'models': models, 'preferred': preferred, 'animations': animations}


app.mount('/', StaticFiles(directory=str(ROOT / 'client'), html=True), name='client')

if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=8000)
