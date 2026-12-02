// Deterministic contract of one bounded consultation. No provider or key is used.
import assert from 'node:assert/strict';
import test from 'node:test';
import { boundedCouncilConsultation, councilFailureCode } from '../src/council-model.mjs';

const routes = [
  { provider: 'openai-codex-p', id: 'gpt-6.2-astra', api: 'openai-codex-responses',
    baseUrl: 'https://chatgpt.com/backend-api', url: 'https://chatgpt.com/backend-api/codex/responses' },
  { provider: 'google-p', id: 'gemini-4-carbon', api: 'google-generative-ai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:streamGenerateContent' },
  { provider: 'openrouter-p', id: 'moonshotai/kimi-k3.1-pro', api: 'openai-completions',
    baseUrl: 'https://openrouter.ai/api/v1', url: 'https://openrouter.ai/api/v1/chat/completions' },
  { provider: 'claude-code-p', id: 'claude-fable-5-2', api: 'claude-code-stream-json',
    baseUrl: 'process://claude-code' },
];
const answer = '{"position":"fixture","reasons":[],"caveats":[]}';
function payloadFor(route) {
  if (route.api === 'google-generative-ai') return { model: route.id,
    config: { maxOutputTokens: 15000, temperature: 0.2, automaticContinuation: false } };
  if (route.api === 'openai-codex-responses') return { model: route.id,
    max_output_tokens: 15000, temperature: 0.2, stream: true };
  return { model: route.id, max_tokens: 15000, temperature: 0.2, stream: true };
}
function setup(route, operation) {
  const model = { provider: route.provider, id: route.id, api: route.api, baseUrl: route.baseUrl, maxTokens: 16000 };
  const expected = { provider: route.provider, id: route.id, api: route.api };
  let calls = 0, sends = 0;
  const fetch = async (_input, init) => {
    sends += 1;
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    return new Response('{}', { status: 200 });
  };
  const reply = (extra = {}) => ({ provider: route.provider, model: route.id, api: route.api,
    stopReason: 'stop', content: [{ type: 'text', text: answer }], ...extra });
  const runtime = {
    getPhysicalModel: (provider, id) => provider === route.provider && id === route.id ? model : undefined,
    completeSimple: async (m, context, options) => {
      calls += 1;
      assert.equal(m, model);
      assert.equal(context.systemPrompt, '');
      assert.equal(context.messages.length, 1);
      assert.equal(context.messages[0].role, 'user');
      assert.deepEqual([options.maxTokens, options.temperature, options.maxRetries, options.transport, options.timeoutMs, options.cacheRetention],
        [15000, 0.2, 0, 'sse', 120000, 'none']);
      return operation(m, context, options, reply);
    },
  };
  return { model, expected, runtime, fetch, counts: () => ({ calls, sends }) };
}

for (const route of routes.slice(0, 3)) {
  test(`${route.api}: exact route, one request, fresh prompt, no retry`, async () => {
    const f = setup(route, async (model, context, options, reply) => {
      assert.equal(context.messages[0].content, 'same fixture question');
      options.onPayload(payloadFor(route), model);
      await options.fetch(route.url, { method: 'POST' });
      return reply();
    });
    const ask = boundedCouncilConsultation(f.runtime, f.expected, f.fetch);
    f.expected.id = 'not-the-approved-model';
    assert.equal(await ask('same fixture question'), answer);
    await assert.rejects(ask('again'), /already consumed/);
    assert.deepEqual(f.counts(), { calls: 1, sends: 1 });
  });
}

test('missing or changed request payloads and Google model paths are refused before transport', async () => {
  for (const route of routes.slice(0, 3)) {
    for (const change of ['missing', 'model', 'limit']) {
      const f = setup(route, async (model, _context, options, reply) => {
        const payload = payloadFor(route);
        if (change === 'model') payload.model = 'other-model';
        if (change === 'limit') {
          if (route.api === 'google-generative-ai') payload.config.maxOutputTokens = 15001;
          else if (route.api === 'openai-codex-responses') payload.max_output_tokens = 15001;
          else payload.max_tokens = 15001;
        }
        if (change !== 'missing') {
          try { options.onPayload(payload, model); } catch { /* cannot conceal invalid payload */ }
        }
        try { await options.fetch(route.url, { method: 'POST' }); } catch { /* refused before transport */ }
        return reply();
      });
      await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), /unverifiable/);
      assert.deepEqual(f.counts(), { calls: 1, sends: 0 });
    }
  }
  const route = routes[1];
  const f = setup(route, async (model, _context, options, reply) => {
    options.onPayload(payloadFor(route), model);
    try { await options.fetch(route.url.replace(route.id, 'different-model'), { method: 'POST' }); } catch { /* refused */ }
    return reply();
  });
  await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), /unverifiable/);
  assert.deepEqual(f.counts(), { calls: 1, sends: 0 });
});
test('Pi account wrapper may expose its pinned base provider to the payload hook', async () => {
  const route = routes[1];
  const f = setup(route, async (model, _context, options, reply) => {
    options.onPayload(payloadFor(route), { ...model, provider: 'google' });
    await options.fetch(route.url, { method: 'POST' });
    return reply();
  });
  f.runtime.getProvider = () => ({ id: 'google-p', accountOf: 'google' });
  assert.equal(await boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), answer);
  assert.deepEqual(f.counts(), { calls: 1, sends: 1 });
});

test('Claude output is accepted only with one verified relay request', async () => {
  const route = routes[3];
  for (const [details, accept] of [[{ upstreamRequests: 1, blockedRequests: 0 }, true],
    [{ upstreamRequests: 0, blockedRequests: 0 }, false], [{ upstreamRequests: 1, blockedRequests: 1 }, false],
    [{ upstreamRequests: 2, blockedRequests: 0 }, false], [undefined, false]]) {
    const f = setup(route, async (_model, _context, _options, reply) => reply({
      diagnostics: details ? [{ type: 'claude-code.turn-relay', details }] : [],
    }));
    const ask = boundedCouncilConsultation(f.runtime, f.expected, f.fetch);
    if (accept) assert.equal(await ask('fixture question'), answer);
    else await assert.rejects(ask('fixture question'), /unverifiable/);
    assert.deepEqual(f.counts(), { calls: 1, sends: 0 });
  }
});

test('wrong or virtual model, provider, API, endpoint and output limit are refused before consultation', () => {
  const route = routes[0];
  const bad = [undefined, { id: 'other' }, { provider: 'openai-codex-j' },
    { api: 'pi-virtual' }, { baseUrl: 'https://unapproved.example' }, { maxTokens: 8192 },
    { compat: { supportsMaxOutputTokens: false } }];
  for (const patch of bad) {
    const f = setup(route, async () => { throw new Error('must not run'); });
    const candidate = patch === undefined ? undefined : { ...f.model, ...patch };
    f.runtime.getPhysicalModel = () => candidate;
    assert.throws(() => boundedCouncilConsultation(f.runtime, f.expected, f.fetch), /unavailable/);
    assert.deepEqual(f.counts(), { calls: 0, sends: 0 });
  }
});

test('wrong endpoint, method, repeated fetch or changed effective route cannot be hidden by a provider', async () => {
  const route = routes[0];
  for (const attempt of [
    async o => o.fetch('https://unapproved.example/endpoint', { method: 'POST' }),
    async o => o.fetch(route.url, { method: 'GET' }),
    async o => o.fetch('https://chatgpt.com/other', { method: 'POST' }),
    async o => o.fetch('not a URL', { method: 'POST' }),
    async o => o.fetch(route.url, { method: 'POST' }),
    async o => o.onPayload({}, { ...route, id: 'different', maxTokens: 16000 }),
  ]) {
    const f = setup(route, async (model, _context, options, reply) => {
      options.onPayload(payloadFor(route), model);
      await options.fetch(route.url, { method: 'POST' });
      try { await attempt(options); } catch { /* An untrusted provider cannot hide the violation. */ }
      return reply();
    });
    await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), /unverifiable/);
    assert.deepEqual(f.counts(), { calls: 1, sends: 1 });
  }
});

test('empty, foreign, truncated or unverified replies never escape', async () => {
  const route = routes[1];
  for (const patch of [{ provider: 'google-j' }, { model: 'other' }, { api: 'other' },
    { stopReason: 'length' }, { content: [] }, { content: [{ type: 'text', text: ' ' }] },
    { content: [{ type: 'text', text: 'x'.repeat(131073) }] }]) {
    const f = setup(route, async (model, _context, options, reply) => {
      options.onPayload(payloadFor(route), model);
      await options.fetch(route.url, { method: 'POST' });
      return reply(patch);
    });
    await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), /unverifiable/);
    assert.deepEqual(f.counts(), { calls: 1, sends: 1 });
  }
  const f = setup(route, async (_model, _context, _options, reply) => reply());
  await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), /unverifiable/);
  assert.deepEqual(f.counts(), { calls: 1, sends: 0 });
});

test('concurrent repeat, cancellation and oversized prompt do not start extra provider work', async () => {
  const route = routes[2];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const f = setup(route, async (model, _context, options, reply) => {
    await held;
    options.onPayload(payloadFor(route), model);
    await options.fetch(route.url, { method: 'POST' });
    return reply();
  });
  const ask = boundedCouncilConsultation(f.runtime, f.expected, f.fetch);
  const first = ask('fixture');
  await assert.rejects(ask('second'), /already consumed/);
  release();
  assert.equal(await first, answer);
  assert.deepEqual(f.counts(), { calls: 1, sends: 1 });
  for (const [text, signal] of [['x'.repeat(131073), undefined], ['fixture', AbortSignal.abort()]]) {
    const g = setup(route, async () => { throw new Error('must not run'); });
    await assert.rejects(boundedCouncilConsultation(g.runtime, g.expected, g.fetch)(text, signal));
    assert.deepEqual(g.counts(), { calls: 0, sends: 0 });
  }
});

test('provider errors are not returned with credential-like diagnostics', async () => {
  const route = routes[1];
  const f = setup(route, async () => { throw new Error('do-not-release-fixture'); });
  await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), error =>
    error.message === 'Council provider failed or returned unverifiable data.');
  assert.deepEqual(f.counts(), { calls: 1, sends: 0 });
});

test('tool calls and multiple candidates are refused in the native payload', async () => {
  for (const route of routes.slice(0, 3)) {
    for (const mutation of ['tools', 'candidates']) {
      const f = setup(route, async (model, _context, options, reply) => {
        const payload = payloadFor(route);
        if (mutation === 'tools') payload.tools = [{ type: 'function' }];
        else if (route.api === 'google-generative-ai') payload.config.candidateCount = 2;
        else payload.n = 2;
        options.onPayload(payload, model);
        await options.fetch(route.url, { method: 'POST' });
        return reply();
      });
      await assert.rejects(boundedCouncilConsultation(f.runtime, f.expected, f.fetch)('fixture'), /unverifiable/);
      assert.equal(f.counts().sends, 0);
    }
  }
});

test('credential queries and echoes are refused without releasing the secret', async () => {
  for (const route of routes.slice(0, 3)) {
    const query = setup(route, async (model, _context, options, reply) => {
      options.onPayload(payloadFor(route), model);
      await options.fetch(`${route.url}?key=fixture-secret`, { method: 'POST' });
      return reply();
    });
    await assert.rejects(boundedCouncilConsultation(query.runtime, query.expected, query.fetch)('fixture'), /unverifiable/);
    assert.equal(query.counts().sends, 0);
    const echo = setup(route, async (model, _context, options, reply) => {
      options.onPayload(payloadFor(route), model);
      await options.fetch(route.url, { method: 'POST', headers: { Authorization: 'Bearer fixture-credential' } });
      return reply({ content: [{ type: 'text', text: 'fixture-credential' }] });
    });
    await assert.rejects(boundedCouncilConsultation(echo.runtime, echo.expected, echo.fetch)('fixture'), error =>
      error.message === 'Council provider failed or returned unverifiable data.');
    assert.equal(echo.counts().sends, 1);
  }
});

test('request and init headers are both protected, as are Claude environment secrets', async () => {
  const route = routes[1];
  const requestHeader = setup(route, async (model, _context, options, reply) => {
    options.onPayload(payloadFor(route), model);
    const request = new Request(route.url, { method: 'POST', headers: { authorization: 'Bearer fixture-request-secret' } });
    await options.fetch(request, { method: 'POST', headers: { 'x-fixture': 'public' } });
    return reply({ content: [{ type: 'text', text: 'fixture-request-secret' }] });
  });
  await assert.rejects(boundedCouncilConsultation(requestHeader.runtime, requestHeader.expected, requestHeader.fetch)('fixture'), /unverifiable/);
  const claude = setup(routes[3], async (_model, _context, _options, reply) => reply({
    content: [{ type: 'text', text: 'fixture-claude-env-secret' }],
    diagnostics: [{ type: 'claude-code.turn-relay', details: { upstreamRequests: 1, blockedRequests: 0 } }],
  }));
  await assert.rejects(boundedCouncilConsultation(claude.runtime, claude.expected, claude.fetch,
    new Set(['fixture-claude-env-secret']))('fixture'), /unverifiable/);
});

test('provider refusal exposes only fixed diagnostic metadata', async () => {
  const route = routes[0];
  for (const status of [401, 429, 503]) {
    const fixture = setup(route, async (model, _context, options) => {
      await options.onPayload(payloadFor(route), model);
      await options.fetch(route.url, { method: 'POST' });
      throw new Error('fixture-private-provider-detail');
    });
    const consult = boundedCouncilConsultation(fixture.runtime, fixture.expected,
      async () => new Response('fixture-private-body', { status }));
    await assert.rejects(consult('fixture'), error => {
      assert.equal(councilFailureCode(error), status === 503 ? 'http-error' : `http-${status}`);
      assert.equal(error.message, 'Council provider failed or returned unverifiable data.');
      return true;
    });
  }
});
