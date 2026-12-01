#!/usr/bin/env node
// Synthetic Claude executable. Never contacts anything except its private Pi relay.
import { appendFileSync } from 'node:fs';
import http from 'node:http';
import readline from 'node:readline';

const trace = value => appendFileSync(process.env.COUNCIL_TEST_TRACE, `${JSON.stringify(value)}\n`);
if (process.argv.slice(2).join(' ') === 'auth status') {
  console.log(JSON.stringify({ loggedIn: true, subscriptionType: 'fixture' }));
  process.exit(0);
}
const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
const model = value('--model');
const base = new URL(process.env.ANTHROPIC_BASE_URL);
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !/^\/turn\/[\w-]+$/.test(base.pathname)) {
  throw new Error('Not a private loopback relay');
}
trace({ kind: 'worker', pid: process.pid, model, maxTokens: process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,
  retries: process.env.CLAUDE_CODE_MAX_RETRIES, configDir: process.env.CLAUDE_CONFIG_DIR,
  maxTurns: value('--max-turns'), tools: value('--tools'), nonessential: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC });
let prompted = false;
for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const frame = JSON.parse(line);
  if (frame.shouldQuery === false || prompted) throw new Error('Unexpected extra frame');
  prompted = true;
  const body = JSON.stringify({ model: process.env.COUNCIL_TEST_CLAUDE_BAD === 'model' ? 'wrong-model' : model,
    max_tokens: Number(process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS) + (process.env.COUNCIL_TEST_CLAUDE_BAD === 'limit' ? 1 : 0),
    ...(process.env.COUNCIL_TEST_CLAUDE_BAD === 'tools' ? { tools: [{ name: 'fixture' }] } : {}),
    messages: [{ role: 'user', content: [{ type: 'text', text: 'synthetic fixture' }] }], stream: true });
  const post = () => new Promise((resolve, reject) => {
    const request = http.request(`${base.href}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer fixture-claude-header-secret' } }, response => {
      trace({ kind: 'relay-response', status: response.statusCode });
      response.resume();
      response.on('end', resolve);
    });
    request.on('error', error => { trace({ kind: 'worker-error', code: error.code }); reject(error); });
    request.end(body);
  });
  await post();
  if (process.env.COUNCIL_TEST_CLAUDE_REPEAT === '1') await post();
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false,
    num_turns: 1, user_message_uuids: [frame.uuid], usage: { input_tokens: 12, output_tokens: 9 } }));
}
