// Render run state with a caller-supplied style, independently of Pi's terminal.

import { type Item, type Run, type Step, steps } from "./run.ts";

export interface Style {
  fg(color: "accent" | "dim" | "muted" | "success" | "error" | "warning", text: string): string;
  bold(text: string): string;
}

export const plain: Style = { fg: (_color, text) => text, bold: (text) => text };

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function elapsed(from: number, to: number): string {
  const seconds = Math.max(0, Math.round((to - from) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function oneLine(text: string, width: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > width ? `${flat.slice(0, Math.max(0, width - 1))}…` : flat;
}

function mark(step: Step, now: number, style: Style): string {
  switch (step.state) {
    case "running":
      return style.fg("accent", FRAMES[Math.floor(now / 100) % FRAMES.length]!);
    case "done":
      return style.fg("success", "✓");
    case "reused":
      return style.fg("muted", "↺");
    case "failed":
      return style.fg("error", "✗");
  }
}

export function partyLabel(step: Step): string {
  const { kind, name, argv } = step.party;
  return kind === "command" ? `$ ${(argv ?? [name]).join(" ")}` : `${kind} ${name}`;
}

type Color = Parameters<Style["fg"]>[0];

/** What a step shows beside its name: the answer, or what the agent does now. */
function outcome(step: Step): { text: string; color?: Color } {
  if (step.state === "failed") return { text: step.error ?? "failed", color: "error" };
  if (step.state === "running") {
    const doing = step.stream.trim() || step.activity.at(-1) || (step.party.kind === "person" ? "waiting for you" : "working");
    return { text: doing.split("\n").at(-1)!, color: "dim" };
  }
  if (step.code === "receipt") return { text: "done", color: "dim" };
  if (step.code === "flag") return { text: step.say ?? "", color: step.say === "yes" ? "success" : "warning" };
  if (step.code === "verdict") {
    if (step.say === "approve") return { text: "approve", color: "success" };
    if (step.say === "declined") return { text: "declined", color: "warning" };
    return { text: `objects: ${step.say}`, color: "warning" };
  }
  return { text: step.say ?? "" };
}

function paint(style: Style, text: string, color?: Color): string {
  return color ? style.fg(color, text) : text;
}

export function stepLine(step: Step, now: number, width: number, style: Style): string {
  const time = elapsed(step.startedAt, step.endedAt ?? now);
  const label = partyLabel(step);
  const head = `${mark(step, now, style)} ${String(step.id).padStart(2)} ${style.bold(label)} ${style.fg("muted", step.code)} ${style.fg("dim", time)}`;
  const { text, color } = outcome(step);
  const room = Math.max(8, width - (label.length + step.code.length + time.length + 10));
  return `${head} ${style.fg("dim", "→")} ${paint(style, oneLine(text, room), color)}`;
}

export function headline(run: Run, now: number, style: Style): string {
  const all = steps(run);
  const finished = all.filter((step) => step.state !== "running").length;
  const state = {
    running: style.fg("accent", "running"),
    done: style.fg("success", "done"),
    failed: style.fg("error", "failed"),
    stopped: style.fg("warning", "stopped"),
  }[run.state];
  return `${style.bold(`▶ ${run.name}`)} ${state} ${style.fg("dim", `${elapsed(run.startedAt, run.endedAt ?? now)} · ${finished}/${all.length} steps`)}`;
}

/** The widget above the editor: the headline, the latest note, and the latest steps. */
export function widgetLines(run: Run, now: number, width: number, style: Style, limit = 6, progressOnly = false): string[] {
  const lines = [headline(run, now, style)];
  const note = run.items.filter((item) => item.kind === "note").at(-1);
  if (note?.kind === "note") lines.push(style.fg("accent", `  ${oneLine(note.text, width - 2)}`));
  const all = steps(run);
  // Every running step is shown, and the rest of the space goes to the latest steps.
  const running = all.filter((step) => step.state === "running");
  const recent = all.filter((step) => step.state !== "running").slice(-Math.max(1, limit - running.length));
  const shown = [...recent, ...running].sort((a, b) => a.id - b.id);
  if (shown.length < all.length) lines.push(style.fg("dim", `  … ${all.length - shown.length} earlier steps`));
  for (const step of shown) {
    // Document prompts and intermediate text belong in the inspector only.
    lines.push(progressOnly
      ? `  ${mark(step, now, style)} ${step.id} ${oneLine(step.party.name, width - 12)}`
      : `  ${stepLine(step, now, width - 2, style)}`);
  }
  if (run.state === "failed" || run.state === "stopped") lines.push(style.fg("error", `  ${oneLine(run.error ?? "", width - 2)}`));
  lines.push(style.fg("dim", "  /wf-view inspects every step · /wf-stop stops the run"));
  return lines;
}

function section(title: string, style: Style): string {
  return style.fg("accent", `── ${title} `.padEnd(40, "─"));
}

/** Everything known about one step: the question, the response, and the answer. */
export function detailLines(step: Step, now: number, style: Style): string[] {
  const lines = [
    `${style.bold(`Step ${step.id}`)} ${partyLabel(step)}`,
    style.fg("muted", [
      `answers ${step.code}`,
      step.intent,
      step.state,
      elapsed(step.startedAt, step.endedAt ?? now),
      step.draw ? `draw ${step.draw}` : "",
      step.attempt ? `attempt ${step.attempt + 1}` : "",
    ].filter(Boolean).join(" · ")),
  ];
  const asked = [step.model ? `model ${step.model}` : "", step.mode ? `thinking ${step.mode}` : ""].filter(Boolean).join(", ");
  const usage = [
    step.usedModel ? `served by ${step.usedModel}` : "",
    step.tokens ? `${step.tokens} tokens` : "",
    step.cost ? `$${step.cost.toFixed(4)}` : "",
  ].filter(Boolean).join(" · ");
  if (asked) lines.push(style.fg("muted", `asks for ${asked}`));
  if (usage) lines.push(style.fg("muted", usage));
  lines.push("", section("prompt", style), ...step.prompt.split("\n"));
  const format = step.send.startsWith(step.prompt) ? step.send.slice(step.prompt.length).trim() : "";
  if (format) lines.push("", ...format.split("\n").map((line) => style.fg("dim", line)));
  if (step.activity.length) lines.push("", section("activity", style), ...step.activity.map((line) => style.fg("dim", line)));
  for (const raw of step.unreadable) lines.push("", section("unreadable reply", style), ...raw.split("\n").map((line) => style.fg("warning", line)));
  if (step.state === "reused") {
    lines.push("", section("answer", style), style.fg("muted", "reused from an earlier step that put the same question"));
  } else {
    const response = step.raw ?? step.stream;
    lines.push("", section(step.raw === undefined ? "response so far" : "response", style), ...(response ? response.split("\n") : [style.fg("dim", "(nothing yet)")]));
  }
  if (step.say !== undefined) {
    const { text, color } = outcome(step);
    lines.push("", section("read as", style), ...text.split("\n").map((line) => paint(style, line, color)));
  }
  if (step.error) lines.push("", section("error", style), style.fg("error", step.error));
  return lines;
}

export function itemLine(item: Item, now: number, width: number, style: Style): string {
  return item.kind === "note" ? style.fg("accent", `· ${oneLine(item.text, width - 2)}`) : stepLine(item.step, now, width, style);
}

/** The final report of a run, as Markdown for the conversation. */
export function report(run: Run): string {
  const all = steps(run);
  const head = `**${run.name}** ${run.state} in ${elapsed(run.startedAt, run.endedAt ?? run.startedAt)} with ${all.length} steps.`;
  if (run.state === "done") return `${head}\n\n${run.result ?? ""}`;
  return `${head}\n\n${run.error ?? ""}`;
}
