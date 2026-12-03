export interface Party {
  kind: "model" | "tool" | "person" | "command";
  name: string;
  argv?: string[];
}

export type StepState = "running" | "done" | "reused" | "failed";

export interface Step {
  id: number;
  group: number;
  attempt: number;
  code: string;
  intent: string;
  party: Party;
  model: string | null;
  mode: string | null;
  draw: number;
  prompt: string;
  send: string;
  schema?: unknown;
  state: StepState;
  raw?: string;
  say?: string;
  value?: unknown;
  unreadable: string[];
  stream: string;
  activity: string[];
  usedModel?: string;
  tokens?: number;
  cost?: number;
  error?: string;
  startedAt: number;
  endedAt?: number;
}

export type Item = { kind: "note"; text: string; at: number } | { kind: "step"; step: Step };

export interface Run {
  name: string;
  argument: string;
  state: "running" | "done" | "failed" | "stopped";
  items: Item[];
  result?: string;
  error?: string;
  startedAt: number;
  endedAt?: number;
}

export type EngineEvent = { event: string; [field: string]: unknown };

export function newRun(name: string, argument: string, now: number): Run {
  return { name, argument, state: "running", items: [], startedAt: now };
}

export function steps(run: Run): Step[] {
  return run.items.flatMap((item) => (item.kind === "step" ? [item.step] : []));
}

export function findStep(run: Run, id: number): Step | undefined {
  return steps(run).find((step) => step.id === id);
}

function stepOf(event: EngineEvent, state: StepState, now: number): Step {
  return {
    id: event.id as number,
    group: event.group as number,
    attempt: (event.attempt as number) ?? 0,
    code: event.code as string,
    intent: event.intent as string,
    party: event.party as Party,
    model: (event.model as string | null) ?? null,
    mode: (event.mode as string | null) ?? null,
    draw: (event.draw as number) ?? 0,
    prompt: event.prompt as string,
    send: (event.send as string) ?? (event.prompt as string),
    schema: event.schema,
    state,
    unreadable: [],
    stream: "",
    activity: [],
    startedAt: now,
  };
}

export function reduce(run: Run, event: EngineEvent, now: number): Step | undefined {
  switch (event.event) {
    case "note":
      run.items.push({ kind: "note", text: event.text as string, at: now });
      return undefined;
    case "ask": {
      const earlier = findStep(run, event.id as number);
      if (earlier) {
        earlier.attempt = event.attempt as number;
        earlier.send = event.send as string;
        earlier.state = "running";
        earlier.stream = "";
        return earlier;
      }
      const step = stepOf(event, "running", now);
      run.items.push({ kind: "step", step });
      return step;
    }
    case "reuse": {
      const step = stepOf(event, "reused", now);
      step.say = event.say as string;
      step.value = event.value;
      step.endedAt = now;
      run.items.push({ kind: "step", step });
      return step;
    }
    case "unreadable": {
      const step = findStep(run, event.id as number);
      if (step) step.unreadable.push(event.raw as string);
      return step;
    }
    case "answer": {
      const step = findStep(run, event.id as number);
      if (step) {
        step.state = "done";
        step.raw = event.raw as string;
        step.say = event.say as string;
        step.value = event.value;
        step.endedAt = now;
      }
      return step;
    }
    case "done":
      run.state = "done";
      run.result = event.result as string;
      run.endedAt = now;
      return undefined;
    case "failed":
      finish(run, "failed", event.error as string, now);
      return undefined;
    default:
      return undefined;
  }
}

export function finish(run: Run, state: "failed" | "stopped", error: string, now: number): void {
  if (run.state !== "running") return;
  run.state = state;
  run.error = error;
  run.endedAt = now;
  for (const step of steps(run)) {
    if (step.state === "running") {
      step.state = "failed";
      step.endedAt = now;
    }
  }
}
