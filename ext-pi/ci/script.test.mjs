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
    await until(finished);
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
    await until(finished);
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
  prompt("/wf chat fail");
  assert.match((await until(failed)).message, /model failed/);
  console.log("Pi: current conversation, prior history, repeated text, exact responses and failure passed.");
} finally {
  child.stdin.end();
  if (child.exitCode === null && child.signalCode === null) {
    const timer = setTimeout(() => child.kill(), 3000);
    await new Promise((resolve) => child.once("exit", resolve));
    clearTimeout(timer);
  }
  rmSync(dir, { recursive: true, force: true });
}
