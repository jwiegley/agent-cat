#!/usr/bin/env node
// A stand-in for the engine. It asks a group of two questions, reads both
// replies, and ends with them. With the argument "fail" it exits early.
import { createInterface } from "node:readline";

const say = (event) => console.log(JSON.stringify(event));
const ask = (id, group, party, code, prompt) =>
  say({ event: "ask", id, group, attempt: 0, code, intent: "consult", party, model: null, mode: null, draw: 0, prompt, send: prompt });

if (process.argv[4] === "fail") {
  console.error("boom");
  process.exit(2);
}
say({ event: "note", text: "starting" });
ask(1, 1, { kind: "model", name: "a" }, "text", "first");
ask(2, 1, { kind: "person", name: "owner" }, "flag", "second");
const replies = new Map();
createInterface({ input: process.stdin }).on("line", (line) => {
  const reply = JSON.parse(line);
  replies.set(reply.id, reply.text);
  say({ event: "answer", id: reply.id, raw: reply.text, say: reply.text, value: reply.text });
  if (replies.size === 2) {
    say({ event: "done", result: `${replies.get(1)} ${replies.get(2)}` });
    process.exit(0);
  }
});
