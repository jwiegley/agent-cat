// Expired synthetic OAuth must not refresh, mutate storage or reach provider transport.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openCouncilTarget } from '../src/council-acp.mjs';
import { councilFailureCode } from '../src/council-model.mjs';

const pi = process.env.COUNCIL_TEST_PI_PACKAGE;
assert.ok(pi && isAbsolute(pi));
const root = await mkdtemp(join(tmpdir(), 'council-auth-'));
process.env.PI_CODING_AGENT_DIR = root;
process.env.PI_OFFLINE = '1';
const models = { providers: {
  'openai-codex': { api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api',
    models: [{ id: 'fixture-model', name: 'fixture', reasoning: false, input: ['text'],
      contextWindow: 128000, maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] },
  'openai-codex-p': { accountOf: 'openai-codex' },
} };
await writeFile(join(root, 'models.json'), JSON.stringify(models), { mode: 0o600 });
const authPath = join(root, 'auth.json');
await writeFile(authPath, JSON.stringify({ 'openai-codex-p': {
  type: 'oauth', access: 'synthetic-access', refresh: 'synthetic-refresh', expires: 1,
} }), { mode: 0o600 });
const digest = async () => createHash('sha256').update(await readFile(authPath)).digest('hex');
const before = await digest();
let fetches = 0, sockets = 0;
globalThis.fetch = async () => {
  fetches++;
  return new Response('{"error":{"message":"synthetic"}}', { status: 503, headers: { 'content-type': 'application/json' } });
};
globalThis.WebSocket = class { constructor() { sockets++; throw new Error('WebSocket forbidden'); } };
try {
  const coding = await import(pathToFileURL(join(pi, 'dist/index.js')).href);
  const expected = { provider: 'openai-codex-p', id: 'fixture-model', api: 'openai-codex-responses' };
  process.env.AGENT_CAT_COUNCIL_SECRET_ENV_NAMES = JSON.stringify(['PATH']);
  await assert.rejects(openCouncilTarget(coding, expected, pi), /Invalid council credential environment names/);
  delete process.env.AGENT_CAT_COUNCIL_SECRET_ENV_NAMES;
  const expired = await openCouncilTarget(coding, expected, pi);
  await assert.rejects(expired.consult('synthetic fixture'), error => councilFailureCode(error) === 'credential-write-refused');
  await expired.close();
  assert.equal(fetches, 0, 'expired OAuth must not trigger refresh or model transport');
  assert.equal(sockets, 0);
  assert.equal(await digest(), before, 'synthetic credential file must be unchanged');

  const body = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture' } })).toString('base64url');
  await writeFile(authPath, JSON.stringify({ 'openai-codex-p': {
    type: 'oauth', access: `fixture.${body}.fixture`, refresh: 'synthetic-refresh', expires: Date.now() + 86400000,
  } }), { mode: 0o600 });
  const validBefore = await digest();
  const valid = await openCouncilTarget(coding, expected, pi);
  await assert.rejects(valid.consult('synthetic fixture'), error => councilFailureCode(error) === 'http-error');
  await valid.close();
  assert.equal(fetches, 1, 'valid synthetic OAuth must reach exactly one fake model request');
  assert.equal(sockets, 0);
  assert.equal(await digest(), validBefore, 'valid synthetic credential must remain unchanged');

  const marker = join(root, 'unexpected-command');
  await writeFile(authPath, JSON.stringify({ 'openai-codex-p': { type: 'api_key', key: `!touch ${marker}` } }), { mode: 0o600 });
  const commandAuth = await openCouncilTarget(coding, expected, pi);
  await assert.rejects(commandAuth.consult('synthetic fixture'), error => councilFailureCode(error) === 'provider-before-guarded-fetch');
  await commandAuth.close();
  await assert.rejects(access(marker));
  assert.equal(fetches, 1, 'command credential must not reach transport');

  models.providers['openai-codex'].apiKey = `!touch ${marker}`;
  await writeFile(join(root, 'models.json'), JSON.stringify(models), { mode: 0o600 });
  await assert.rejects(openCouncilTarget(coding, expected, pi), /Command-valued/);
  await assert.rejects(access(marker));
  console.log('Synthetic auth: expired OAuth never refreshes, valid OAuth makes one fake request, command credentials are refused.');
} finally {
  await rm(root, { recursive: true, force: true });
}
