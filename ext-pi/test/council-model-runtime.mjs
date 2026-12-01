// Real Pi ModelRuntime and provider SDKs with synthetic models and fake fetch.
// No real credentials, provider network, or model output are used.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { boundedCouncilConsultation } from '../src/council-model.mjs';

const pi = process.env.COUNCIL_TEST_PI_PACKAGE;
assert.ok(pi && isAbsolute(pi));
const { ModelRuntime } = await import(pathToFileURL(join(pi, 'dist/index.js')));
const fixtures = [
  { provider: 'openai-codex-p', id: 'gpt-6.2-astra', api: 'openai-codex-responses',
    base: 'https://chatgpt.com/backend-api', key: 'COUNCIL_FAKE_CODEX' },
  { provider: 'google-p', id: 'gemini-4-carbon', api: 'google-generative-ai',
    base: 'https://generativelanguage.googleapis.com/v1beta', key: 'COUNCIL_FAKE_GOOGLE' },
  { provider: 'openrouter-p', id: 'moonshotai/kimi-k3.1-pro', api: 'openai-completions',
    base: 'https://openrouter.ai/api/v1', key: 'COUNCIL_FAKE_OPENROUTER' },
];
const root = await mkdtemp(join(tmpdir(), 'council-runtime-'));
const modelsPath = join(root, 'models.json');
const providers = Object.fromEntries(fixtures.flatMap(f => {
  const base = f.provider.replace(/-p$/, '');
  return [[base, { api: f.api, baseUrl: f.base, apiKey: `$${f.key}`,
    models: [{ id: f.id, name: 'fixture', reasoning: false, input: ['text'], contextWindow: 128000,
      maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] }],
    [f.provider, { accountOf: base }]];
}));
await writeFile(modelsPath, JSON.stringify({ providers }), { mode: 0o600 });
const payload = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture' } })).toString('base64url');
process.env.COUNCIL_FAKE_CODEX = `fixture.${payload}.fixture`;
process.env.COUNCIL_FAKE_GOOGLE = 'fixture-not-a-key';
process.env.COUNCIL_FAKE_OPENROUTER = 'fixture-not-a-key';
await writeFile(join(root, 'auth.json'), JSON.stringify(Object.fromEntries(fixtures.map(f =>
  [f.provider, { type: 'api_key', key: process.env[f.key] }]))), { mode: 0o600 });
process.env.PI_OFFLINE = '1';
const originalFetch = globalThis.fetch, OriginalWebSocket = globalThis.WebSocket;
let externalAttempts = 0, websocketAttempts = 0;
globalThis.fetch = async () => { externalAttempts += 1; throw new Error('external fetch forbidden'); };
globalThis.WebSocket = class ForbiddenWebSocket {
  constructor() { websocketAttempts += 1; throw new Error('WebSocket forbidden'); }
};
try {
  const runtime = await ModelRuntime.create({ modelsPath, authPath: join(root, 'auth.json'),
    allowModelNetwork: false, refreshOnCreate: false });
  const results = [];
  for (const f of fixtures) {
    let attempts = 0;
    const fakeFetch = async (input, options) => {
      attempts += 1;
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      assert.equal(url.origin, new URL(f.base).origin);
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      return new Response('{"error":{"message":"offline fixture"}}', {
        status: 503, headers: { 'content-type': 'application/json' },
      });
    };
    const ask = boundedCouncilConsultation(runtime, { provider: f.provider, id: f.id, api: f.api }, fakeFetch);
    await assert.rejects(ask('non-sensitive fixture'), /unverifiable/);
    assert.equal(attempts, 1, `${f.api} did not make exactly one fake request`);
    results.push({ api: f.api, attempts });
  }
  assert.equal(externalAttempts, 0);
  assert.equal(websocketAttempts, 0);
  console.log(JSON.stringify({ results, externalAttempts, websocketAttempts }));
} finally {
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = OriginalWebSocket;
  delete process.env.COUNCIL_FAKE_CODEX;
  delete process.env.COUNCIL_FAKE_GOOGLE;
  delete process.env.COUNCIL_FAKE_OPENROUTER;
  await rm(root, { recursive: true, force: true });
}
