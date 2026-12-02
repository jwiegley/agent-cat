// Divert the pinned Claude relay's sole HTTPS target to a private loopback fixture.
// Refuse every other fetch, WebSocket and HTTPS request. Trace structural metadata only.
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import { appendFileSync } from 'node:fs';

const trace = value => appendFileSync(process.env.COUNCIL_TEST_TRACE, `${JSON.stringify(value)}\n`);
let upstreamRequests = 0;
if (process.env.COUNCIL_TEST_TRACE_ADAPTER === '1') trace({ kind: 'adapter', pid: process.pid });
const server = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const part of request) chunks.push(part);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  upstreamRequests += 1;
  trace({ kind: 'upstream', request: upstreamRequests, method: request.method, path: request.url,
    model: body.model, maxTokens: body.max_tokens, temperature: body.temperature, stream: body.stream });
  if (process.env.COUNCIL_TEST_CLAUDE_HOLD === '1') {
    response.once('close', () => trace({ kind: 'upstream-cancelled' }));
    return;
  }
  if (upstreamRequests !== 1 || request.method !== 'POST' || request.url !== '/v1/messages') {
    response.writeHead(400).end();
    return;
  }
  const position = process.env.COUNCIL_TEST_CLAUDE_ECHO === 'header' ? 'fixture-claude-header-secret' :
    process.env.COUNCIL_TEST_CLAUDE_ECHO === 'env' ? process.env.FAKE_CREDENTIAL : 'Use elapsed_ms.';
  const content = JSON.stringify({ position, reasons: ['Numeric.'], caveats: [] });
  const split = content.indexOf('fixture-') + 'fixture-'.length;
  const textPieces = process.env.COUNCIL_TEST_CLAUDE_ECHO ? [content.slice(0, split), content.slice(split)] : [content];
  const events = [
    { type: 'message_start', message: { id: 'fixture-message', type: 'message', role: 'assistant',
      model: body.model, content: [], stop_reason: null, usage: { input_tokens: 12, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...textPieces.map(text => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } },
    { type: 'message_stop' },
  ];
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
server.unref();
https.request = (options, callback) => {
  trace({ kind: 'https-attempt', hostname: options.hostname, protocol: options.protocol, path: options.path });
  if (options.hostname !== 'api.anthropic.com' || options.protocol !== 'https:' || options.path !== '/v1/messages') {
    throw new Error('Unexpected external HTTPS request');
  }
  return http.request({ ...options, protocol: 'http:', hostname: '127.0.0.1', port: server.address().port }, callback);
};
syncBuiltinESMExports();
globalThis.fetch = async () => { throw new Error('External fetch forbidden'); };
globalThis.WebSocket = class { constructor() { throw new Error('WebSocket forbidden'); } };
if (process.env.COUNCIL_TEST_REFRESH_TRACE) {
  const { ModelRuntime } = await import(process.env.PI_PACKAGE_DIR + '/dist/core/model-runtime.js');
  const refresh = ModelRuntime.prototype.refresh;
  ModelRuntime.prototype.refresh = async function (options) {
    const selected = options?.allowNetwork === false && options.providers?.length === 1 &&
      options.providers[0] === 'claude-code-p';
    appendFileSync(process.env.COUNCIL_TEST_REFRESH_TRACE, selected ? 'selected:start\n' : 'unexpected:start\n');
    const result = await refresh.call(this, options);
    appendFileSync(process.env.COUNCIL_TEST_REFRESH_TRACE, selected ? 'selected:end\n' : 'unexpected:end\n');
    return result;
  };
}
