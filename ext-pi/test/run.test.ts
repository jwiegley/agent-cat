import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { drive } from "../src/drive.ts";
import { type EngineEvent, newRun, reduce, steps } from "../src/run.ts";
import { detailLines, plain, report, widgetLines } from "../src/view.ts";

const ask = (id: number, extra: Partial<EngineEvent> = {}): EngineEvent => ({
  event: "ask", id, group: id, attempt: 0, code: "flag", intent: "consult",
  party: { kind: "model", name: "judge" }, model: null, mode: null, draw: 0, prompt: "Is it ready?", send: "Is it ready?\n\nReply with exactly yes or no.",
  ...extra,
});

test("the run is a fold of the events of the engine", () => {
  const run = newRun("demo", "", 0);
  reduce(run, { event: "note", text: "checking" }, 1);
  reduce(run, ask(1), 2);
  reduce(run, { event: "unreadable", id: 1, raw: "perhaps" }, 3);
  reduce(run, ask(1, { attempt: 1 }), 4);
  reduce(run, { event: "answer", id: 1, raw: "Yes.", say: "yes", value: true }, 5);
  reduce(run, { ...ask(2), event: "reuse", say: "yes", value: true }, 6);
  reduce(run, { event: "done", result: "ready" }, 7);

  const [first, second] = steps(run);
  assert.equal(steps(run).length, 2);
  assert.deepEqual([first!.state, first!.attempt, first!.unreadable, first!.say], ["done", 1, ["perhaps"], "yes"]);
  assert.equal(second!.state, "reused");
  assert.deepEqual([run.state, run.result], ["done", "ready"]);

  const detail = detailLines(first!, 7, plain).join("\n");
  for (const part of ["Is it ready?", "Reply with exactly yes or no.", "perhaps", "Yes.", "attempt 2"]) assert.ok(detail.includes(part), part);
  const widget = widgetLines(run, 7, 100, plain).join("\n");
  assert.ok(widget.includes("▶ demo done") && widget.includes("checking") && widget.includes("model judge"));
  assert.ok(report(run).includes("ready"));
});

test("a failure of the engine fails every step that still runs", () => {
  const run = newRun("demo", "", 0);
  reduce(run, ask(1), 1);
  reduce(run, { event: "failed", error: "step 1: no flag could be read" }, 2);
  assert.deepEqual([run.state, steps(run)[0]!.state], ["failed", "failed"]);
  assert.ok(widgetLines(run, 2, 100, plain).join("\n").includes("no flag could be read"));
});

const engine = fileURLToPath(new URL("./fake-engine.mjs", import.meta.url));

test("the driver answers each question of a group and ends with the result", async () => {
  const served: number[] = [];
  const driver = drive({
    engine, name: "demo", argument: "", cwd: process.cwd(),
    onChange: () => undefined,
    serve: async (step) => {
      served.push(step.id);
      return { text: step.party.kind === "person" ? "yes" : "hello" };
    },
  });
  const run = await driver.finished;
  assert.deepEqual(served, [1, 2]);
  assert.deepEqual([run.state, run.result, run.items.length], ["done", "hello yes", 3]);
});

test("the driver reports an engine that exits without a result", async () => {
  const driver = drive({ engine, name: "demo", argument: "fail", cwd: process.cwd(), onChange: () => undefined, serve: async () => ({ text: "" }) });
  const run = await driver.finished;
  assert.deepEqual([run.state, run.error], ["failed", "boom"]);
});
