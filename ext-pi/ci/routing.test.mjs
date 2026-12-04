// Exercise the routed host with synthetic Pi streams. No provider is contacted.
import assert from "node:assert/strict";
import { RoutedRun } from "../src/routing.ts";

const ref = "fixture/model";
const secret = "SYNTHETIC-PROVIDER-SECRET";
const model = { provider: "fixture", id: "model", contextWindow: 100000 };
const snapshot = () => ({ scope: "personal", tiers: { low: [], medium: [ref], high: [], super: [ref] } });
const error = (text) => ({ stopReason: "error", errorMessage: text, content: [] });
const success = { stopReason: "stop", content: [{ type: "text", text: "complete" }] };
const base = { provider: model.provider, model: model.id, usage: { totalTokens: 3, cost: { total: 0 } } };

let effectiveSettings;
function settings(retry) {
  effectiveSettings = { retry };
}
const enabled = { enabled: true, maxRetries: 2, baseDelayMs: 0, maxAgentDelayMs: 0 };
settings(enabled);

function scenario(responses, { mode = null, thinking = "high", change = () => {}, read, abort } = {}) {
  const calls = [];
  let current = snapshot();
  const ctx = {
    thinkingLevel: thinking,
    modelRegistry: {
      find: (provider, id) => provider === model.provider && id === model.id ? model : undefined,
      streamSimple: (selected, context, options) => {
        calls.push({ selected, context, options });
        const response = responses[Math.min(calls.length - 1, responses.length - 1)];
        return {
          async *[Symbol.asyncIterator]() {
            if (response.status !== undefined) await options.onResponse({ status: response.status, headers: { authorization: secret } }, selected);
            yield { type: "text_delta", delta: calls.length === 1 ? "partial" : "complete" };
          },
          result: async () => ({ ...base, ...response }),
        };
      },
    },
  };
  const run = new RoutedRun(ctx, () => read ? read(current) : current, () => effectiveSettings);
  run.bind("medium");
  const step = { model: ref, tier: "medium", party: { kind: "model" }, mode, send: "question", stream: "", activity: [] };
  const controller = abort ?? new AbortController();
  const serve = () => run.serve(step, controller.signal, () => change({ step, calls, setSnapshot: (value) => { current = value; }, controller }));
  return { calls, step, serve };
}

{
  const test = scenario([error(`HTTP 503 temporarily unavailable ${secret}`), success]);
  assert.deepEqual(await test.serve(), { text: "complete" });
  assert.equal(test.calls.length, 2);
  assert(test.calls.every(({ selected, options, context }) => selected === model && options.reasoning === "high" && options.maxRetries === 0 && context.messages.length === 1));
  assert.equal(test.step.stream, "complete");
  assert.equal(test.step.tokens, 6);
  assert.equal(test.step.cost, 0);
  assert.deepEqual(test.step.activity, ["provider temporarily unavailable; retry 1/2"]);
  assert(!JSON.stringify(test.step).includes(secret));
}
{
  const test = scenario([error(`HTTP 401 unauthorized ${secret}`)]);
  const reply = await test.serve();
  assert.equal(test.calls.length, 1);
  assert.equal(reply.error, `${ref}: provider could not complete the request; details withheld`);
  assert(!JSON.stringify(reply).includes(secret));
}
{
  const test = scenario([{ ...error(`HTTP 402 payment required; try your request again ${secret}`), status: 402 }]);
  const reply = await test.serve();
  assert.equal(test.calls.length, 1);
  assert.equal(reply.error, `${ref}: provider payment required (HTTP 402); check its billing and prepaid credits`);
  assert(!JSON.stringify(reply).includes(secret));
}
{
  const test = scenario([{ ...error(`HTTP 403 forbidden ${secret}`), status: 403 }]);
  const reply = await test.serve();
  assert.equal(test.calls.length, 1);
  assert.equal(reply.error, `${ref}: provider could not complete the request (HTTP 403); details withheld`);
  assert(!JSON.stringify(reply).includes(secret));
}
{
  const test = scenario([error(`HTTP 503 temporarily unavailable ${secret}`)]);
  const reply = await test.serve();
  assert.equal(test.calls.length, 3);
  assert.equal(reply.error, `${ref}: provider remained temporarily unavailable after Pi retries`);
  assert(!JSON.stringify(reply).includes(secret));
}
{
  settings({ enabled: false, maxRetries: 2, baseDelayMs: 0 });
  const test = scenario([error("HTTP 503 temporarily unavailable"), success]);
  assert.equal((await test.serve()).error, `${ref}: provider temporarily unavailable; Pi retries are disabled`);
  assert.equal(test.calls.length, 1);
  settings(enabled);
}
{
  const test = scenario([error("HTTP 503 temporarily unavailable"), success], {
    change: ({ step, setSnapshot }) => {
      if (step.activity.length) setSnapshot({ ...snapshot(), scope: "work" });
    },
  });
  assert.equal((await test.serve()).error, `${ref}: scope changed from personal to work`);
  assert.equal(test.calls.length, 1);
}
{
  const test = scenario([error("HTTP 503 temporarily unavailable"), success], {
    change: ({ step, setSnapshot }) => {
      if (step.activity.length) setSnapshot({ ...snapshot(), tiers: { ...snapshot().tiers, medium: [] } });
    },
  });
  assert.equal((await test.serve()).error, `${ref}: no longer eligible in the assigned medium tier`);
  assert.equal(test.calls.length, 1);
}
{
  settings({ enabled: true, maxRetries: 2, baseDelayMs: 10000, maxAgentDelayMs: 10000 });
  const controller = new AbortController();
  const test = scenario([error("HTTP 503 temporarily unavailable"), success], {
    abort: controller,
    change: ({ step }) => { if (step.activity.length) controller.abort(); },
  });
  assert.equal((await test.serve()).error, `${ref}: stopped`);
  assert.equal(test.calls.length, 1);
  settings(enabled);
}
{
  const test = scenario([{ ...success, provider: "another-provider" }]);
  assert.equal((await test.serve()).error, `${ref}: reply did not come from the selected model`);
  assert.equal(test.calls.length, 1);
}
{
  const test = scenario([error("This model's maximum context length is 200 tokens")]);
  assert.equal((await test.serve()).error, `${ref}: request exceeds the model context window`);
  assert.equal(test.calls.length, 1);
}
{
  const controller = new AbortController();
  controller.abort();
  const test = scenario([success], { abort: controller });
  assert.equal((await test.serve()).error, `${ref}: stopped`);
  assert.equal(test.calls.length, 0);
}
{
  const test = scenario([error("HTTP 503 temporarily unavailable"), success], {
    change: ({ step, setSnapshot }) => {
      if (step.activity.length) setSnapshot({ ...snapshot(), tiers: { ...snapshot().tiers, super: [] } });
    },
  });
  test.step.tier = "super";
  assert.equal((await test.serve()).error, `${ref}: no longer eligible in the assigned super tier`);
  assert.equal(test.calls.length, 1);
}
{
  const test = scenario([{ stopReason: "length", content: [] }]);
  assert.equal((await test.serve()).error, `${ref}: provider reached the output limit before completing`);
  assert.equal(test.calls.length, 1);
}
for (const [mode, expected] of [["off", undefined], ["medium", "medium"], [null, "high"]]) {
  const test = scenario([success], { mode });
  assert.deepEqual(await test.serve(), { text: "complete" });
  assert.equal(test.calls[0].options.reasoning, expected);
}
console.log("Routed consult: configured retries, exact-model and scope checks, cancellation, reasoning, and safe errors passed.");
