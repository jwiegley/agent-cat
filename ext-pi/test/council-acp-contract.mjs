// Real Pi ModelRuntime over the agent-cat ACP pipe, with synthetic auth and fetch.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const pi = process.env.COUNCIL_TEST_PI_PACKAGE;
assert.ok(pi && isAbsolute(pi));
const root = await mkdtemp(join(tmpdir(), 'council-acp-'));
const agent = join(root, 'agent');
await mkdir(agent);
const trace = join(root, 'trace.ndjson');
await writeFile(join(agent, 'models.json'), JSON.stringify({ providers: {
  google: { api: 'google-generative-ai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: [{ id: 'fixture-model', name: 'fixture', reasoning: false, input: ['text'], contextWindow: 128000,
      maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] },
  'google-p': { accountOf: 'google', env: { GEMINI_API_KEY: 'fixture-not-a-key' } },
} }), { mode: 0o600 });
const env = { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: root, PI_CODING_AGENT_DIR: agent,
  PI_PACKAGE_DIR: pi, PI_OFFLINE: '1', PI_TELEMETRY: '0', LANG: 'en_US.UTF-8',
  COUNCIL_TEST_TRACE: trace, COUNCIL_TEST_HOLD: (process.env.COUNCIL_TEST_SIGNAL === '1' || process.env.COUNCIL_TEST_EOF === '1') ? '1' : (process.env.COUNCIL_TEST_HOLD ?? '0'),
  AGENT_CAT_COUNCIL_EXPECTED: JSON.stringify({ provider: 'google-p', id: 'fixture-model', api: 'google-generative-ai' }) };
const preload = resolve('test/fixtures/council-transport-faux.mjs');
const adapter = resolve('src/pi-child-acp.mjs');
const child = spawn(process.execPath, ['--import', preload, adapter], { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'] });
const exited = once(child, 'exit');
const iterator = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
const events = [];
let nextId = 0;
async function request(method, params = {}) {
  const id = ++nextId;
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  const deadline = AbortSignal.timeout(15000);
  while (!deadline.aborted) {
    const line = await Promise.race([iterator.next(), new Promise((_, reject) =>
      deadline.addEventListener('abort', () => reject(new Error('ACP fixture deadline')), { once: true }))]);
    assert.equal(line.done, false, 'ACP process exited unexpectedly');
    const event = JSON.parse(line.value);
    events.push(event);
    if (event.id === id) return event;
  }
  throw new Error('ACP fixture deadline');
}
try {
  const init = await request('initialize', { protocolVersion: 1 });
  assert.equal(init.result.protocolVersion, 1);
  const created = await request('session/new', { cwd: root, mcpServers: [] });
  assert.ok(created.result, 'exact synthetic model must be available');
  const sid = created.result.sessionId;
  const options = created.result.configOptions;
  assert.equal(options[0].category, 'model');
  assert.deepEqual(options[0].options.map(o => o.value), ['google-p/fixture-model']);
  const unset = await request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'fixture question' }] });
  assert.ok(unset.error, 'prompt before selecting the exact model must fail');
  const wrong = await request('session/set_config_option', { sessionId: sid, configId: 'model', value: 'google-j/fixture-model' });
  assert.ok(wrong.error, 'another account must be refused');
  const selected = await request('session/set_config_option', { sessionId: sid, configId: 'model', value: 'google-p/fixture-model' });
  assert.equal(selected.result.configOptions[0].currentValue, 'google-p/fixture-model');
  const pending = request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'fixture question' }] });
  const signal = process.env.COUNCIL_TEST_SIGNAL === '1';
  const eof = process.env.COUNCIL_TEST_EOF === '1';
  const hold = signal || eof || process.env.COUNCIL_TEST_HOLD === '1';
  if (hold) {
    let started = false;
    for (let i = 0; i < 200 && !started; i++) {
      started = (await readFile(trace, 'utf8').catch(() => '')).includes('"request":1');
      if (!started) await delay(20);
    }
    assert.ok(started, 'synthetic request did not start');
    if (signal) child.kill('SIGTERM');
    else if (eof) child.stdin.end();
    else child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: sid } })}\n`);
  }
  const completed = await pending;
  const chunks = events.filter(e => e.method === 'session/update').map(e => e.params.update.content.text);
  if (hold) {
    assert.ok(completed.error, 'cancelled consultation must fail');
    assert.deepEqual(chunks, [], 'cancelled consultation must not release an answer');
  } else {
    assert.equal(completed.result.stopReason, 'end_turn');
    assert.deepEqual(JSON.parse(chunks.join('')), { position: 'Use elapsed_ms.', reasons: ['Numeric.'], caveats: [] });
  }
  if (!signal && !eof) {
    const repeated = await request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'again' }] });
    assert.ok(repeated.error, 'a second generation must be refused');
    const renewed = await request('session/new', { cwd: root, mcpServers: [] });
    assert.ok(renewed.error, 'a consumed adapter cannot open another session');
  }
  const observations = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(observations, hold ? [{ request: 1, correctAccount: true }, { cancelled: true }] : [{ request: 1, correctAccount: true }]);
  console.log(eof ? 'Real Pi ACP fixture: client EOF aborted the fake transport before exit.' : signal ? 'Real Pi ACP fixture: SIGTERM aborted the fake transport before exit.' : hold ? 'Real Pi ACP fixture: cancellation reached the fake transport; no answer or retry.' :
    'Real Pi ACP fixture: exact model pinned, one fake generation, no preselection, account switch or second call.');
} finally {
  if (child.exitCode === null && child.signalCode === null) child.stdin.end();
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('ACP shutdown deadline')), 10000).unref())]);
  await rm(root, { recursive: true, force: true });
}
