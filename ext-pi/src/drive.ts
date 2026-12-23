// The driver of one engine process. It reads the events of the engine, keeps
// the run, and answers each question with the reply of the host.

import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { type EngineEvent, type Run, type Step, finish, newRun, reduce } from "./run.ts";

export interface Reply {
  value?: unknown;
  text?: string;
  exit?: number;
  error?: string;
}

export interface Driver {
  run: Run;
  /** Resolves when the engine has ended, however it ended. */
  finished: Promise<Run>;
  stop(): void;
}

export interface DriveOptions {
  engine: string;
  name: string;
  argument: string;
  cwd: string;
  /** Send potentially long or private documents over stdin instead of argv. */
  stdinArgument?: boolean;
  /** Only tool callbacks run the separate, restricted tool catalogue. */
  toolInput?: unknown;
  /** Read the scope and tier table for a workflow that requires it. */
  routing?(tier: unknown): unknown;
  /** Answer one question. The signal fires when the run stops. */
  serve(step: Step, signal: AbortSignal): Promise<Reply>;
  /** Called after every change to the run. */
  onChange(step?: Step): void;
}

export function drive(options: DriveOptions): Driver {
  const run = newRun(options.name, options.argument, Date.now());
  const abort = new AbortController();
  const args = options.toolInput !== undefined ? ["tool", options.name] :
    ["run", options.name, ...(!options.stdinArgument && options.argument ? [options.argument] : [])];
  const child: ChildProcess = spawn(options.engine, args, { cwd: options.cwd, stdio: ["pipe", "pipe", "pipe"] });
  let errors = "";
  child.stderr!.on("data", (chunk) => (errors = (errors + chunk).slice(-4000)));
  child.stdin!.on("error", () => undefined);

  const send = (body: unknown) => {
    if (child.stdin!.writable) child.stdin!.write(`${JSON.stringify(body)}\n`);
  };

  if (options.toolInput !== undefined) send(options.toolInput);
  else if (options.stdinArgument) send(options.argument);

  createInterface({ input: child.stdout! }).on("line", (line) => {
    let event: EngineEvent;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (abort.signal.aborted) return;
    if (event.event === "routing") {
      try {
        if (!options.routing) throw new Error("Pi has no routing snapshot available.");
        send({ routing: options.routing(event.tier) });
      } catch (error) {
        send({ error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    const step = reduce(run, event, Date.now());
    options.onChange(step);
    if (event.event === "ask" && step) {
      const attempt = step.attempt;
      options.serve(step, abort.signal).then(
        (body) => send({ id: step.id, ...body }),
        (error) => send({ id: step.id, error: error instanceof Error ? error.message : String(error) }),
      ).finally(() => attempt === step.attempt && options.onChange(step));
    }
  });

  const finished = new Promise<Run>((resolve) => {
    child.on("error", (error) => {
      finish(run, "failed", `the engine did not start: ${error.message}`, Date.now());
      options.onChange();
      resolve(run);
    });
    child.on("close", (code) => {
      // A run that the engine did not end itself has failed.
      const tail = errors.trim().split("\n").slice(-3).join("\n");
      finish(run, "failed", tail || `the engine exited with status ${code}`, Date.now());
      abort.abort();
      options.onChange();
      resolve(run);
    });
  });

  return {
    run,
    finished,
    stop() {
      finish(run, "stopped", "stopped by the operator", Date.now());
      abort.abort();
      child.kill();
      options.onChange();
    },
  };
}
