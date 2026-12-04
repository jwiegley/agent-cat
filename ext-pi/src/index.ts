// The agent-cat extension for Pi. It starts the workflow engine, serves the
// questions of a run, and shows every step of the run.

import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { type Driver, drive } from "./drive.ts";
import { Host } from "./host.ts";
import { inspector } from "./inspector.ts";
import { RoutedRun, sessionTiers } from "./routing.ts";
import type { Run, Step } from "./run.ts";
import { type Style, detailLines, plain, report, stepLine, widgetLines } from "./view.ts";

interface Entry {
  name: string;
  summary: string;
  argument: string;
  multiline?: boolean;
}

// Resolve the engine beside the installed extension to use the paired build.
// AGENT_CAT overrides that path explicitly.
const ENGINE = process.env.AGENT_CAT ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "bin", "agent-cat");

export default function agentCat(pi: ExtensionAPI): void {
  let driver: Driver | undefined;
  let latest: Run | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let redrawInspector: (() => void) | undefined;

  const catalogue = async (): Promise<Entry[]> =>
    JSON.parse((await promisify(execFile)(ENGINE, ["list"], { maxBuffer: 1 << 24 })).stdout);

  const styleOf = (ctx: ExtensionContext): Style => ({
    fg: (color, text) => ctx.ui.theme.fg(color, text),
    bold: (text) => ctx.ui.theme.bold(text),
  });

  const show = (ctx: ExtensionContext, run: Run) => {
    const width = Math.max(40, (process.stdout.columns ?? 100) - 2);
    ctx.ui.setWidget("agent-cat", widgetLines(run, Date.now(), width, styleOf(ctx)));
    const running = run.items.filter((item) => item.kind === "step" && item.step.state === "running").length;
    ctx.ui.setStatus("agent-cat", run.state === "running" ? `wf ${run.name}: ${running} running` : `wf ${run.name}: ${run.state}`);
    redrawInspector?.();
  };

  const start = async (ctx: ExtensionContext, name: string, argument: string) => {
    if (driver?.run.state === "running") return ctx.ui.notify(`The workflow ${driver.run.name} is still running. /wf-stop stops it.`, "warning");
    const recorded = new Set<number>();
    const changed = () => { if (latest) show(ctx, latest); };
    const host = new Host(ctx, changed);
    const routed = new RoutedRun(ctx, () => sessionTiers(pi.events, ctx));
    const started = drive({
      engine: ENGINE,
      name,
      argument,
      cwd: ctx.cwd,
      routing: (tier) => {
        const snapshot = routed.bind(tier);
        pi.appendEntry("agent-cat-routing", { name, tier, ...snapshot });
        return snapshot;
      },
      serve: (step, signal) => routed.bound ? routed.serve(step, signal, changed) : host.serve(step, signal),
      onChange: (step?: Step) => {
        // A finished step becomes an entry of the conversation, once.
        if (step && step.state !== "running" && !recorded.has(step.id)) {
          recorded.add(step.id);
          pi.appendEntry("agent-cat-step", { ...step });
        }
        show(ctx, started.run);
      },
    });
    driver = started;
    latest = started.run;
    timer ??= setInterval(() => latest?.state === "running" && show(ctx, latest), 250);
    show(ctx, started.run);
    const run = await started.finished;
    clearInterval(timer);
    timer = undefined;
    show(ctx, run);
    // The result enters the conversation, so the operator can work with it.
    pi.sendMessage({ customType: "agent-cat-result", content: report(run), display: true });
  };

  pi.registerEntryRenderer<Step>("agent-cat-step", (entry, { expanded }, theme) => {
    const style: Style = { fg: (color, text) => theme.fg(color, text), bold: (text) => theme.bold(text) };
    const step = entry.data as Step;
    const now = step.endedAt ?? step.startedAt;
    return new Text(expanded ? detailLines(step, now, style).join("\n") : stepLine(step, now, 110, style), 1, 0);
  });

  pi.registerCommand("wf", {
    description: "Run an agent-cat workflow: /wf [NAME [ARGUMENT]]",
    getArgumentCompletions: async (prefix) => {
      if (prefix.includes(" ")) return null;
      const entries = await catalogue().catch(() => []);
      const items = entries.filter((entry) => entry.name.startsWith(prefix)).map((entry) => ({ value: entry.name, label: entry.name, description: entry.summary }));
      return items.length ? items : null;
    },
    handler: async (args, ctx) => {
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
      void start(ctx, entry.name, argument).catch((error) => ctx.ui.notify(`agent-cat: ${(error as Error).message}`, "error"));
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

  pi.on("session_shutdown", () => {
    driver?.stop();
    clearInterval(timer);
  });
}
