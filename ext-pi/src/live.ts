// A live exchange belongs to this Pi session. It is never an isolated agent
// request and never receives the structured-answer instructions.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Reply } from "./drive.ts";
import type { Step } from "./run.ts";

async function send(pi: ExtensionAPI, step: Step, signal: AbortSignal): Promise<string> {
  if (!pi.startTaskTurn) throw new Error("This Pi build does not support correlated task turns.");
  const turn = pi.startTaskTurn(step.prompt, { expandPromptTemplates: true });
  const abort = () => void turn.abort().catch(() => undefined);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const { id, messages } = await turn.completed;
    signal.throwIfAborted();
    if (id !== turn.id) throw new Error("Pi returned a different turn.");
    const last = messages.findLast((m) => m.role === "assistant");
    if (!last) throw new Error("Pi handled the input without an assistant reply.");
    if (last.stopReason === "error") throw new Error("The model failed in the current conversation.");
    if (last.stopReason !== "stop") throw new Error(`Incomplete assistant reply: ${last.stopReason}.`);
    step.usedModel = `${last.provider}/${last.model}`;
    const parts = last.content.filter((part) => part.type === "text");
    if (!parts.length) throw new Error("The assistant did not return text.");
    return parts.map((part) => part.text).join("");
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

async function question(ctx: ExtensionContext, step: Step, signal: AbortSignal): Promise<unknown> {
  if (!ctx.hasUI) throw new Error("A workflow question requires an interactive Pi session.");
  const select = async (labels: string[]) => {
    const answer = await ctx.ui.select(step.prompt, labels, { signal });
    signal.throwIfAborted();
    if (answer === undefined) throw new Error("Question cancelled.");
    const index = labels.indexOf(answer);
    if (index < 0) throw new Error("Invalid selection.");
    return index;
  };
  switch (step.code) {
    case "yesNo":
      // confirm conflates Escape with No.
      return (await select(["Yes", "No"])) === 0;
    case "longForm": {
      const answer = await ctx.ui.editor(step.prompt);
      signal.throwIfAborted();
      if (answer === undefined) throw new Error("Question cancelled.");
      return answer;
    }
    case "choose":
    case "chooseMany": {
      if (!Array.isArray(step.params) || !step.params.length || !step.params.every((x) => typeof x === "string")) {
        throw new Error("A poll needs at least one choice.");
      }
      const labels = step.params.map((s, i) => `${i + 1}. ${s}`);
      if (step.code === "choose") return select(labels);
      const selected = new Set<number>();
      for (;;) {
        const items = labels.map((s, i) => `${selected.has(i) ? "[x]" : "[ ]"} ${s}`);
        if (selected.size) items.push("Done");
        const index = await select(items);
        if (index === labels.length) return [...selected].sort((a, b) => a - b);
        if (selected.has(index)) selected.delete(index);
        else selected.add(index);
      }
    }
    default:
      throw new Error(`Unknown live request: ${step.code}`);
  }
}

export async function live(pi: ExtensionAPI, ctx: ExtensionContext, step: Step, signal: AbortSignal): Promise<Reply> {
  signal.throwIfAborted();
  const value = step.code === "send" ? await send(pi, step, signal) : await question(ctx, step, signal);
  return { value };
}
