import asyncio
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from conversation_policy import reply_plan, select_history
from process.llm_funcs import llm_scr as llm
from storage import ConversationStore


class ContextSelectionTests(unittest.TestCase):
    def test_context_budget_retains_complete_recent_exchanges(self):
        history = [{'role': role, 'content': f'{turn}' * 40}
                   for turn in range(5) for role in ['user', 'assistant']]
        selected = select_history(history, 80, 250)
        self.assertEqual(selected, history[-4:])
        self.assertLessEqual(sum(len(m['content']) + 16 for m in selected), 250)
        self.assertEqual(history[0]['content'], '0' * 40)

    def test_message_cut_does_not_keep_an_orphaned_answer(self):
        history = [{'role': role, 'content': str(turn)}
                   for turn in range(3) for role in ['user', 'assistant']]
        selected = select_history(history, 5, 1000)
        self.assertEqual(selected, history[-4:])
        self.assertEqual(selected[0]['role'], 'user')

    def test_large_old_turn_cannot_crowd_out_recent_context(self):
        history = [{'role': 'user', 'content': 'old'}, {'role': 'assistant', 'content': 'x' * 5000},
                   {'role': 'user', 'content': 'new'}, {'role': 'assistant', 'content': 'recent answer'}]
        self.assertEqual(select_history(history, 80, 500), history[-2:])

    def test_explicit_brevity_overrides_request_for_explanation(self):
        self.assertLess(reply_plan('Jelaskan singkat beda RAM dan SSD.').max_tokens,
                        reply_plan('Jelaskan perbedaan RAM dan SSD dengan contoh.').max_tokens)

    def test_continuation_keeps_room_for_an_earlier_detailed_question(self):
        history = [{'role': 'user', 'content': 'Jelaskan langkah kerja database.'},
                   {'role': 'assistant', 'content': 'Penjelasan awal.'}]
        self.assertEqual(reply_plan('lanjutkan', history).mode, 'detail')
        self.assertEqual(reply_plan('jangan terlalu singkat, jelaskan alasannya').mode, 'detail')


class ExpandedProviderTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = ConversationStore(Path(self.temp.name) / 'context.sqlite3', import_legacy=False)
        self.requests = []
        self.translation = 'Penjelasan lengkap yang tetap dapat dibaca. ' * 50
        async def transport(request):
            self.requests.append(json.loads(request.content))
            content = 'STYLE: neutral\nJP: これは仕組みの説明だよ。\nID: ' + self.translation
            event = {'choices': [{'delta': {'content': content}}]}
            return httpx.Response(200, text='data: ' + json.dumps(event) + '\n\ndata: [DONE]\n\n')
        self.client = httpx.AsyncClient(base_url='http://fixture/', transport=httpx.MockTransport(transport))
        provider = {'name': 'fixture', 'model': 'fixture', 'api_key': 'fake'}
        self.patches = [patch.object(llm, 'STORE', self.store), patch.object(llm, 'PROVIDERS', [provider]),
                        patch.object(llm, '_clients', {'fixture': self.client}), patch.object(llm, '_cooldowns', {}),
                        patch.object(llm, '_turn_count', 0), patch.object(llm, 'MEMORY_EVERY', 1000),
                        patch.object(llm, '_conversation_lock', asyncio.Lock())]
        for item in self.patches: item.start()

    async def asyncTearDown(self):
        await self.client.aclose()
        for item in reversed(self.patches): item.stop()
        self.temp.cleanup()

    async def test_provider_gets_older_context_and_current_question_last(self):
        _, revision = self.store.history()
        for turn in range(30):
            self.store.append_turn(f'question {turn}', f'answer {turn}', str(turn), revision)
        events = [event async for event in llm.stream_response('Jelaskan cara kerja indeks database.')]
        sent = self.requests[-1]['messages']
        self.assertIn('question 0', [message['content'] for message in sent])
        self.assertEqual(sent[0]['role'], 'system')
        self.assertEqual(sent[-1], {'role': 'user', 'content': 'Jelaskan cara kerja indeks database.'})
        self.assertTrue(events[-1]['done'])

    async def test_detailed_translation_is_not_cut_at_old_1800_character_limit(self):
        events = [event async for event in llm.stream_response('Jelaskan dengan rinci.')]
        self.assertGreater(len(self.translation.strip()), 1800)
        self.assertEqual(events[-1]['reply']['subtitle_id'], self.translation.strip())

    async def test_brevity_and_detail_change_actual_provider_output_budget(self):
        for question in ['Jelaskan singkat.', 'Jelaskan secara rinci dengan contoh.']:
            async for _ in llm.stream_response(question): pass
        self.assertLess(self.requests[0]['max_tokens'], self.requests[1]['max_tokens'])
        self.assertTrue(all(request['stream'] for request in self.requests))


if __name__ == '__main__':
    unittest.main()
