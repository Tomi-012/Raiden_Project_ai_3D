import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
import config as cfg_mod
import launcher
from process.llm_funcs import llm_scr as llm
from process.tts_func import sovits_ping
from storage import ConversationStore


class ConfigAndParsingTests(unittest.TestCase):
    def test_env_expansion_supports_fallback_vars(self):
        with patch.dict(os.environ, {'SECOND_KEY': 'secret-123'}, clear=False):
            os.environ.pop('FIRST_MISSING_KEY', None)
            expanded = cfg_mod._expand_env({'api_key': '${FIRST_MISSING_KEY|SECOND_KEY}'})
            self.assertEqual(expanded['api_key'], 'secret-123')

    def test_provider_keys_override_by_group_and_name(self):
        data = {
            'providers': [
                {'name': '9router-gpt6-luna', 'group': '9router', 'api_key': ''},
                {'name': 'glm-fast', 'group': 'glm', 'api_key': ''},
            ]
        }
        cfg_mod._apply_provider_keys(data, {'9router': 'nr-key', 'glm-fast': 'glm-key'})
        self.assertEqual(data['providers'][0]['api_key'], 'nr-key')
        self.assertEqual(data['providers'][1]['api_key'], 'glm-key')

    def test_extra_payload_disables_thinking_per_family(self):
        self.assertEqual(
            llm._extra_payload({'model': 'glm-4.5-air'}),
            {'thinking': {'type': 'disabled'}},
        )
        self.assertEqual(
            llm._extra_payload({'model': 'gemini/gemini-3-flash-preview'}),
            {'reasoning_effort': 'none'},
        )
        self.assertEqual(
            llm._extra_payload({'model': 'Codex', 'extra_params': {'reasoning_effort': 'low'}}),
            {'reasoning_effort': 'low'},
        )
        self.assertEqual(
            llm._extra_payload({'model': 'oc/deepseek-v4.1-flash-free'}),
            {'enable_thinking': False, 'chat_template_kwargs': {'enable_thinking': False}},
        )

    def test_parse_reply_strips_think_block_and_markdown_labels(self):
        raw = '<think>internal reasoning</think>\n**STYLE:** warm\n**JP:** お疲れ様。\n**ID:** Kamu sudah bekerja keras.'
        parsed = llm.parse_reply(raw)
        self.assertEqual(parsed['style'], 'warm')
        self.assertEqual(parsed['spoken_ja'], 'お疲れ様。')
        self.assertEqual(parsed['subtitle_id'], 'Kamu sudah bekerja keras.')

    def test_rejects_long_romaji_only_japanese_line(self):
        self.assertFalse(llm._is_valid_spoken_ja('RAM itu ruang kerja sementara buat data yang lagi dipakai.'))
        self.assertTrue(llm._is_valid_spoken_ja('RAMは作業机で、SSDは引き出しだよ。'))

    def test_tts_payload_avoids_double_splitting_and_vram_guard(self):
        payload = sovits_ping._payload('ありがとう、またね。', voice_id='shogun')
        self.assertEqual(payload['text_split_method'], 'cut0')
        self.assertFalse(payload['parallel_infer'])
        with patch.dict(os.environ, {'RAIDEN_TTS_DEVICE': 'auto'}), \
             patch.object(launcher, '_free_gpu_vram_mb', return_value=1400):
            self.assertFalse(launcher._should_use_gpu())
        with patch.dict(os.environ, {'RAIDEN_TTS_DEVICE': 'cpu'}):
            self.assertFalse(launcher._should_use_gpu())


class FastFailoverTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = ConversationStore(Path(self.temp.name) / 'routing.sqlite3', import_legacy=False)
        self.store.initialize()

    async def asyncTearDown(self):
        self.temp.cleanup()

    async def test_slow_reasoning_only_model_triggers_ttft_failover(self):
        attempts = []

        class SlowReasoningStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                for _ in range(8):
                    chunk = {'choices': [{'delta': {'reasoning_content': 'thinking...'}}]}
                    yield ('data: ' + json.dumps(chunk) + '\n\n').encode('utf-8')
                    await asyncio.sleep(0.08)

        async def transport(request):
            payload = json.loads(request.content)
            attempts.append((payload['model'], payload.get('reasoning_effort')))
            if payload['model'] == 'slow-thinker':
                return httpx.Response(200, stream=SlowReasoningStream())
            content = 'STYLE: warm\nJP: すぐに応答するよ。\nID: Aku langsung menjawabmu.'
            event = {'choices': [{'delta': {'content': content}}]}
            return httpx.Response(200, text='data: ' + json.dumps(event) + '\n\ndata: [DONE]\n\n')

        providers = [
            {'name': 'p1', 'model': 'slow-thinker', 'api_key': 'fake', 'extra_params': {'reasoning_effort': 'none'}},
            {'name': 'p2', 'model': 'fast-backup', 'api_key': 'fake', 'extra_params': {'reasoning_effort': 'none'}},
        ]
        clients = {
            p['name']: httpx.AsyncClient(base_url='http://provider/', transport=httpx.MockTransport(transport))
            for p in providers
        }
        try:
            conv_cfg = {'deadline_seconds': 5, 'first_token_timeout_seconds': 0.15, 'attempt_timeout_seconds': 2.0}
            with patch.object(llm, 'STORE', self.store), \
                 patch.object(llm, 'PROVIDERS', providers), \
                 patch.object(llm, '_clients', clients), \
                 patch.object(llm, '_cooldowns', {}), \
                 patch.object(llm, '_conversation_lock', asyncio.Lock()), \
                 patch.dict(llm.CONFIG, {'conversation': conv_cfg}):
                events = [ev async for ev in llm.stream_response('halo')]
            self.assertEqual([m for m, _ in attempts], ['slow-thinker', 'fast-backup'])
            self.assertEqual(events[-1]['provider'], 'p2')
            self.assertEqual(events[-1]['reply']['spoken_ja'], 'すぐに応答するよ。')
        finally:
            for c in clients.values():
                await c.aclose()

    async def test_auth_error_gets_long_cooldown_and_fails_over(self):
        attempts = []

        async def transport(request):
            payload = json.loads(request.content)
            attempts.append(payload['model'])
            if payload['model'] == 'expired-key-model':
                return httpx.Response(401, json={'error': {'code': '1000', 'message': 'auth failed'}})
            content = 'STYLE: neutral\nJP: 大丈夫だよ。\nID: Tidak apa-apa.'
            event = {'choices': [{'delta': {'content': content}}]}
            return httpx.Response(200, text='data: ' + json.dumps(event) + '\n\ndata: [DONE]\n\n')

        providers = [
            {'name': 'expired', 'model': 'expired-key-model', 'api_key': 'fake'},
            {'name': 'healthy', 'model': 'healthy-model', 'api_key': 'fake'},
        ]
        clients = {
            p['name']: httpx.AsyncClient(base_url='http://provider/', transport=httpx.MockTransport(transport))
            for p in providers
        }
        cooldowns = {}
        try:
            with patch.object(llm, 'STORE', self.store), \
                 patch.object(llm, 'PROVIDERS', providers), \
                 patch.object(llm, '_clients', clients), \
                 patch.object(llm, '_cooldowns', cooldowns), \
                 patch.object(llm, '_conversation_lock', asyncio.Lock()):
                events = [ev async for ev in llm.stream_response('cek')]
            self.assertEqual(attempts, ['expired-key-model', 'healthy-model'])
            self.assertTrue(events[-1]['done'])
            self.assertGreater(cooldowns['expired'] - time.monotonic(), 500)
        finally:
            for c in clients.values():
                await c.aclose()


if __name__ == '__main__':
    unittest.main(verbosity=2)
