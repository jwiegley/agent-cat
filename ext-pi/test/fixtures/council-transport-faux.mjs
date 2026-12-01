// Loaded only by the deterministic ACP test. Never forwards network traffic.
import { appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
http.request = https.request = http.get = https.get = () => { throw new Error('Fixture denies raw network'); };
syncBuiltinESMExports();

let requests = 0;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin !== 'https://generativelanguage.googleapis.com' ||
      !url.pathname.endsWith(':streamGenerateContent') || options.method !== 'POST') {
    throw new Error('Fixture denied unexpected network target');
  }
  requests += 1;
  const headers = new Headers(options.headers ?? (input instanceof Request ? input.headers : undefined));
  const correctAccount = headers.get('x-goog-api-key') === 'fixture-not-a-key';
  appendFileSync(process.env.COUNCIL_TEST_TRACE, `${JSON.stringify({ request: requests, correctAccount })}\n`, { mode: 0o600 });
  if (!correctAccount) throw new Error('Wrong fixture account credential');
  if (requests !== 1) throw new Error('Fixture denied repeated request');
  if (process.env.COUNCIL_TEST_HOLD === '1') {
    await new Promise((_, reject) => {
      const abort = () => {
        appendFileSync(process.env.COUNCIL_TEST_TRACE, `${JSON.stringify({ cancelled: true })}\n`);
        reject(new Error('Fixture request cancelled'));
      };
      if (options.signal?.aborted) abort();
      else options.signal.addEventListener('abort', abort, { once: true });
    });
  }
  const text = JSON.stringify(process.env.COUNCIL_TEST_CASE ? JSON.parse(readFileSync(process.env.COUNCIL_TEST_CASE, 'utf8')).reply :
    { position: 'Use elapsed_ms.', reasons: ['Numeric.'], caveats: [] });
  const event = { candidates: [{ index: 0, content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 8, totalTokenCount: 13 } };
  return new Response(`data: ${JSON.stringify(event)}\n\n`, {
    status: 200, headers: { 'content-type': 'text/event-stream' },
  });
};
globalThis.WebSocket = class FixtureDeniesWebSocket {
  constructor() { throw new Error('Fixture denies WebSocket'); }
};
