// The agent-cat extension for Pi. It starts the workflow engine, serves the
// questions of a run, and shows every step of the run.

import { execFile, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Driver, drive } from "./drive.ts";
import { Host, resolveModel } from "./host.ts";
import { live, nested } from "./live.ts";
import { inspector } from "./inspector.ts";
import { RoutedRun, sessionTiers } from "./routing.ts";
import type { Run } from "./run.ts";
import { type Style, plain, report, widgetLines } from "./view.ts";

interface Entry {
  name: string;
  summary: string;
  argument: string;
  multiline?: boolean;
  document?: boolean;
  script?: boolean;
}

// Resolve the engine beside the installed extension to use the paired build.
// AGENT_CAT overrides that path explicitly.
const ENGINE = process.env.AGENT_CAT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "bin", "agent-cat");

export default function agentCat(pi: ExtensionAPI): void {
  let epoch = 0;
  let driver: Driver | undefined;
  let latest: Run | undefined;
  let redrawInspector: (() => void) | undefined;

  const catalogue = async (): Promise<Entry[]> =>
    JSON.parse((await promisify(execFile)(ENGINE, ["list"], { maxBuffer: 1 << 24 })).stdout);

  const styleOf = (ctx: ExtensionContext): Style => ({
    fg: (color, text) => ctx.ui.theme.fg(color, text),
    bold: (text) => ctx.ui.theme.bold(text),
  });

  const start = async (ctx: ExtensionContext, entry: Entry, argument: string) => {
    const owner = epoch;
    const { name, document, script } = entry;
    if (driver) return ctx.ui.notify(`The workflow ${driver.run.name} is still running. /wf-stop stops it.`, "warning");
    const changed = (): void => {
      // A late stream or child-close callback must not repaint a newer run.
      if (driver !== started) return;
      const run = started.run;
      if (run.state === "running") {
        const width = Math.max(40, (process.stdout.columns ?? 100) - 2);
        ctx.ui.setWidget("agent-cat", widgetLines(run, Date.now(), width, styleOf(ctx), 6, document));
        const running = run.items.filter((item) => item.kind === "step" && item.step.state === "running").length;
        ctx.ui.setStatus("agent-cat", `wf ${run.name}: ${running} running`);
      } else {
        clearInterval(timer);
        driver = undefined;
        ctx.ui.setWidget("agent-cat", undefined);
        ctx.ui.setStatus("agent-cat", undefined);
      }
      redrawInspector?.();
    };
    const host = new Host(ctx, changed);
    const routed = new RoutedRun(ctx, () => sessionTiers(pi.events, ctx), () => pi.getSettings());
    const started = drive({
      engine: ENGINE,
      name,
      argument,
      cwd: ctx.cwd,
      stdinArgument: document || script,
      routing: (tier) => routed.bind(tier),
      serve: (step, signal) => {
        if (step.party.kind === "live") return live(pi, ctx, step, signal);
        if (routed.bound) return routed.serve(step, signal, changed);
        // In a script the conversational agent owns tools. Reviewers receive
        // only the question, as in a document workflow.
        if ((script || document) && step.party.kind === "model") {
          return routed.isolated(step, signal, changed, script ? resolveModel(ctx, step.model) : ctx.model);
        }
        return host.serve(step, signal);
      },
      onChange: changed,
    });
    driver = started;
    latest = started.run;
    const timer = setInterval(changed, 250);
    changed();
    const run = await started.finished;
    if (owner !== epoch) return;
    // Pi already displayed script turns. Do not append them again as reports.
    if (script) {
      if (run.state === "failed") ctx.ui.notify(run.error ?? "Script failed.", "error");
      return;
    }
    pi.sendMessage({ customType: "agent-cat-result", content: report(run), display: true }, { triggerTurn: false });
  };

  pi.registerCommand("wf", {
    description: "Run an agent-cat workflow: /wf [NAME [ARGUMENT]]",
    getArgumentCompletions: async (prefix) => {
      if (prefix.includes(" ")) return null;
      const entries = await catalogue().catch(() => []);
      const items = entries.filter((entry) => entry.name.startsWith(prefix)).map((entry) => ({ value: entry.name, label: entry.name, description: entry.summary }));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
      const owner = epoch;
      let entries: Entry[];
      try {
        entries = await catalogue();
      } catch (error) {
        return ctx.ui.notify(`agent-cat: the engine did not start: ${(error as Error).message}`, "error");
      }
      const words = args.trimStart();
      const first = words.match(/^\S+/)?.[0] ?? "";
      let entry = entries.find((candidate) => candidate.name === first);
      let argument = words.slice(first.length).trimStart();
      if (!entry?.multiline) argument = argument.trimEnd().replace(/\s+/g, " ");
      if (!entry) {
        if (first) return ctx.ui.notify(`agent-cat: no workflow named ${first}. It has ${entries.map((e) => e.name).join(", ")}.`, "error");
        const labels = entries.map((candidate) => `${candidate.name} — ${candidate.summary}`);
        const choice = await ctx.ui.select("Run which workflow?", labels);
        entry = entries[labels.indexOf(choice ?? "")];
        if (!entry) return;
        if (entry.argument) {
          const title = `${entry.name}: ${entry.argument}`;
          argument = (entry.multiline ? await ctx.ui.editor(title) : await ctx.ui.input(title, "")) ?? "";
        }
      }
      // The command returns at once, so the editor stays free while the run proceeds.
      if (epoch !== owner) return;
      void start(ctx, entry, argument).catch((error) => ctx.ui.notify(`agent-cat: ${(error as Error).message}`, "error"));
    },
  });

  pi.registerCommand("wf-view", {
    description: "Inspect every step of the latest agent-cat run",
    handler: async (_args, ctx) => {
      if (!latest) return ctx.ui.notify("agent-cat: no workflow has run in this session.", "info");
      if (ctx.mode !== "tui") return ctx.ui.notify(widgetLines(latest, Date.now(), 100, plain, 1000).join("\n"), "info");
      await ctx.ui.custom<void>((tui, _theme, _keys, done) => {
        redrawInspector = () => tui.requestRender();
        return inspector(() => latest!, styleOf(ctx), () => tui.terminal.rows, () => tui.requestRender(), () => done());
      });
      redrawInspector = undefined;
    },
  });

  pi.registerCommand("wf-stop", {
    description: "Stop the running agent-cat workflow",
    handler: async (_args, ctx) => {
      if (driver?.run.state !== "running") return ctx.ui.notify("agent-cat: no workflow is running.", "info");
      driver.stop();
    },
  });

  // Registration is opt-in. No /wf command becomes callable by the model.
  const callbacks = new Set<Driver>();
  if (process.env.AGENT_CAT_TOOLS === "1") {
    type Decl = Pick<Parameters<ExtensionAPI["registerTool"]>[0], "name" | "description" | "parameters">;
    const tools: Decl[] = JSON.parse(execFileSync(ENGINE, ["tools"], { encoding: "utf8" }));
    for (const { name, description, parameters } of tools) {
      pi.registerTool({
        name, description, parameters, label: name, exposure: "model-only", reachesTools: () => "all",
        async execute(_callId, params, signal, _update, ctx) {
          signal?.throwIfAborted();
          const callback = drive({
            engine: ENGINE, cwd: ctx.cwd, name, argument: "", toolInput: params,
            serve: (step, abort) => nested(ctx, step, abort),
            onChange() {},
          });
          callbacks.add(callback);
          signal?.addEventListener("abort", callback.stop, { once: true });
          try {
            const run = await callback.finished;
            signal?.throwIfAborted();
            if (run.state !== "done") throw new Error(run.error ?? "Tool handler stopped.");
            return { content: [{ type: "text", text: run.result ?? "" }], details: {} };
          } finally {
            callbacks.delete(callback);
            signal?.removeEventListener("abort", callback.stop);
          }
        },
      });
    }
  }

  const retire = () => {
    epoch++;
    for (const callback of callbacks) callback.stop();
    driver?.stop();
    latest = undefined;
  };
  pi.on("session_shutdown", retire);
  pi.on("session_tree", retire);
}
