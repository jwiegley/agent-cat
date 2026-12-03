import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { type EngineEvent, type Run, type Step, finish, newRun, reduce } from "./run.ts";

export interface Reply {
  text?: string;
  exit?: number;
  error?: string;
}

export interface Driver {
  run: Run;
  finished: Promise<Run>;
  stop(): void;
}

export interface DriveOptions {
  engine: string;
  name: string;
  argument: string;
  cwd: string;
  serve(step: Step, signal: AbortSignal): Promise<Reply>;
  onChange(step?: Step): void;
}

export function drive(options: DriveOptions): Driver {
  const run = newRun(options.name, options.argument, Date.now());
  const abort = new AbortController();
  const args = ["run", options.name, ...(options.argument ? [options.argument] : [])];
  const child: ChildProcess = spawn(options.engine, args, { cwd: options.cwd, stdio: ["pipe", "pipe", "pipe"] });
  let errors = "";
  child.stderr!.on("data", (chunk) => (errors = (errors + chunk).slice(-4000)));
  child.stdin!.on("error", () => undefined);

  const reply = (id: number, body: Reply) => {
    if (child.stdin!.writable) child.stdin!.write(`${JSON.stringify({ id, ...body })}\n`);
  };

  createInterface({ input: child.stdout! }).on("line", (line) => {
    let event: EngineEvent;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    const step = reduce(run, event, Date.now());
    options.onChange(step);
    if (event.event === "ask" && step) {
      const attempt = step.attempt;
      options.serve(step, abort.signal).then(
        (body) => reply(step.id, body),
        (error) => reply(step.id, { error: error instanceof Error ? error.message : String(error) }),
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
