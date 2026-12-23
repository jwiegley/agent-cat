// Run the paired extension and engine inside Pi, not a mock ExtensionAPI.
// The provider fixture makes responses and failures reproducible offline.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const out = process.argv[2];
assert.ok(out && process.env.PI_PACKAGE_DIR, "Pass the paired Nix output and set PI_PACKAGE_DIR");
const dir = mkdtempSync(join(tmpdir(), "agent-cat-pi-"));
writeFileSync(join(dir, "sample.txt"), "first\nsecond\nthird\nfourth\nfifth\nsixth");
writeFileSync(join(dir, "blocked.txt"), "must not reach model");
const env = { ...process.env, PI_CODING_AGENT_DIR: dir, AGENT_CAT_TOOLS: "1" };
delete env.AGENT_CAT;
const child = spawn(process.execPath, [join(env.PI_PACKAGE_DIR, "dist/cli.js"),
  "--mode", "rpc", "--no-session", "--no-extensions", "-e", join(out, "ext-pi/src/index.ts"),
  "-e", fileURLToPath(new URL("script-provider.ts", import.meta.url)), "--provider", "faux", "--model", "one", "--models", "faux/one,faux/two"],
  { cwd: dir, env, stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
const prompt = (message) => send({ type: "prompt", message });
const text = (m) => m.content.filter((c) => c.type === "text").map((c) => c.text).join("");
const messages = [];
async function until(test, dialogs = []) {
  const timer = setTimeout(() => child.kill(), 20000);
  try {
    for (;;) {
      const line = await lines.next();
      assert.ok(!line.done, `Pi stopped before ${test}`);
      const event = JSON.parse(line.value);
      if (event.type === "response") assert.ok(event.success, event.error);
      if (event.type === "message_end") messages.push(event.message);
      if (event.type === "extension_ui_request" && ["select", "editor"].includes(event.method)) {
        const answer = dialogs.shift();
        assert.ok(answer !== undefined, `unexpected question: ${event.title}`);
        if (typeof answer === "function") {
          answer(event);
          continue;
        }
        const value = typeof answer === "number" ? event.options[answer] : answer;
        assert.notEqual(value, undefined);
        send({ type: "extension_ui_response", id: event.id, ...(value === null ? { cancelled: true } : { value }) });
      }
      if (test(event)) {
        assert.deepEqual(dialogs, []);
        return event;
      }
      if (event.method === "notify" && event.notifyType === "error") assert.fail(event.message);
    }
  } finally { clearTimeout(timer); }
}
const finished = (e) => e.method === "setStatus" && e.statusKey === "agent-cat" && !e.statusText;
const settled = (e) => e.type === "agent_settled";
const failed = (e) => e.method === "notify" && e.notifyType === "error";
try {
  const body = "same  words\nsecond line";
  prompt(body);
  await until(settled);
  for (const n of [2, 3]) {
    prompt(`/wf chat ${body}`);
    await until(finished, [1]);
    assert.equal(text(messages.at(-2)), body);
    assert.equal(text(messages.at(-1)), `one:${n}:${body}`);
  }
  send({ type: "get_messages" });
  const branch = (await until((e) => e.command === "get_messages")).data.messages;
  assert.deepEqual(branch.filter((m) => m.role !== "system").map((m) => m.role),
    ["user", "assistant", "user", "assistant", "user", "assistant"]);
  for (const path of ["sample.txt", "blocked.txt"]) {
    prompt(`/wf chat excerpt ${path}`);
    const nested = await until((e) => e.type === "tool_execution_end" && e.toolName === "read");
    assert.ok(nested.parentToolCallId);
    await until(finished, [1]);
    const result = messages.at(-2);
    assert.equal(result.role, "toolResult");
    assert.equal(result.toolName, "wf_excerpt");
    assert.equal(result.isError, path === "blocked.txt");
    if (result.isError) assert.doesNotMatch(text(result), /must not reach model/);
    else {
      assert.match(text(result), /first[\s\S]*fifth/);
      assert.doesNotMatch(text(result), /sixth/);
    }
  }
  const turns = () => messages.filter((m) => m.role === "user").map(text);
  const start = turns().length;
  prompt("/wf chat first turn");
  await until(finished, [0, "second line\nmore detail", 0, "third turn", 1]);
  assert.deepEqual(turns().slice(start), ["first turn", "second line\nmore detail", "third turn"]);
  assert.match(text(messages.at(-1)), new RegExp(`^one:${start + 3}:third turn$`));
  const after = turns().length;
  prompt("/wf chat cancellation test");
  assert.match((await until(failed, [0, null])).message, /cancelled/);
  assert.deepEqual(turns().slice(after), ["cancellation test"]);
  const before = turns().length;
  prompt("/wf route no change");
  await until(finished, [1]);
  assert.equal(turns().length, before);
  prompt("/wf route cancelled");
  assert.match((await until(failed, [null])).message, /cancelled/);
  assert.equal(turns().length, before);
  prompt("/wf route change model");
  await until(finished, [0]);
  assert.equal(text(messages.at(-1)), `two:${before + 1}:change model`);
  prompt("/wf workshop first draft");
  await until(finished, [0, 2, 3, 0, "one line\nanother line"]);
  assert.equal(turns().length, before + 3, "isolated questions absent from active transcript");
  const revision = turns().at(-1);
  assert.ok(revision.includes("one line\nanother line"));
  for (const topic of ["accuracy", "scope"]) {
    assert.ok(revision.includes(`two:1:Review this draft for ${topic}`), revision);
  }
  assert.ok(revision.includes(`two:${before + 2}:first draft`), "Haskell passed the actual reply to reviewers");
  prompt("/wf goal stop early");
  await until(finished, [0]);
  assert.equal(turns().length, before + 4);
  prompt("/wf goal use the bound");
  await until(finished, [1, 1, 1, (dialog) => {
    assert.deepEqual(dialog.options, ["1. Stop"], "the fourth action cannot be authorized");
    send({ type: "extension_ui_response", id: dialog.id, value: dialog.options[0] });
  }]);
  assert.equal(turns().length, before + 8);
  prompt("/wf chat fail");
  assert.match((await until(failed)).message, /model failed/);
  prompt("/wf chat consumed");
  assert.match((await until(failed)).message, /without an assistant reply/);
  prompt("/wf chat interrupt");
  await until((e) => e.type === "message_start" && e.message.role === "user");
  send({ type: "abort" });
  assert.match((await until(failed)).message, /aborted|without an assistant reply/i);
  prompt("/wf chat recovered");
  await until(finished, [1]);
  assert.match(text(messages.at(-1)), /:recovered$/);

  // Replace the session with a native question outstanding. A late approval
  // must not start a turn in either the retired session or its successor.
  let stale;
  prompt("/wf route obsolete");
  await until((e) => e.command === "new_session", [(dialog) => {
    stale = dialog;
    send({ type: "new_session" });
  }]);
  send({ type: "extension_ui_response", id: stale.id, value: stale.options[0] });
  prompt("/wf chat replacement");
  await until(finished, [1]);
  assert.match(text(messages.at(-1)), /:1:replacement$/);
  assert.ok(!turns().includes("obsolete"));
  console.log("Pi: transcript, dialogs, routing, checked tools, isolated reviews, goal bounds, failure, abort and replacement passed.");
} finally {
  child.stdin.end();
  if (child.exitCode === null && child.signalCode === null) {
    const timer = setTimeout(() => child.kill(), 3000);
    await new Promise((resolve) => child.once("exit", resolve));
    clearTimeout(timer);
  }
  rmSync(dir, { recursive: true, force: true });
}
