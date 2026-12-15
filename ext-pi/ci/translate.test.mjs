// Run the registered Pi command against the packaged engine and real stage
// commands. Only the Pi UI and provider stream are fixtures.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

assert(process.argv[2], "pass the path to the Nix-built agent-cat executable");
process.env.AGENT_CAT = resolve(process.argv[2]);
const { default: extension } = await import("../src/index.ts");
const model = { provider: "fixture", id: "translator" };
const cwd = await mkdtemp(join(tmpdir(), "agent-cat-translate-"));
const arabic = "يا أهل العالم، اسلكوا سبيل العدل.";
const persian = "ای دوست، در راه عدل گام بردار.";
const english = "The friends gathered together at dawn to discuss how they could assist the children of the village and offer their families a place in which to pray.";
const fa = "دوستان سحرگاه گرد هم آمدند تا دربارۀ یاری به کودکان روستا و فراهم کردن محلّی برای دعای خانواده‌ها مشورت کنند.";
const en = "Walk in the path of justice.";

async function run(argument, { language, target, fragment = false, fault } = {}) {
  let handler;
  const calls = [];
  const messages = [];
  const problems = [];
  const done = Promise.withResolvers();
  const timer = setTimeout(() => done.reject(new Error("translation timed out")), 60000);
  const sourceEnglish = language === "English";
  function answer(name, question) {
    const data = JSON.parse(question.split("\n\nReply with the text itself")[0].split("\n\nThe previous reply")[0].split("\n").at(-1));
    if (name === "brief") {
      if (sourceEnglish) {
        assert.equal(Object.keys(data.referenceLetters).length, 4);
        assert.equal(data.fullGlossary.length, 50);
        assert.equal(data.standing.length, 50);
        return { register: "formal", audience: "friends", purpose: "report", terms: [], conflicts: [] };
      }
      assert.equal(data.fullGlossary.length, 43);
      assert.deepEqual(data.terminologyTemplate, data.termCandidates.map(({ term, unitIds }) => ({
        term, applications: unitIds.map(unitId => ({ unitId, applies: null, reason: "" })),
      })));
      const terminology = data.terminologyTemplate;
      for (const { term, applications } of terminology) {
        for (const app of applications) {
          app.applies = true;
          app.reason = `present: ${term}/${app.unitId}`;
        }
      }
      if (fault === "reordered") {
        assert.deepEqual(terminology.map(t => t.term), [8, 39, 42]);
        terminology.reverse();
        terminology[0].applications.reverse();
      }
      if (fault === "recover" && calls.length === 1) terminology.pop();
      if (fault === "recover" && calls.length === 2) assert.match(question, /missing term: 42/);
      if (fault === "missing") terminology.pop();
      if (fault === "duplicate") terminology.push(terminology[0]);
      if (fault === "unknown") terminology[0].term = 999;
      if (fault === "boolean") terminology[0].term = true;
      if (fault === "waived") terminology[0].applications[0].applies = false;
      const applications = terminology.at(-1)?.applications;
      if (fault === "missing-unit") applications.pop();
      if (fault === "unknown-unit") applications[0].unitId = "p00000.s001";
      if (fault === "duplicate-unit") applications.push(applications[0]);
      if (fault === "bad-applies") applications[0].applies = "true";
      return {
        sourceReadings: data.units.map(({ id }) => ({ id, meaning: "The sense of the passage." })),
        languages: data.units.map(({ id }) => ({ id, language })),
        terminology,
        sentenceFragment: fragment, fragmentReason: fragment ? "vocative" : "",
      };
    }
    if (name === "draft") {
      assert(question.includes(sourceEnglish ? "World Centre" : "Shoghi Effendi"));
      if (fault === "reordered" || fault === "recover") {
        assert.deepEqual(data.brief.terminology.map(t => t.term), [8, 39, 42]);
        assert.deepEqual(data.brief.terminology[2].applications.map(a => [a.unitId, a.reason]), [
          ["p00001.s001", "present: 42/p00001.s001"], ["p00002.s001", "present: 42/p00002.s001"],
        ]);
      }
      return { units: data.units.map(({ id }) => ({ id, text: fragment ? target : sourceEnglish ? "پیش‌نویس" : "Draft: justice." })) };
    }
    if (name.startsWith("back-")) {
      assert.deepEqual(Object.keys(data).sort(), sourceEnglish ? ["candidate"] : ["candidate", "languages"]);
      assert(!question.includes(sourceEnglish ? english : language === "Arabic" ? arabic : persian));
      return { units: data.candidate.map(({ id }) => ({ id, text: sourceEnglish ? "Back translation" : "عدل" })) };
    }
    if (name.startsWith("review-")) {
      const first = name.startsWith("review-one-");
      if (!first) {
        assert.equal(data.previousReview.status, "reviewed");
        assert(data.previousDecisions);
      }
      if (fault === "malformed") return { status: "incomplete" };
      const scores = Object.fromEntries([...question.matchAll(/(\w+):integer 1\.\.10/g)].map(([, k]) => [k, 8]));
      const issues = first && data.backTranslation ? data.candidate.map(({ id, text }) => ({
        unitId: id, current: text, suggested: target, reason: "restore meaning", severity: fault === "critical" ? "critical" : "major",
      })) : [];
      return { status: "reviewed", issues, scores, strengths: [], summary: "Checked." };
    }
    if (name.startsWith("synthesis-")) {
      const attempt = calls.filter(call => call === name).length;
      if (fault === "synthesis-recover" && name === "synthesis-one" && attempt === 2) {
        assert.match(question, /translation units missing id: p00002\.s001/);
      }
      const issues = Object.values(data.reviews).flatMap(review => review.issues);
      const units = fault === "critical" ? data.candidate : data.candidate.map(({ id }) => ({ id, text: target }));
      return {
        units: fault === "coverage" ? units.slice(1)
          : fault === "synthesis-recover" && attempt === 1 ? units.slice(0, 1)
          : fault === "synthesis-reordered" ? [...units].reverse() : units,
        decisions: issues.map(({ id }) => ({ issueId: id, action: fault === "critical" ? "reject" : "accept", reason: "source evidence" })),
        notes: [],
      };
    }
    assert.equal(name, "verify");
    return { edits: [] };
  }
  extension({
    registerCommand(name, command) { if (name === "wf") handler = command.handler; },
    on() {}, getSettings: () => ({ retry: { enabled: false } }),
    sendMessage(message, options) { messages.push({ message, options }); done.resolve(); },
  });
  const ctx = {
    model, cwd, thinkingLevel: "low",
    ui: { theme: { fg: (_, text) => text, bold: text => text }, setStatus() {},
      setWidget(_, lines) { if (lines?.some(line => line.includes("Draft:"))) problems.push("draft in widget"); },
      notify(message) { done.reject(new Error(message)); } },
    modelRegistry: { streamSimple(selected, context) {
      try {
        assert.equal(selected, model);
        assert.deepEqual(Object.keys(context), ["messages"]);
        assert.equal(context.messages.length, 1);
        const prompt = context.messages[0].content;
        const name = prompt.match(/^Translation: (\S+)/)[1];
        calls.push(name);
        const text = JSON.stringify(answer(name, prompt));
        return {
          async *[Symbol.asyncIterator]() { yield { type: "text_delta", delta: text }; },
          async result() { return { provider: model.provider, model: model.id, content: [{ type: "text", text }],
            stopReason: fault === "length" ? "length" : "stop", usage: { totalTokens: 1, cost: { total: 0 } } }; },
        };
      } catch (error) { problems.push(String(error)); throw error; }
    } },
  };
  try {
    await handler(`translate ${argument}`, ctx);
    await done.promise;
    assert.deepEqual(problems, []);
    assert.equal(messages.length, 1);
    const [{ message, options }] = messages;
    assert.equal(message.customType, "agent-cat-result");
    assert.equal(message.display, true);
    assert.equal(options.triggerTurn, false);
    assert(!message.content.includes("Draft:"));
    return { calls, content: message.content };
  } finally { clearTimeout(timer); }
}

try {
  // Source order differs from glossary order. The last term spans both units.
  const rich = "عدل و روح را به یاد آورید.\n\nعدل و ملکوت را به یاد آورید.";
  const richTarget = "Remember justice, the spirit and the Kingdom.";
  for (const fault of ["reordered", "recover"]) {
    const { calls, content } = await run(rich, { language: "Persian", target: richTarget, fault });
    assert(content.endsWith(`${richTarget}\n\n${richTarget}`), content);
    assert.equal(calls.filter(name => name === "brief").length, fault === "recover" ? 2 : 1);
    assert.equal(calls.at(-1), "verify");
  }
  for (const [fault, reason] of [
    ["missing", "missing term: 42"], ["duplicate", "duplicate term 8"], ["unknown", "unknown term"],
    ["boolean", "term must be int"], ["waived", "mandatory term cannot be waived"],
    ["missing-unit", "missing unitId: p00002.s001"], ["duplicate-unit", "duplicate unitId"],
    ["unknown-unit", "unknown unitId"], ["bad-applies", "must be a boolean"],
  ]) {
    const { calls, content } = await run(rich, { language: "Persian", target: richTarget, fault });
    assert.deepEqual(calls, ["brief", "brief"], fault);
    assert.match(content, /translate\*\* failed/);
    assert(content.includes(reason), content);
    assert(!content.includes(richTarget));
  }
  // A synthesis may list units in any order, and one incomplete reply is
  // corrected rather than ending the run.
  for (const fault of ["synthesis-reordered", "synthesis-recover"]) {
    const { calls, content } = await run(rich, { language: "Persian", target: richTarget, fault });
    assert(content.endsWith(`${richTarget}\n\n${richTarget}`), content);
    assert.equal(calls.filter(name => name === "synthesis-one").length, fault === "synthesis-recover" ? 2 : 1);
    assert.equal(calls.at(-1), "verify");
  }
  const filename = "Arabic source.txt";
  await writeFile(join(cwd, filename), "\ufeff" + arabic);
  for (const [input, language, target, expected] of [
    [filename, "Arabic", en, en],
    [persian + "\n\n" + persian, "Persian", en, `${en}\n\n${en}`],
    [english, "English", fa, fa],
  ]) {
    const { calls, content } = await run(input, { language, target });
    assert.match(content, /translate\*\* done/);
    assert.equal(content.split("\n\n").slice(1).join("\n\n"), expected);
    assert.equal(calls.length, 19);
    for (const n of ["one", "two"]) {
      assert.equal(calls.filter(name => name.startsWith(`review-${n}-`)).length, 6);
      assert(calls.includes(`back-${n}`) && calls.includes(`synthesis-${n}`));
    }
  }
  assert.equal(await readFile(join(cwd, filename), "utf8"), "\ufeff" + arabic);
  const long = await run(`${persian.repeat(400).replaceAll(".", ". ")}\n\n${persian}`, { language: "Persian", target: en });
  assert.match(long.content, /translate\*\* done/);
  assert.equal(long.calls.filter(name => name === "verify").length, 2);
  assert(long.content.endsWith(`${en} ${en}\n\n${en}`));
  const phrase = await run("ای دوست", { language: "Persian", target: "O friend!", fragment: true });
  assert.deepEqual(phrase.calls, ["brief", "draft", "verify"]);
  assert.match(phrase.content, /O friend!.*review was skipped/s);
  const short = await run("Study circle coordinator", { language: "English", target: "هماهنگ‌کننده حلقه مطالعه" });
  assert.match(short.content, /fidelity review only/);
  assert.equal(short.calls.filter(name => name.includes("fidelity")).length, 2);
  await writeFile(join(cwd, "invalid.txt"), Buffer.from([0xff]));
  for (const input of ["", "./missing.txt", "invalid.txt", "--file .", "--to ar hello", "1234"]) {
    const result = await run(input);
    assert.match(result.content, /translate\*\* failed/);
    assert.deepEqual(result.calls, []);
  }
  for (const [fault, expected] of [["malformed", /review must have/], ["length", /output limit/], ["coverage", /translation units missing id/], ["critical", /unresolved critical/], ["term", /mandatory rendering/]]) {
    const { calls, content } = await run(arabic, { language: "Arabic", target: fault === "term" ? "No term." : en, fault });
    assert.match(content, /translate\*\* failed/);
    assert.match(content, expected);
    // Every reply that fails validation gets exactly one correction attempt.
    if (fault === "coverage" || fault === "term") assert.equal(calls.filter(name => name === (fault === "term" ? "verify" : "synthesis-one")).length, 2);
    assert(!content.includes(en));
  }
  console.log("Translation: three directions, glossary alignment and recovery, panels, isolation, verification, failure and delivery passed.");
} finally { await rm(cwd, { recursive: true, force: true }); }
