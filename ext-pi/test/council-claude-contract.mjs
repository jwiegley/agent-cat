// Actual pinned Claude provider + real Pi ACP; fake CLI and loopback transport only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const pi = process.env.COUNCIL_TEST_PI_PACKAGE;
const provider = process.env.COUNCIL_TEST_CLAUDE_PROVIDER;
assert.ok(pi && isAbsolute(pi) && provider && isAbsolute(provider));
const root = await mkdtemp(join(tmpdir(), 'council-claude-'));
const agent = join(root, 'agent');
const accountP = join(root, 'account-p');
const accountJ = join(root, 'account-j');
await Promise.all([mkdir(agent), mkdir(accountP), mkdir(accountJ)]);
const trace = join(root, 'trace.ndjson');
await writeFile(join(agent, 'models.json'), JSON.stringify({ providers: {
  'claude-code-p': { accountOf: 'claude-code', env: { PI_CLAUDE_CODE_CONFIG_DIR: accountP } },
  'claude-code-j': { accountOf: 'claude-code', env: { PI_CLAUDE_CODE_CONFIG_DIR: accountJ } },
} }), { mode: 0o600 });
// Fixture catalog only: proves offline cached-model restoration, not real account availability.
await writeFile(join(agent, 'models-store.json'), JSON.stringify({ 'claude-code-p': { models: [{
  type: 'chat', id: 'claude-fable-5-2', name: 'fixture Claude', provider: 'claude-code',
  api: 'claude-code-stream-json', baseUrl: 'process://claude-code', reasoning: false,
  input: ['text'], contextWindow: 200000, maxTokens: 16000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
}] } }), { mode: 0o600 });
const env = { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: root, PI_CODING_AGENT_DIR: agent,
  PI_PACKAGE_DIR: pi, PI_OFFLINE: '1', PI_TELEMETRY: '0', LANG: 'en_US.UTF-8',
  PI_CLAUDE_CODE_COMMAND: resolve('test/fixtures/council-claude-faux.mjs'), COUNCIL_TEST_TRACE: trace, COUNCIL_TEST_CLAUDE_REPEAT: process.env.COUNCIL_TEST_CLAUDE_REPEAT ?? '0',
  COUNCIL_TEST_REFRESH_TRACE: join(root, 'refresh-trace'),
  COUNCIL_TEST_CLAUDE_BAD: process.env.COUNCIL_TEST_CLAUDE_BAD ?? '',
  COUNCIL_TEST_CLAUDE_HOLD: (process.env.COUNCIL_TEST_CLAUDE_EOF === '1' || process.env.COUNCIL_TEST_CLAUDE_CANCEL === '1')
    ? '1' : (process.env.COUNCIL_TEST_CLAUDE_HOLD ?? '0'),
  COUNCIL_TEST_CLAUDE_ECHO: process.env.COUNCIL_TEST_CLAUDE_ECHO ?? '', FAKE_CREDENTIAL: 'fixture-claude-env-secret',
  AGENT_CAT_COUNCIL_SECRET_ENV_NAMES: JSON.stringify(['FAKE_CREDENTIAL']),
  AGENT_CAT_COUNCIL_CLAUDE_PROVIDER: provider,
  AGENT_CAT_COUNCIL_EXPECTED: JSON.stringify({ provider: 'claude-code-p', id: 'claude-fable-5-2', api: 'claude-code-stream-json' }) };
const child = spawn(process.execPath, ['--import', resolve('test/fixtures/council-claude-network.mjs'), resolve('src/pi-child-acp.mjs')],
  { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'] });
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
      deadline.addEventListener('abort', () => reject(new Error('Claude ACP fixture deadline')), { once: true }))]);
    assert.equal(line.done, false, 'ACP process exited unexpectedly');
    const event = JSON.parse(line.value);
    events.push(event);
    if (event.id === id) return event;
  }
  throw new Error('Claude ACP fixture deadline');
}
try {
  assert.equal((await request('initialize', { protocolVersion: 1 })).result.protocolVersion, 1);
  const created = await request('session/new', { cwd: root, mcpServers: [] });
  assert.ok(created.result, 'cached exact synthetic model must be available');
  assert.equal(await readFile(env.COUNCIL_TEST_REFRESH_TRACE, 'utf8'), 'selected:start\nselected:end\n',
    'session/new must await exactly one offline refresh of the selected account');
  const firstSid = created.result.sessionId;
  const reopened = await request('session/new', { cwd: root, mcpServers: [] });
  assert.ok(reopened.result && reopened.result.sessionId !== firstSid, 'reopening must restore the prior relay guard');
  const sid = reopened.result.sessionId;
  assert.ok((await request('session/set_config_option', { sessionId: firstSid, configId: 'model', value: 'claude-code-p/claude-fable-5-2' })).error);
  assert.deepEqual(created.result.configOptions[0].options.map(o => o.value), ['claude-code-p/claude-fable-5-2']);
  assert.ok((await request('session/set_config_option', { sessionId: sid, configId: 'model', value: 'claude-code-j/claude-fable-5-2' })).error);
  assert.ok((await request('session/set_config_option', { sessionId: sid, configId: 'model', value: 'claude-code-p/claude-fable-5-2' })).result);
  const pending = request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'synthetic fixture' }] });
  const eof = process.env.COUNCIL_TEST_CLAUDE_EOF === '1';
  const cancel = process.env.COUNCIL_TEST_CLAUDE_CANCEL === '1';
  const hold = process.env.COUNCIL_TEST_CLAUDE_HOLD === '1' || eof || cancel;
  if (hold) {
    let started = false;
    for (let i = 0; i < 300 && !started; i++) {
      started = (await readFile(trace, 'utf8').catch(() => '')).includes('"kind":"upstream"');
      if (!started) await delay(20);
    }
    assert.ok(started, 'synthetic Claude upstream did not start');
    if (eof) child.stdin.end();
    else if (cancel) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: sid } })}\n`);
    else child.kill('SIGTERM');
  }
  const response = await pending;
  const observed = await readFile(trace, 'utf8').catch(() => '<no fixture trace>');
  const repeat = process.env.COUNCIL_TEST_CLAUDE_REPEAT === '1';
  const bad = process.env.COUNCIL_TEST_CLAUDE_BAD ?? '';
  const echo = process.env.COUNCIL_TEST_CLAUDE_ECHO ?? '';
  if (repeat || bad || hold || echo) {
    assert.ok(response.error, `denied or secret-bearing Claude answer must be refused; ${observed}`);
    assert.ok(!JSON.stringify(events).includes('fixture-claude-header-secret') && !JSON.stringify(events).includes('fixture-claude-env-secret'));
  } else {
    assert.equal(response.result?.stopReason, 'end_turn', `pinned Claude relay must complete through fixture; ${observed}`);
    const chunks = events.filter(e => e.method === 'session/update').map(e => e.params.update.content.text);
    assert.deepEqual(JSON.parse(chunks.join('')), { position: 'Use elapsed_ms.', reasons: ['Numeric.'], caveats: [] });
  }
  if (!hold || cancel) assert.ok((await request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'again' }] })).error);
  if (cancel) child.stdin.end();
  if (hold) await exited;
  const rows = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows, [
    { kind: 'worker', pid: rows[0].pid, model: 'claude-fable-5-2', maxTokens: '15000', retries: '0', configDir: accountP,
      maxTurns: '1', tools: '', nonessential: '1' },
    ...(bad ? [{ kind: 'relay-response', status: 502 }] : [
      { kind: 'https-attempt', hostname: 'api.anthropic.com', protocol: 'https:', path: '/v1/messages' },
      { kind: 'upstream', request: 1, method: 'POST', path: '/v1/messages', model: 'claude-fable-5-2', maxTokens: 15000, temperature: 0.2, stream: true },
      ...(hold ? [{ kind: 'upstream-cancelled' }] : [{ kind: 'relay-response', status: 200 }]),
      ...(repeat ? [{ kind: 'relay-response', status: 400 }] : []),
    ]),
  ]);
  assert.ok(Number.isInteger(rows[0].pid) && rows[0].pid > 0);
  if (hold) {
    let alive = true;
    for (let i = 0; i < 100 && alive; i++) {
      try { process.kill(rows[0].pid, 0); await delay(20); }
      catch (error) { if (error.code === 'ESRCH') alive = false; else throw error; }
    }
    assert.equal(alive, false, 'detached synthetic Claude worker must not outlive the adapter');
  }
  console.log(hold ? `Pinned Claude ACP fixture: ${eof ? 'EOF' : cancel ? 'session cancellation' : 'SIGTERM'} cancelled upstream and reaped detached worker.` : bad ? `Pinned Claude ACP fixture: altered ${bad} denied before upstream.` : repeat ? 'Pinned Claude ACP fixture: native retry denied; one upstream and no answer.' : echo ? `Pinned Claude ACP fixture: ${echo} credential echo refused without disclosure.` :
    'Pinned Claude ACP fixture: account-p, exact native model, one loopback upstream, 15000-token settings, zero retries.');
} finally {
  if (child.exitCode === null && child.signalCode === null) child.stdin.end();
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('ACP shutdown deadline')), 10000).unref())]);
  await rm(root, { recursive: true, force: true });
}
