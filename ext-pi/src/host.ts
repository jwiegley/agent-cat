// The host of the engine inside Pi. It answers one question by the kind of
// its party: an agent session for a model or a tool, a dialogue for a person,
// and a process for a command.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionContext,
  getAgentDir,
  type ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { Reply } from "./drive.ts";
import type { Step } from "./run.ts";

const READ_TOOLS = ["read", "grep", "find", "ls", "bash"];
const WRITE_TOOLS = [...READ_TOOLS, "edit", "write"];
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

type Model = NonNullable<ExtensionContext["model"]>;

/** The optional alias table: a name that a workflow uses, and the Pi model that serves it. */
function aliases(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(join(getAgentDir(), "agent-cat.json"), "utf8")).models ?? {};
  } catch {
    return {};
  }
}

/** The Pi model for the model axis of a question. No axis selects the model of the conversation. */
export function resolveModel(ctx: ExtensionContext, name: string | null): Model | undefined {
  if (!name) return ctx.model;
  const wanted = aliases()[name] ?? name;
  const slash = wanted.indexOf("/");
  if (slash > 0) {
    const found = ctx.modelRegistry.find(wanted.slice(0, slash), wanted.slice(slash + 1));
    if (found) return found;
  }
  return ctx.modelRegistry.getAvailable().find((model) => model.id === wanted) ?? ctx.model;
}

export class Host {
  #loader?: Promise<DefaultResourceLoader>;

  constructor(
    private readonly ctx: ExtensionContext,
    private readonly onChange: (step: Step) => void,
  ) {}

  serve(step: Step, signal: AbortSignal): Promise<Reply> {
    switch (step.party.kind) {
      case "person":
        return this.#person(step, signal);
      case "command":
        return this.#command(step, signal);
      default:
        return this.#agent(step, signal);
    }
  }

  /** One loader for the whole run. It loads skills and context files, and no extension. */
  #resources(): Promise<DefaultResourceLoader> {
    this.#loader ??= (async () => {
      const agentDir = getAgentDir();
      const loader = new DefaultResourceLoader({
        cwd: this.ctx.cwd,
        agentDir,
        settingsManager: SettingsManager.create(this.ctx.cwd, agentDir),
        noExtensions: true,
      });
      await loader.reload();
      return loader;
    })();
    return this.#loader;
  }

  /** Start a fresh in-memory Pi session for each model or tool question. */
  async #agent(step: Step, signal: AbortSignal): Promise<Reply> {
    const model = resolveModel(this.ctx, step.model);
    if (!model) return { error: "Pi has no model selected" };
    step.usedModel = `${model.provider}/${model.id}`;
    const agentDir = getAgentDir();
    const modelRuntime = (this.ctx.modelRegistry as unknown as { runtime: ModelRuntime }).runtime;
    const { session } = await createAgentSession({
      cwd: this.ctx.cwd,
      agentDir,
      model,
      modelRuntime,
      thinkingLevel: (step.mode && LEVELS.includes(step.mode) ? step.mode : this.ctx.thinkingLevel) as never,
      tools: step.party.kind === "tool" ? WRITE_TOOLS : READ_TOOLS,
      resourceLoader: await this.#resources(),
      sessionManager: SessionManager.inMemory(this.ctx.cwd),
      settingsManager: SettingsManager.create(this.ctx.cwd, agentDir),
    });
    const stop = () => void session.abort();
    signal.addEventListener("abort", stop, { once: true });
    const unsubscribe = session.subscribe((event) => {
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        step.stream += event.assistantMessageEvent.delta;
      } else if (event.type === "tool_execution_start") {
        // The text before a tool call is progress, and the answer follows the last call.
        step.stream = "";
        step.activity.push(`${event.toolName} ${JSON.stringify(event.args ?? {}).slice(0, 160)}`);
      } else return;
      this.onChange(step);
    });
    try {
      await session.prompt(step.send);
      if (signal.aborted) return { error: "stopped" };
      const stats = session.getSessionStats();
      step.tokens = stats.tokens.total;
      step.cost = stats.cost;
      const last = session.messages.at(-1) as { role?: string; stopReason?: string; errorMessage?: string } | undefined;
      if (last?.role === "assistant" && last.stopReason === "error") return { error: last.errorMessage ?? "the model failed" };
      return { text: session.getLastAssistantText() ?? "" };
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", stop);
      session.dispose();
    }
  }

  async #person(step: Step, signal: AbortSignal): Promise<Reply> {
    const ui = this.ctx.ui;
    const lines = step.prompt.split("\n");
    const title = lines[0] ?? "";
    const body = lines.slice(1).join("\n").trim();
    if (step.code === "flag") return { text: (await ui.confirm(title, body, { signal })) ? "yes" : "no" };
    if (step.code === "verdict") {
      const choice = await ui.select(step.prompt, ["Approve", "Object", "Decline to answer"], { signal });
      if (choice === "Approve") return { text: "APPROVE" };
      if (choice !== "Object") return { text: "" };
      return { text: (await ui.editor("Your objections, one on each line")) ?? "" };
    }
    if (step.code === "receipt") {
      await ui.confirm(title, `${body}\n\nConfirm when this is done.`, { signal });
      return { text: "DONE" };
    }
    const text = await ui.editor(step.prompt);
    return text === undefined ? { error: "the operator gave no answer" } : { text };
  }

  /** Run the command without a shell, with the prompt on its standard input. */
  #command(step: Step, signal: AbortSignal): Promise<Reply> {
    const [program, ...args] = step.party.argv ?? [];
    if (!program) return Promise.resolve({ error: "the command is empty" });
    return new Promise((resolve) => {
      const child = spawn(program, args, { cwd: this.ctx.cwd, signal });
      let out = "";
      let err = "";
      // Decode across chunk boundaries, including multibyte Persian characters.
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        out += chunk;
        step.stream = out.slice(-2000);
        this.onChange(step);
      });
      child.stderr.on("data", (chunk) => (err += chunk));
      child.stdin.on("error", () => undefined);
      child.stdin.end(step.prompt);
      child.on("error", (error) => resolve({ error: `${program}: ${error.message}` }));
      // A failed command reports its error stream first, since that names the failure.
      child.on("close", (code) => resolve({ text: code === 0 ? out : `${err}${out}`, exit: code ?? 1 }));
    });
  }
}
