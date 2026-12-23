// Faults at the host boundary complement the real Pi RPC scenarios.
import assert from "node:assert/strict";
import { live, nested } from "../src/live.ts";

const model = { provider: "test", id: "eligible" };
const ctx = { model, scopedModels: [{ model }], isIdle: () => true, hasPendingMessages: () => false };
const signal = new AbortController().signal;
const selection = { code: "selectModel", params: "test/eligible" };
let changes = 0;
const refusing = { async setModel() { changes++; return false; } };
await assert.rejects(live(refusing, ctx, { ...selection, params: "test/other" }, signal), /out of scope/);
await assert.rejects(live(refusing, { ...ctx, isIdle: () => false }, selection, signal), /busy/);
assert.equal(changes, 0);
await assert.rejects(live(refusing, ctx, selection, signal), /refused/);
assert.equal(changes, 1);

const turn = { code: "send", prompt: "exactly this", party: { kind: "live" } };
await assert.rejects(live({}, ctx, turn, signal), /correlated/);
await assert.rejects(nested({}, turn, signal), /Invalid nested/);
const owner = new AbortController();
let aborted = 0;
const completion = Promise.withResolvers();
const sending = live({ startTaskTurn(prompt, options) {
  assert.equal(prompt, turn.prompt);
  assert.equal(options.expandPromptTemplates, true);
  return { id: "owned", completed: completion.promise, async abort() { aborted++; } };
} }, ctx, turn, owner.signal);
owner.abort();
completion.resolve({ id: "owned", messages: [] });
await assert.rejects(sending, { name: "AbortError" });
assert.equal(aborted, 1);
await assert.rejects(live({ startTaskTurn() {
  return { id: "owned", completed: Promise.resolve({ id: "stale", messages: [] }) };
} }, ctx, turn, signal), /different turn/);
console.log("Live boundary: scope, refusal, capability separation, owned abort and stale replies passed.");
