// Host-configured one-shot Pi runtime for the agent-cat ACP adapter.
// This module performs no model request until the returned function is called.
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { realpath } from 'node:fs/promises';
import { boundedCouncilConsultation, MAX_TOKENS, TEMPERATURE } from './council-model.mjs';

const PI_PACKAGE = '/nix/store/48d9p4g4f2im3v7gpbxppgxdmynxwr2c-pi-1.7.0/lib/node_modules/@earendil-works/pi-coding-agent';
const CLAUDE_PROVIDER = '/nix/store/39vn27k3xisj62xn57f8vqzy2qmfc5lr-pi-claude-code-0.1.0/share/pi-packages/pi-claude-code/src/provider.ts';
const PROVIDER = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:+/-]*$/;
const APIS = new Set(['openai-codex-responses', 'google-generative-ai', 'openai-completions', 'claude-code-stream-json']);

export function containsCommand(value, isCommand) {
  if (typeof value === 'string') return isCommand(value);
  if (Array.isArray(value)) return value.some(item => containsCommand(item, isCommand));
  if (value && typeof value === 'object') return Object.values(value).some(item => containsCommand(item, isCommand));
  return false;
}

function knownCredentialValues() {
  const names = JSON.parse(process.env.AGENT_CAT_COUNCIL_SECRET_ENV_NAMES ?? '[]');
  if (!Array.isArray(names) || names.length > 16 || new Set(names).size !== names.length ||
      names.some(name => typeof name !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(name) ||
        ['PATH', 'HOME', 'CLAUDE_CONFIG_DIR'].includes(name) || /^(?:PI_|NODE_|AGENT_CAT_|WF_COUNCIL_|COUNCIL_TEST_)/.test(name) ||
        process.env[name] === undefined)) {
    throw new Error('Invalid council credential environment names.');
  }
  return new Set(names.map(name => process.env[name]).filter(value => typeof value === 'string' && value.length > 0));
}

function captureCredentialHeaders(secrets, headers) {
  for (const [name, raw] of Object.entries(headers ?? {})) {
    if (!/(?:authorization|api.?key|token|secret|credential|account.?id)/i.test(name)) continue;
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (typeof value !== 'string' || !value) continue;
      secrets.add(value);
      if (/^Bearer\s+/i.test(value)) secrets.add(value.replace(/^Bearer\s+/i, ''));
    }
  }
}

export function parseCouncilTarget(text) {
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'api,id,provider' ||
      typeof value.provider !== 'string' || value.provider.length > 192 || !PROVIDER.test(value.provider) ||
      typeof value.id !== 'string' || value.id.length > 192 || !MODEL.test(value.id) ||
      typeof value.api !== 'string' || !APIS.has(value.api)) throw new Error('Invalid host council target.');
  return Object.freeze({ provider: value.provider, id: value.id, api: value.api });
}

export async function createReadOnlyCouncilRuntime(codingAgent, piPackage, providers) {
  if (!Array.isArray(providers) || !providers.length || providers.some(p => typeof p !== 'string' || !PROVIDER.test(p))) {
    throw new Error('Invalid council provider list.');
  }
  if (!isAbsolute(piPackage ?? '') || await realpath(piPackage) !== PI_PACKAGE) throw new Error('Pinned Pi package required.');
  const agentDir = codingAgent.getAgentDir();
  if (!isAbsolute(agentDir)) throw new Error('Pi agent directory required.');
  const { ReadOnlyAuthStorage } = await import(pathToFileURL(join(piPackage, 'dist/core/auth-storage.js')).href);
  const { isCommandConfigValue } = await import(pathToFileURL(join(piPackage, 'dist/core/resolve-config-value.js')).href);
  let refusedModifications = 0;
  class CouncilAuthStorage extends ReadOnlyAuthStorage {
    async modify(...args) {
      refusedModifications++;
      return super.modify(...args);
    }
    async read(provider, options) {
      const credential = await super.read(provider, options);
      if (credential?.type === 'api_key' && typeof credential.key === 'string' && isCommandConfigValue(credential.key)) {
        throw new Error('Command credentials are not allowed in a council stage.');
      }
      return credential;
    }
  }
  const runtime = await codingAgent.ModelRuntime.create({
    modelsPath: join(agentDir, 'models.json'), credentials: new CouncilAuthStorage(join(agentDir, 'auth.json')),
    allowModelNetwork: false, refreshOnCreate: false,
  });
  // The pinned runtime exposes its parsed model config. Refuse command-valued
  // settings before availability checks or provider initialization can run them.
  if (!runtime.config || typeof runtime.config.getProvider !== 'function' || typeof runtime.config.getAccount !== 'function') {
    throw new Error('Pi model configuration unavailable.');
  }
  for (const provider of new Set(providers)) {
    const account = runtime.config.getAccount(provider);
    const providerConfig = runtime.config.getProvider(account?.accountOf ?? provider);
    if (containsCommand(account, isCommandConfigValue) || containsCommand(providerConfig, isCommandConfigValue)) {
      throw new Error('Command-valued council configuration is not allowed.');
    }
  }
  return { runtime, isCommandConfigValue, refusedWrites: () => refusedModifications };
}

export async function openCouncilTarget(codingAgent, expected, piPackage) {
  const secrets = knownCredentialValues();
  const { runtime, isCommandConfigValue, refusedWrites } = await createReadOnlyCouncilRuntime(codingAgent, piPackage, [expected.provider]);
  let restore = () => {};
  try {
    if (expected.api === 'claude-code-stream-json') {
      const configured = process.env.AGENT_CAT_COUNCIL_CLAUDE_PROVIDER;
      if (!configured || !isAbsolute(configured) || await realpath(configured) !== CLAUDE_PROVIDER) {
        throw new Error('Pinned Claude Code provider required.');
      }
      const requirePi = createRequire(join(piPackage, 'package.json'));
      const jiti = requirePi('jiti').createJiti(join(piPackage, 'dist/cli.js'), {
        fsCache: false,
        alias: {
          '@earendil-works/pi-coding-agent': join(piPackage, 'dist/index.js'),
          '@earendil-works/pi-ai/providers/all': join(piPackage, 'node_modules/@earendil-works/pi-ai/dist/providers/all.js'),
          '@earendil-works/pi-ai': join(piPackage, 'node_modules/@earendil-works/pi-ai/dist/index.js'),
        },
      });
      const { createCatalog } = await jiti.import(join(dirname(CLAUDE_PROVIDER), 'model-catalog.ts'));
      if (createCatalog().nativeModel(expected.id) !== expected.id) throw new Error('Claude native model alias refused.');
      const { createClaudeCodeProvider } = await jiti.import(CLAUDE_PROVIDER);
      const { TurnRelay } = await jiti.import(join(dirname(CLAUDE_PROVIDER), 'turn-relay.ts'));
      const beginTurn = TurnRelay.prototype.beginTurn;
      let turns = 0;
      // The pinned provider does not expose its native payload hook. Guard its
      // one-shot relay after transcript rewriting and before any upstream I/O.
      const guardedBeginTurn = function (onEvent, transform, betas) {
        if (turns++ !== 0 || typeof transform !== 'function' || typeof this.handle !== 'function') throw new Error('Council Claude turn refused.');
        const handle = this.handle;
        this.handle = function (request, response) {
          captureCredentialHeaders(secrets, request.headers);
          return handle.call(this, request, response);
        };
        return beginTurn.call(this, onEvent, body => {
          const rewritten = transform(body);
          const payload = JSON.parse(Buffer.from(rewritten).toString('utf8'));
          if (!payload || payload.model !== expected.id || payload.max_tokens !== MAX_TOKENS || payload.stream !== true ||
              (payload.tools !== undefined && (!Array.isArray(payload.tools) || payload.tools.length !== 0))) {
            throw new Error('Council Claude payload refused.');
          }
          // The pinned Claude adapter does not propagate SimpleStreamOptions.temperature.
          payload.temperature = TEMPERATURE;
          return Buffer.from(JSON.stringify(payload));
        }, betas);
      };
      TurnRelay.prototype.beginTurn = guardedBeginTurn;
      restore = () => { if (TurnRelay.prototype.beginTurn === guardedBeginTurn) TurnRelay.prototype.beginTurn = beginTurn; };
      // Pinned Pi starts an unawaited full refresh at the end of synchronous
      // native registration. A second refresh can cancel cache restoration for
      // this account. Narrow the registration request on this private instance
      // and wait for that same request instead of starting a competing one.
      const refresh = runtime.refresh;
      let pending;
      if (Object.hasOwn(runtime, 'refresh')) throw new Error('Unexpected Pi refresh contract.');
      runtime.refresh = options => {
        if (pending || options?.allowNetwork !== false || Object.keys(options).length !== 1) {
          throw new Error('Unexpected Pi registration refresh.');
        }
        pending = refresh.call(runtime, { allowNetwork: false, providers: [expected.provider] });
        return pending;
      };
      try {
        runtime.registerNativeProvider(createClaudeCodeProvider());
      } finally {
        delete runtime.refresh;
        if (pending) await pending;
      }
      if (!pending) throw new Error('Missing Pi registration refresh.');
    } else {
      await runtime.refresh({ allowNetwork: false, providers: [expected.provider] });
    }
    if (containsCommand(runtime.getPhysicalModel(expected.provider, expected.id)?.headers, isCommandConfigValue)) {
      throw new Error('Command-valued model headers are not allowed.');
    }
    return { consult: boundedCouncilConsultation(runtime, expected, globalThis.fetch, secrets, refusedWrites),
      close: async () => { try { await runtime.settleCredentialWrites(); } finally { restore(); } } };
  } catch (error) {
    restore();
    await runtime.settleCredentialWrites();
    throw error;
  }
}
