#!/usr/bin/env python3
"""Bounded Pi delivery with a synthetic runner wrapper and network-denying fake transport.

The harness approves only the exact synthetic request below. No real account,
credential, provider, or unmodified runner is available to the model stages.
"""
from importlib.machinery import SourceFileLoader
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time
import uuid

rpc = SourceFileLoader('council_rpc', str(Path(__file__).with_name('council-rpc.py'))).load_module()
HERE, Pi, dump, required_path = rpc.HERE, rpc.Pi, rpc.dump, rpc.required_path
SEATS = ['google-p/fixture-a', 'google-p/fixture-b']
REQUEST = {'scope': 'work', 'seats': SEATS, 'question': 'Synthetic bounded delivery?', 'synthesizer': SEATS[0]}


class SyntheticPi(Pi):
    def __init__(self, root, script, extra_env, runner):
        self.approvals = 0
        self.runner = runner
        super().__init__(root, 'origin', script, extra_env=extra_env)

    def consume(self):
        line = self.q.get(timeout=max(.1, self.deadline - time.monotonic()))
        assert line is not None, f'Pi exited: {self.p.poll()}'
        event = json.loads(line)
        self.events.append(event)
        if event.get('type') == 'extension_ui_request' and event.get('method') == 'confirm':
            title, message = event.get('title'), event.get('message', '')
            assert title == 'Run this council and return its verified decision?' and self.approvals == 0
            review = json.loads(message.rsplit('\n', 1)[-1])
            exact = (review.get('mode') == 'bounded' and review.get('request') == REQUEST and
                     review.get('runner') == str(self.runner) and review.get('providerCalls') == 3 and
                     review.get('maxOutputTokens') == 15000 and review.get('temperature') == .2 and
                     review.get('retries') == 0 and review.get('claudeMayRefreshCredential') is False and
                     review.get('credentialEnvNames') == {'google-p': ['FAKE_KEY']} and
                     ('Pi host startup authentication checks are outside the guarded stages '
                      'and may already have run.') in message and
                     'fixture-not-a-key' not in message)
            self.send(type='extension_ui_response', id=event['id'], confirmed=bool(exact))
            assert exact, 'synthetic approval review differed'
            self.approvals += 1
        elif event.get('type') == 'extension_ui_request' and event.get('method') in ('select', 'input', 'editor'):
            self.send(type='extension_ui_response', id=event['id'], cancelled=True)
            raise AssertionError('unexpected dialog')
        return event


def run(root):
    stage = root / 'stage'
    stage.mkdir()
    agent, home = stage / 'agent', stage / 'home'
    agent.mkdir()
    home.mkdir()
    models = {'providers': {'google-p': {'api': 'google-generative-ai',
        'baseUrl': 'https://generativelanguage.googleapis.com/v1beta', 'apiKey': '$FAKE_KEY',
        'models': [{'id': seat.split('/')[1], 'name': 'fixture', 'reasoning': False, 'input': ['text'],
                    'contextWindow': 128000, 'maxTokens': 16000,
                    'cost': {'input': 0, 'output': 0, 'cacheRead': 0, 'cacheWrite': 0}} for seat in SEATS]}}}
    dump(agent / 'models.json', models)
    dump(root / 'roster.json', {'version': 2, 'local': {'providers': []},
        'scopes': {'work': {'levels': {'super': {'role': 'work-super'}}}},
        'roles': [{'name': 'work-super', 'models': SEATS}], 'accounts': {'google-p': {'scope': 'work'}}})
    nonce = uuid.uuid4().hex
    cases = {
        'seat-01': {'reply': {'position': 'elapsed_ms', 'reasons': ['Synthetic.'], 'caveats': []}},
        'seat-02': {'reply': {'position': 'elapsedMs', 'reasons': ['Synthetic.'], 'caveats': []}},
        'synthesis': {'reply': {'recommendation': nonce, 'agreements': ['Integer.'],
                                'dissent': ['Second seat prefers elapsedMs.'], 'uncertainties': ['Synthetic.']}},
    }
    for name, value in cases.items():
        dump(stage / (name + '.json'), value)
    real_wf = required_path('WF_COUNCIL_RUNNER')
    preload = str(HERE / 'test/fixtures/council-transport-faux.mjs')
    wrapper = stage / 'synthetic-wf'
    wrapper.write_text(f'''#!/usr/bin/env python3
import os, sys
from pathlib import Path
if len(sys.argv) > 3 and sys.argv[1] == 'machine' and sys.argv[3] in ('council-seat', 'council-synthesis'):
    scratch = Path(sys.argv[sys.argv.index('--scratch') + 1])
    slot = scratch.parent.name
    if slot not in ('seat-01', 'seat-02', 'synthesis'):
        raise RuntimeError('unexpected fixture stage')
    os.environ['NODE_OPTIONS'] = '--import=' + {preload!r}
    os.environ['COUNCIL_TEST_CASE'] = str(Path({str(stage)!r}) / (slot + '.json'))
    os.environ['COUNCIL_TEST_TRACE'] = str(scratch / 'trace.ndjson')
os.execv({real_wf!r}, [{real_wf!r}, *sys.argv[1:]])
''', encoding='utf-8')
    wrapper.chmod(0o700)
    extra = {'WF_COUNCIL_MODE': 'bounded', 'WF_COUNCIL_RUNNER': str(wrapper),
             'WF_COUNCIL_PI_NODE': required_path('COUNCIL_TEST_NODE'),
             'WF_COUNCIL_PI_PACKAGE': required_path('COUNCIL_TEST_PI_PACKAGE'),
             'WF_COUNCIL_PI_ADAPTER': str(HERE / 'src/pi-child-acp.mjs'),
             'WF_COUNCIL_PI_HOME': str(home), 'WF_COUNCIL_PI_AGENT_DIR': str(agent),
             'WF_COUNCIL_CREDENTIAL_ENV': json.dumps({'google-p': ['FAKE_KEY']}), 'FAKE_KEY': 'fixture-not-a-key'}
    script = [{'toolCall': {'id': 'bounded-origin', 'name': 'agent_cat_council', 'arguments': REQUEST}},
              {'toolCall': {'id': 'consumer', 'name': 'agent_cat_workflow', 'arguments': {'action': 'status'},
                            'fromResult': {'runId': '"recommendation":"([0-9a-f]{32})"'}}}, {'text': 'fixture done'}]
    with SyntheticPi(root, script, extra, wrapper) as pi:
        pi.state()
        pi.command('prompt', message='Run the synthetic bounded delivery fixture.')
        pi.until(lambda e: e.get('type') == 'agent_end')
        messages = pi.command('get_messages')['messages']
        results = [m for m in messages if m.get('toolName') == 'agent_cat_council']
        assert pi.approvals == 1 and len(results) == 1 and not results[0].get('isError')
        receipt = results[0]
        assert nonce not in json.dumps(receipt), 'only a receipt should persist'
        rid = receipt['details']['runId']
        artifact = (root / 'state/councils' / rid / 'runtime/result.json').read_bytes()
        assert hashlib.sha256(artifact).hexdigest() == receipt['details']['sha256']
        result = json.loads(artifact)['result']['value']
        assert (result['status'], result['requested'], result['valid']) == ('complete', 2, 2)
        assert result['decisions'][0]['recommendation'] == nonce
        assert result['decisions'][0]['dissent'] == ['Second seat prefers elapsedMs.']
        assert any(block.get('id') == 'consumer' and block.get('arguments', {}).get('runId') == nonce
                   for message in messages if message.get('role') == 'assistant' and isinstance(message.get('content'), list)
                   for block in message['content'])
        pi.notice(nonce)
        traces = [json.loads(path.read_text()) for path in sorted((root / 'state/councils' / rid).glob('stages/*/scratch/trace.ndjson'))]
        assert traces == [{'request': 1, 'correctAccount': True}] * 3
        assert 'fixture-not-a-key' not in json.dumps(pi.events)
        for path in (root / 'state/councils' / rid).rglob('*'):
            if path.is_file():
                assert b'fixture-not-a-key' not in path.read_bytes(), f'fixture credential in {path.name}'
    print('Pi RPC bounded fixture: reviewed synthetic stages, verified receipt, operator display and next-turn model delivery; no provider calls.')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='council-bounded-delivery-') as temporary:
        run(Path(temporary).resolve())
