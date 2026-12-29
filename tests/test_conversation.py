import asyncio
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import httpx
import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
import storage
from storage import ConversationStore
from voices import kana_vowel_sequence, voice_profile
from process.llm_funcs import llm_scr as llm
import web_api as api

def wav():
    out = io.BytesIO()
    sf.write(out, np.sin(np.arange(8000) * .1).astype('float32') * .1, 16000, format='WAV')
    return out.getvalue()


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = ConversationStore(Path(self.temp.name) / 'test.sqlite3')
        with patch.dict(storage.CONFIG, {'history_file': self.temp.name + '/none.json', 'memory': {'file': self.temp.name + '/none-memory.json'}}):
            self.store.initialize()

    def tearDown(self):
        self.temp.cleanup()

    def test_clear_blocks_stale_completion(self):
        _, revision = self.store.history()
        self.store.clear()
        self.assertFalse(self.store.append_turn('old', 'old answer', 'old-turn', revision))
        self.assertEqual(self.store.history()[0], [])

    def test_duplicate_completion_is_not_saved_twice(self):
        _, revision = self.store.history()
        self.assertTrue(self.store.append_turn('hello', 'answer', 'turn', revision))
        self.assertFalse(self.store.append_turn('hello', 'answer', 'turn', revision))
        self.assertEqual(len(self.store.history()[0]), 2)

    def test_clear_keeps_facts(self):
        self.store.remember(['Nama saya tester'])
        self.store.clear()
        self.assertEqual(len(self.store.facts()), 1)

    def test_newest_facts_survive_capacity(self):
        self.store.remember([f'fact {i}' for i in range(45)] + [None, {}])
        facts = self.store.facts()
        self.assertEqual(len(facts), 40)
        self.assertEqual(facts[0]['content'], 'fact 44')
        self.assertNotIn('fact 0', [r['content'] for r in facts])

    def test_prompt_rebuilds_after_new_fact(self):
        with patch.object(llm, 'STORE', self.store):
            before = llm._system_message()['content']
            self.store.remember(['User suka kopi'])
            self.assertNotIn('User suka kopi', before)
            self.assertIn('User suka kopi', llm._system_message()['content'])
            self.assertIn('Makoto', llm._system_message('makoto')['content'])

    def test_forget_fact(self):
        self.store.remember(['hello'])
        self.store.forget(self.store.facts()[0]['id'])
        self.assertEqual(self.store.facts(), [])


class VoiceTests(unittest.TestCase):
    def test_japanese_reading_handles_katakana_and_kanji(self):
        self.assertTrue(kana_vowel_sequence('コンニチハ'))
        self.assertTrue(kana_vowel_sequence('雷電将軍'))
        self.assertIn('sil', kana_vowel_sequence('こんにちは。'))

    def test_makoto_has_independent_verified_reference(self):
        shogun, makoto = voice_profile('shogun'), voice_profile('makoto')
        self.assertNotEqual(shogun['ref_audio_path'], makoto['ref_audio_path'])
        info = sf.info(storage.root_path(makoto['ref_audio_path']))
        self.assertGreaterEqual(info.duration, 3)
        self.assertLessEqual(info.duration, 10)
        self.assertIn('row=6512', makoto['source'])

    def test_ei_has_independent_verified_reference(self):
        shogun, makoto, ei = voice_profile('shogun'), voice_profile('makoto'), voice_profile('ei')
        self.assertNotEqual(ei['ref_audio_path'], shogun['ref_audio_path'])
        self.assertNotEqual(ei['ref_audio_path'], makoto['ref_audio_path'])
        info = sf.info(storage.root_path(ei['ref_audio_path']))
        self.assertGreaterEqual(info.duration, 3)
        self.assertLessEqual(info.duration, 10)
        self.assertIn('#Ei', ei['source'])
        self.assertIn('Raiden Ei', llm._system_message()['content'])
        self.assertIn('Raiden Ei', llm._system_message('ei')['content'])
        self.assertEqual(api.ChatInput(text='halo').voice, 'ei')
        self.assertEqual(api.ChatInput(text='halo').persona, 'ei')

    def test_invalid_style_has_safe_default(self):
        result = llm.parse_reply('STYLE: hacked\nJP: こんにちは。\nID: halo')
        self.assertEqual(result['style'], 'neutral')
        self.assertEqual(result['spoken_ja'], 'こんにちは。')


class APITests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = ConversationStore(Path(self.temp.name) / 'test.sqlite3')
        with patch.dict(storage.CONFIG, {'history_file': self.temp.name + '/none.json', 'memory': {'file': self.temp.name + '/none-memory.json'}}):
            self.store.initialize()
        self.patches = [patch.object(api, 'STORE', self.store), patch.object(llm, 'STORE', self.store),
                        patch.dict(os.environ, {'RAIDEN_WARM_ASR': '0', 'RAIDEN_HEALTH_MONITOR': '0', 'RAIDEN_WARM_LLM': '0'}),
                        patch.object(api, 'SPEECH_QUEUE', asyncio.Queue(maxsize=24)),
                        patch.object(api, '_asr_lock', asyncio.Lock()), patch.object(llm, '_conversation_lock', asyncio.Lock())]
        for p in self.patches: p.start()
        self.life = api.app.router.lifespan_context(api.app)
        await self.life.__aenter__()
        if api._http is not None:
            await api._http.aclose()
        async def engine(request):
            if request.method == 'GET':
                return httpx.Response(200, json={'paths': {'/tts': {}}})
            await asyncio.sleep(.03)
            return httpx.Response(200, content=wav(), headers={'content-type': 'audio/wav'})
        api._http = httpx.AsyncClient(transport=httpx.MockTransport(engine))
        api._health_cache = (0, False)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app), base_url='http://test')

    async def asyncTearDown(self):
        await self.client.aclose()
        await self.life.__aexit__(None, None, None)
        for p in reversed(self.patches): p.stop()
        self.temp.cleanup()

    @staticmethod
    async def reply(text, persona='shogun', turn_id=None):
        raw = 'STYLE: warm\nJP: お疲れ様。ゆっくり休もう。\nID: Capek ya. Istirahat dulu, yuk.'
        yield {'raw': raw[:18], 'delta': raw[:18], 'provider': 'fixture'}
        await asyncio.sleep(.03)
        yield {'raw': raw, 'delta': raw[18:], 'provider': 'fixture'}
        yield {'done': True, 'reply': llm.parse_reply(raw), 'provider': 'fixture'}

    async def test_body_types_rejected_without_provider_call(self):
        for payload in [[], {'text': {}}, {'text': ['hi']}, {'text': '  '}, {'text': 'x' * 2001}]:
            with self.subTest(payload_type=type(payload).__name__):
                response = await self.client.post('/api/chat/stream', json=payload)
                self.assertEqual(response.status_code, 422)

    async def test_invalid_audio_is_actionable_422(self):
        response = await self.client.post('/api/chat/voice', content=b'bad audio', headers={'content-type': 'audio/wav'})
        self.assertEqual(response.status_code, 422)

    async def test_silence_does_not_load_whisper(self):
        data = io.BytesIO(); sf.write(data, np.zeros(16000), 16000, format='WAV')
        with patch.object(api, 'get_whisper', side_effect=AssertionError('must not load')):
            response = await self.client.post('/api/chat/voice', content=data.getvalue())
        self.assertEqual(response.json()['user_text'], '')

    async def test_stream_sends_text_before_audio(self):
        with patch.object(llm, 'stream_response', self.reply):
            response = await self.client.post('/api/chat/stream', json={'text': 'halo'})
        self.assertEqual(response.status_code, 200)
        text = response.text
        self.assertLess(text.index('event: text'), text.index('event: speech'))
        self.assertIn('event: done', text)
        self.assertNotIn('base64', text)
        speech = [json.loads(b.split('data: ', 1)[1]) for b in text.split('\n\n') if b.startswith('event: speech')]
        for item in speech:
            self.assertIsInstance(item.get('jp_start'), int)
            self.assertIsInstance(item.get('jp_end'), int)
            self.assertGreater(item['jp_end'], item['jp_start'])
            audio = await self.client.get(item['audio_url'])
            self.assertEqual(audio.status_code, 200)
            self.assertEqual(audio.content[:4], b'RIFF')

    async def test_health_does_not_wait_for_llm(self):
        async def slow(*args):
            await asyncio.sleep(.4)
            yield {'done': True, 'reply': {'spoken_ja': 'はい。', 'subtitle_id': 'ya', 'style': 'neutral'}}
        with patch.object(llm, 'stream_response', slow):
            turn = await api.start_turn(api.ChatInput(text='hello', muted=True))
            await asyncio.sleep(.02)
            start = time.perf_counter()
            response = await self.client.get('/api/health')
            self.assertEqual(response.status_code, 200)
            self.assertLess(time.perf_counter() - start, .15)
            await api.cancel_turn(turn)

    async def test_replacement_cancels_old_turn(self):
        async def slow(*args):
            await asyncio.sleep(1)
            yield {'done': True, 'reply': {'spoken_ja': '古い。', 'style': 'neutral'}}
        with patch.object(llm, 'stream_response', slow):
            first = await api.start_turn(api.ChatInput(text='one', client_id='same', muted=True))
            await asyncio.sleep(.01)
            second = await api.start_turn(api.ChatInput(text='two', client_id='same', muted=True))
            self.assertTrue(first.cancelled)
            assert first.task is not None
            self.assertTrue(first.task.done())
            self.assertFalse(second.cancelled)
            await api.cancel_turn(second)

    async def test_cancel_discards_inflight_audio(self):
        with patch.object(llm, 'stream_response', self.reply):
            turn = await api.start_turn(api.ChatInput(text='hello'))
            await asyncio.sleep(.01)
            await api.cancel_turn(turn)
            await asyncio.sleep(.1)
        self.assertFalse(any(item['turn_id'] == turn.id for item in api.AUDIO_CACHE.values()))

    async def test_bad_engine_status_is_not_healthy(self):
        if api._http is not None:
            await api._http.aclose()
        api._http = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500)))
        await api.probe_engine()
        result = await api.health()
        self.assertFalse(result['sovits'])

    async def test_health_uses_cached_status_when_engine_is_busy(self):
        with patch.object(api, '_engine_busy', True), patch.object(api, '_health_cache', (time.monotonic(), True)):
            result = await api.health()
            self.assertEqual(result['voice'], 'busy')
            self.assertTrue(result['sovits'])

    async def test_audio_expiry_returns_410(self):
        api.AUDIO_CACHE['expired'] = {'expires': time.monotonic() - 1, 'bytes': wav(), 'turn_id': 'none'}
        response = await self.client.get('/api/audio/expired')
        self.assertEqual(response.status_code, 410)

    async def test_memory_crud(self):
        response = await self.client.post('/api/memory', json={'content': 'Tester suka teh'})
        fact = response.json()['facts'][0]
        await self.client.delete('/api/memory/' + str(fact['id']))
        self.assertEqual((await self.client.get('/api/memory')).json()['facts'], [])

    async def test_provider_failover_before_first_content(self):
        attempts = []
        async def transport(request):
            payload = json.loads(request.content)
            attempts.append(payload['model'])
            if payload['model'] == 'bad': return httpx.Response(503)
            content = 'STYLE: neutral\nJP: はい。\nID: ya'
            event = {'choices': [{'delta': {'content': content}}]}
            return httpx.Response(200, text='data: ' + json.dumps(event) + '\n\ndata: [DONE]\n\n')
        providers = [{'name': 'bad', 'model': 'bad', 'api_key': 'fake'}, {'name': 'good', 'model': 'good', 'api_key': 'fake'}]
        clients = {p['name']: httpx.AsyncClient(base_url='http://provider/', transport=httpx.MockTransport(transport)) for p in providers}
        try:
            with patch.object(llm, 'PROVIDERS', providers), patch.object(llm, '_clients', clients), patch.object(llm, '_cooldowns', {}):
                events = [item async for item in llm.stream_response('test')]
            self.assertEqual(attempts, ['bad', 'good'])
            self.assertTrue(events[-1]['done'])
            self.assertEqual(len(self.store.history()[0]), 2)
        finally:
            for client in clients.values(): await client.aclose()

    async def test_fenced_memory_json_is_accepted(self):
        client = httpx.AsyncClient(base_url='http://provider/', transport=httpx.MockTransport(lambda r: httpx.Response(200, json={'choices': [{'message': {'content': '```json\n["User suka teh"]\n```'}}]})))
        try:
            with patch.object(llm, '_clients', {'fake': client}):
                await llm._learn({'name': 'fake', 'model': 'fake', 'api_key': 'fake'}, [])
            self.assertEqual(self.store.facts()[0]['content'], 'User suka teh')
        finally:
            await client.aclose()

    async def test_silent_synthesis_is_retried_once(self):
        attempts = []
        silence = io.BytesIO()
        sf.write(silence, np.zeros(8000), 16000, format='WAV')
        async def synth(request):
            payload = json.loads(request.content)
            attempts.append(payload)
            return httpx.Response(200, content=silence.getvalue() if len(attempts) == 1 else wav())
        if api._http is not None:
            await api._http.aclose()
        api._http = httpx.AsyncClient(transport=httpx.MockTransport(synth))
        with patch.object(llm, 'stream_response', self.reply):
            response = await self.client.post('/api/chat/stream', json={'text': 'test'})
        self.assertEqual(attempts[1]['seed'], 31415)
        self.assertIn('event: speech', response.text)
        self.assertIn('event: done', response.text)
        self.assertTrue(all(len(p['text']) <= 90 for p in attempts))


if __name__ == '__main__':
    unittest.main(verbosity=2)
