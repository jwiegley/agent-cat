#!/usr/bin/env python3
"""RPC approval gates only: all approvals that could launch a bounded run are denied.

Synthetic agent config has no models, credentials or reachable provider. Claude
command is a marker-only script. The first review can be accepted solely to
exercise the separate credential-refresh refusal.
"""
import json
import os
from pathlib import Path
import tempfile
import time

from importlib.machinery import SourceFileLoader
rpc = SourceFileLoader('council_rpc', str(Path(__file__).with_name('council-rpc.py'))).load_module()
HERE, Pi, dump, required_path = rpc.HERE, rpc.Pi, rpc.dump, rpc.required_path

SEATS = ['claude-code-p/claude-fable-5-2', 'google-p/gemini-4-carbon']
EXCLUDED = ['factory-p/fixture']
REQUEST = {'scope': 'work', 'seats': SEATS, 'question': 'Synthetic approval fixture?', 'synthesizer': SEATS[1]}


class GatedPi(Pi):
    def __init__(self, root, name, extra_env, accept_review):
        self.confirmations = []
        self.accept_review = accept_review
        super().__init__(root, name, [{'toolCall': {'id': 'bounded', 'name': 'agent_cat_council',
                                                   'arguments': REQUEST}}, {'text': 'fixture done'}],
                         extra_env=extra_env)

    def consume(self):
        line = self.q.get(timeout=max(.1, self.deadline - time.monotonic()))
        assert line is not None, f'Pi exited: {self.p.poll()}'
        event = json.loads(line)
        self.events.append(event)
        if event.get('type') == 'extension_ui_request' and event.get('method') == 'confirm':
            title, message = event.get('title'), event.get('message', '')
            self.confirmations.append(title)
            if title == 'Run this council and return its verified decision?':
                review = json.loads(message.rsplit('\n', 1)[-1])
                assert review['request'] == REQUEST and review['excluded'] == EXCLUDED
                assert review['mode'] == 'bounded' and review['providerCalls'] == 3
                assert (review['maxOutputTokens'], review['temperature'], review['retries']) == (15000, .2, 0)
                assert (review['consultationTimeoutMs'] == 120000 and review['claudeMayRefreshCredential'] is True
                        and review['claudeAuthMayContactNetwork'] is True and review['claudeCliNetworkSandboxed'] is False)
                assert [route['modelId'] for route in review['seatRoutes']] == SEATS
                assert review['synthesisRoute']['modelId'] == SEATS[1]
                assert 'Claude Code runs auth status' in message and 'outside the guarded inference relay' in message and 'fixture-not-a-key' not in message
                assert 'Pi host startup authentication checks are outside the guarded stages' in message
                self.send(type='extension_ui_response', id=event['id'], confirmed=self.accept_review)
            elif title == 'Authorize possible Claude Code credential refresh?':
                assert self.accept_review and 'Declining launches nothing' in message and 'not an OS network sandbox' in message
                assert 'Pi host startup authentication checks are outside that guard' in message
                self.send(type='extension_ui_response', id=event['id'], confirmed=False)
            else:
                self.send(type='extension_ui_response', id=event['id'], confirmed=False)
                raise AssertionError('unexpected confirmation')
        elif event.get('type') == 'extension_ui_request' and event.get('method') in ('select', 'input', 'editor'):
            self.send(type='extension_ui_response', id=event['id'], cancelled=True)
            raise AssertionError('unexpected dialog')
        return event


def run(root):
    stage = root / 'synthetic-stage'
    stage.mkdir()
    agent, home = stage / 'agent', stage / 'home'
    agent.mkdir()
    home.mkdir()
    dump(agent / 'models.json', {'providers': {}})
    marker = stage / 'unexpected-launch'
    command = stage / 'never-claude'
    command.write_text(f'#!/bin/sh\nprintf invoked > {str(marker)!r}\nexit 1\n', encoding='utf-8')
    command.chmod(0o700)
    full = SEATS + EXCLUDED
    dump(root / 'roster.json', {'version': 2, 'local': {'providers': []},
        'scopes': {'work': {'levels': {'super': {'role': 'work-super'}}}},
        'roles': [{'name': 'work-super', 'models': full}],
        'accounts': {model.split('/')[0]: {'scope': 'work'} for model in full}})
    extra = {'WF_COUNCIL_MODE': 'bounded', 'WF_COUNCIL_EXCLUSIONS': json.dumps(EXCLUDED),
             'WF_COUNCIL_PI_NODE': required_path('COUNCIL_TEST_NODE'),
             'WF_COUNCIL_PI_PACKAGE': required_path('COUNCIL_TEST_PI_PACKAGE'),
             'WF_COUNCIL_PI_ADAPTER': str(HERE / 'src/pi-child-acp.mjs'),
             'WF_COUNCIL_PI_HOME': str(home), 'WF_COUNCIL_PI_AGENT_DIR': str(agent),
             'WF_COUNCIL_CLAUDE_COMMAND': str(command), 'WF_COUNCIL_CREDENTIAL_ENV': '{}'}
    for name, accept in [('decline-plan', False), ('decline-refresh', True)]:
        with GatedPi(root, name, extra, accept) as pi:
            pi.state()
            pi.command('prompt', message='Test approval refusal with synthetic data.')
            pi.until(lambda e: e.get('type') == 'agent_end')
            results = [m for m in pi.command('get_messages')['messages'] if m.get('toolName') == 'agent_cat_council']
            assert len(results) == 1 and results[0].get('isError'), 'refused test must not return a result'
            assert pi.confirmations == (['Run this council and return its verified decision?',
                'Authorize possible Claude Code credential refresh?'] if accept else
                ['Run this council and return its verified decision?'])
            assert not marker.exists(), 'refusal launched synthetic Claude'
            councils = root / 'state/councils'
            assert not councils.exists() or not list(councils.iterdir()), 'refusal created a batch'
    invalid = extra | {'WF_COUNCIL_CREDENTIAL_ENV': json.dumps({'google-p': ['MISSING_FIXTURE_KEY']})}
    with GatedPi(root, 'invalid-env', invalid, False) as pi:
        pi.state()
        pi.command('prompt', message='Test preflight failure with synthetic data.')
        pi.until(lambda e: e.get('type') == 'agent_end')
        results = [m for m in pi.command('get_messages')['messages'] if m.get('toolName') == 'agent_cat_council']
        assert len(results) == 1 and results[0].get('isError') and not pi.confirmations
        assert 'during preflight' in json.dumps(results[0]['content'])
        assert not marker.exists(), 'invalid preflight launched synthetic Claude'
    print('Pi RPC bounded review: exact synthetic plan shown; declining either authorization launches nothing.')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='council-bounded-rpc-') as temporary:
        run(Path(temporary).resolve())
