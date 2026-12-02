// One provider/model and one generation request for a reviewed council stage.
// The host, not the model, supplies `expected` and selects the Pi ModelRuntime.
const LIMIT = 128 * 1024;
export const MAX_TOKENS = 15000;
export const TEMPERATURE = 0.2;
const TIMEOUT_MS = 120000;
const ROUTES = Object.freeze({
  'openai-codex-responses': { base: 'https://chatgpt.com/backend-api', path: '/backend-api/codex/responses' },
  'google-generative-ai': { base: 'https://generativelanguage.googleapis.com/v1beta', pathPrefix: '/v1beta/models/' },
  'openai-completions': { base: 'https://openrouter.ai/api/v1', path: '/api/v1/chat/completions' },
  'claude-code-stream-json': { base: 'process://claude-code' },
});

function sameModel(model, expected, route) {
  return model && model.provider === expected.provider && model.id === expected.id && model.api === expected.api &&
    typeof model.baseUrl === 'string' && model.baseUrl.replace(/\/+$/, '') === route.base &&
    Number.isFinite(model.maxTokens) && model.maxTokens >= MAX_TOKENS &&
    !(model.api === 'openai-codex-responses' && model.compat?.supportsMaxOutputTokens === false);
}

function validPayload(payload, expected) {
  if (!payload || typeof payload !== 'object' || payload.model !== expected.id) return false;
  const noTools = value => value === undefined || (Array.isArray(value) && value.length === 0);
  if (!noTools(payload.tools) || !noTools(payload.config?.tools) || payload.config?.toolConfig !== undefined ||
      (payload.n !== undefined && payload.n !== 1) ||
      (payload.config?.candidateCount !== undefined && payload.config.candidateCount !== 1) ||
      (expected.api === 'openai-codex-responses' && payload.store !== undefined && payload.store !== false)) return false;
  if (expected.api === 'google-generative-ai') {
    return payload.config?.maxOutputTokens === MAX_TOKENS && payload.config?.temperature === TEMPERATURE &&
      payload.config?.automaticContinuation === false;
  }
  if (expected.api === 'openai-codex-responses') {
    return payload.max_output_tokens === MAX_TOKENS && payload.temperature === TEMPERATURE && payload.stream === true;
  }
  if (expected.api === 'openai-completions') {
    const max = payload.max_tokens ?? payload.max_completion_tokens;
    return max === MAX_TOKENS && (payload.max_tokens === undefined || payload.max_tokens === MAX_TOKENS) &&
      (payload.max_completion_tokens === undefined || payload.max_completion_tokens === MAX_TOKENS) &&
      payload.temperature === TEMPERATURE && payload.stream === true;
  }
  return false;
}

/** One fresh, physical model consultation. Provider errors and headers never escape. */
export function boundedCouncilConsultation(runtime, expected, fetchImpl = globalThis.fetch, knownSecrets = new Set(), refusedWrites = () => 0) {
  if (!runtime || typeof runtime.getPhysicalModel !== 'function' || typeof runtime.completeSimple !== 'function' ||
      !expected || typeof expected.provider !== 'string' || !expected.provider ||
      typeof expected.id !== 'string' || !expected.id || typeof expected.api !== 'string') {
    throw new Error('Invalid council route.');
  }
  expected = Object.freeze({ provider: expected.provider, id: expected.id, api: expected.api });
  const route = ROUTES[expected.api];
  if (!route || typeof fetchImpl !== 'function' || !(knownSecrets instanceof Set)) throw new Error('Unapproved council API.');
  const model = runtime.getPhysicalModel(expected.provider, expected.id);
  if (!sameModel(model, expected, route)) throw new Error('Exact bounded council model unavailable.');
  // Pi account wrappers pass their base provider to onPayload, then relabel replies.
  const provider = runtime.getProvider?.(expected.provider);
  if ((typeof runtime.getProvider === 'function' && !provider) || (provider && (provider.id !== expected.provider ||
      (provider.accountOf !== undefined && (typeof provider.accountOf !== 'string' || !provider.accountOf))))) {
    throw new Error('Invalid council account.');
  }
  const payloadExpected = Object.freeze({ ...expected, provider: provider?.accountOf ?? expected.provider });
  const sameAccount = () => {
    if (typeof runtime.getProvider !== 'function') return true;
    const current = runtime.getProvider(expected.provider);
    return current?.id === expected.provider && (current.accountOf ?? current.id) === payloadExpected.provider;
  };
  let used = false;
  return async (question, signal) => {
    if (used) throw new Error('Council stage already consumed.');
    used = true;
    if (typeof question !== 'string' || !question.trim() || Buffer.byteLength(question) > LIMIT) {
      throw new Error('Invalid council prompt.');
    }
    let requests = 0, payloads = 0, violation = false;
    let failure = expected.api === 'claude-code-stream-json' ? 'claude-provider-or-relay' : 'provider-before-guarded-fetch';
    const writesBefore = refusedWrites();
    const secrets = knownSecrets;
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const permittedFetch = async (input, init = {}) => {
      let url;
      try { url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url); }
      catch { violation = true; throw new Error('Council provider request refused.'); }
      const rawMethod = init.method ?? (typeof input === 'object' && input !== null ? input.method : undefined) ?? 'GET';
      const pathMatches = route.path ? url.pathname === route.path :
        route.pathPrefix && url.pathname === `${route.pathPrefix}${expected.id}:streamGenerateContent`;
      const query = [...url.searchParams.entries()];
      const queryMatches = expected.api === 'google-generative-ai'
        ? query.length <= 1 && query.every(([key, value]) => key === 'alt' && value === 'sse')
        : !url.search;
      if (route.base.startsWith('process:') || url.origin !== new URL(route.base).origin || combined.aborted ||
          url.username || url.password || url.hash || !queryMatches || typeof rawMethod !== 'string' || rawMethod.toUpperCase() !== 'POST' ||
          !pathMatches || requests !== 0 || payloads !== 1 || violation) {
        violation = true;
        throw new Error('Council provider request refused.');
      }
      const headers = [input instanceof Request ? input.headers : undefined, init.headers];
      for (const source of headers) for (const [name, value] of new Headers(source)) {
        if (/(?:authorization|api.?key|token|secret|credential|account.?id)/i.test(name) && value) {
          secrets.add(value);
          const bearer = /^Bearer\s+(\S+)$/i.exec(value);
          if (bearer) secrets.add(bearer[1]);
        }
      }
      requests += 1;
      const requestSignal = init.signal ? AbortSignal.any([combined, init.signal]) : combined;
      failure = 'transport';
      const response = await fetchImpl(input, { ...init, signal: requestSignal, redirect: 'error' });
      failure = response?.ok === false
        ? ([400, 401, 403, 404, 429].includes(response.status) ? 'http-' + response.status : 'http-error')
        : 'response';
      return response;
    };
    try {
      combined.throwIfAborted();
      if (!sameModel(model, expected, route) || !sameAccount()) throw new Error('Council route changed.');
      const reply = await runtime.completeSimple(model, {
        systemPrompt: '', messages: [{ role: 'user', content: question, timestamp: Date.now() }],
      }, {
        signal: combined, maxTokens: MAX_TOKENS, temperature: TEMPERATURE, maxRetries: 0,
        transport: 'sse', timeoutMs: TIMEOUT_MS, cacheRetention: 'none', fetch: permittedFetch,
        onPayload: (payload, effectiveModel) => {
          payloads += 1;
          if (payloads !== 1 || !sameAccount() || !sameModel(effectiveModel, payloadExpected, route) || !validPayload(payload, expected)) {
            violation = true;
            throw new Error('Council route changed.');
          }
          return payload;
        },
      });
      if (violation || !sameAccount() || combined.aborted) throw new Error('Council request violated its route or budget.');
      if (!reply || reply.provider !== expected.provider || reply.model !== expected.id || reply.api !== expected.api ||
          reply.stopReason !== 'stop' || !Array.isArray(reply.content)) throw new Error('Unusable council answer.');
      if (expected.api === 'claude-code-stream-json') {
        const relay = reply.diagnostics?.find(d => d?.type === 'claude-code.turn-relay')?.details;
        if (!relay || relay.upstreamRequests !== 1 || relay.blockedRequests !== 0) throw new Error('Unverified council relay.');
      } else if (requests !== 1) throw new Error('Unverified council request count.');
      const text = reply.content.filter(part => part?.type === 'text' && typeof part.text === 'string')
        .map(part => part.text).join('');
      if (!text.trim() || Buffer.byteLength(text) > LIMIT || [...secrets].some(secret => text.includes(secret))) throw new Error('Invalid council answer.');
      return text;
    } catch {
      const error = new Error('Council provider failed or returned unverifiable data.');
      if (failure === 'provider-before-guarded-fetch' && refusedWrites() > writesBefore) failure = 'credential-write-refused';
      stageFailures.set(error, combined.aborted ? 'aborted' : violation ? 'guard-rejected' : failure);
      throw error;
    }
  };
}

const stageFailures = new WeakMap();
export const councilFailureCode = error => stageFailures.get(error);
