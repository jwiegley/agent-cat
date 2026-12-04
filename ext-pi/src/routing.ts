// Session-owned routing facts. No credentials, endpoints or prompt text cross the query.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Step } from "./run.ts";
import type { Reply } from "./drive.ts";

const TIERS = ["low", "medium", "high", "super"] as const;
type Tier = typeof TIERS[number];
export interface Snapshot { scope: "personal" | "work"; tiers: Record<Tier, string[]> }
const isTier = (s: unknown): s is Tier => TIERS.some((t) => t === s);

export function sessionTiers(events: ExtensionAPI["events"], ctx: ExtensionContext): Snapshot {
  const replies: unknown[] = [];
  events.emit("pi-smart-router:session-tiers:v1", { sessionManager: ctx.sessionManager, reply: (snapshot: unknown) => replies.push(snapshot) });
  const s = replies[0] as Partial<Snapshot> | undefined;
  const unavailable = () => new Error("No authoritative smart-router tier snapshot for this Pi session.");
  if (replies.length !== 1 || !s || (s.scope !== "personal" && s.scope !== "work")) throw unavailable();
  const members = (tier: Tier): string[] => {
    const refs = s.tiers?.[tier];
    if (!Array.isArray(refs) || !refs.every((r) => typeof r === "string" && /^[^\s/]+\/\S+$/.test(r))) throw unavailable();
    return [...refs];
  };
  // Project the public fields, not any other data an extension might attach.
  return { scope: s.scope, tiers: { low: members("low"), medium: members("medium"), high: members("high"), super: members("super") } };
}

/** The snapshot fixes membership. A new lookup may revoke a target, never replace it. */
export class RoutedRun {
  #bound?: { tier: Tier; snapshot: Snapshot };
  constructor(private readonly ctx: ExtensionContext, private readonly read: () => Snapshot) {}

  bind(tier: unknown): Snapshot {
    if (!isTier(tier) || this.#bound) throw new Error("Invalid or repeated tier request.");
    const snapshot = this.read();
    this.#bound = { tier, snapshot };
    return snapshot;
  }

  get bound(): boolean { return this.#bound !== undefined; }

  async serve(step: Step, signal: AbortSignal, changed: (step: Step) => void): Promise<Reply> {
    const ref = step.model;
    try {
      if (!this.#bound || !ref || step.party.kind !== "model") throw new Error("expected a provider-qualified panel or judge question");
      if (signal.aborted) throw new Error("stopped");
      const { snapshot, tier } = this.#bound;
      const live = this.read();
      if (live.scope !== snapshot.scope) throw new Error(`scope changed from ${snapshot.scope} to ${live.scope}`);
      const required = [tier, "super" as const].filter((t) => snapshot.tiers[t].includes(ref));
      if (!required.length || !required.every((t) => live.tiers[t].includes(ref))) throw new Error("no longer eligible in the assigned tier");
      const sep = ref.indexOf("/");
      const model = this.ctx.modelRegistry.find(ref.slice(0, sep), ref.slice(sep + 1));
      if (!model || `${model.provider}/${model.id}` !== ref) throw new Error("physical model not registered");
      step.usedModel = ref;
      // A single physical request, with no tools, aliases, conversation history or session recovery.
      const stream = this.ctx.modelRegistry.streamSimple(model, { messages: [{ role: "user", content: step.send, timestamp: Date.now() }] }, { signal, maxRetries: 0 });
      for await (const event of stream) if (event.type === "text_delta") { step.stream += event.delta; changed(step); }
      const answer = await stream.result();
      if (answer.provider !== model.provider || answer.model !== model.id) throw new Error("reply did not come from the selected model");
      if (answer.stopReason !== "stop") throw new Error(answer.errorMessage || `model stopped with ${answer.stopReason}`);
      const text = answer.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
      if (!text.trim()) throw new Error("empty contribution");
      step.tokens = answer.usage.totalTokens;
      step.cost = answer.usage.cost.total;
      return { text };
    } catch (error) {
      return { error: `${ref ?? "unassigned model"}: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
}
