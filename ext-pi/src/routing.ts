// Session-owned routing facts. No credentials, endpoints or prompt text cross the query.
import { isContextOverflow, isRetryableAssistantError, retryAssistantCall } from "@earendil-works/pi-ai";
import { SettingsManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Step } from "./run.ts";
import type { Reply } from "./drive.ts";

const TIERS = ["low", "medium", "high", "super"] as const;
const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type Tier = typeof TIERS[number];
type Model = NonNullable<ExtensionContext["model"]>;

// Only these locally constructed errors may cross the provider boundary.
class Refused extends Error {}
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
  constructor(
    private readonly ctx: ExtensionContext,
    private readonly read: () => Snapshot,
    private readonly settings: () => ReturnType<ExtensionAPI["getSettings"]>,
  ) {}

  bind(tier: unknown): Snapshot {
    if (!isTier(tier) || this.#bound) throw new Error("Invalid or repeated tier request.");
    let snapshot: Snapshot;
    try { snapshot = this.read(); }
    catch { throw new Error("No authoritative smart-router tier snapshot for this Pi session."); }
    this.#bound = { tier, snapshot };
    return snapshot;
  }

  get bound(): boolean { return this.#bound !== undefined; }

  async serve(step: Step, signal: AbortSignal, changed: (step: Step) => void): Promise<Reply> {
    const ref = step.model;
    const fail = (reason: string): Reply => ({ error: `${ref ?? "unassigned model"}: ${reason}` });
    if (!this.#bound || !ref || step.party.kind !== "model") return fail("expected a provider-qualified panel or judge question");
    const { snapshot, tier } = this.#bound;
    const assigned = step.tier;
    if (!isTier(assigned) || (assigned !== tier && assigned !== "super") || !snapshot.tiers[assigned].includes(ref)) return fail("no assignment in the selected tier");
    const sep = ref.indexOf("/");
    return this.#question(step, signal, changed, ref, () => {
      let live: Snapshot;
      try { live = this.read(); } catch { throw new Refused("smart-router scope or tiers are unreadable"); }
      if (live.scope !== snapshot.scope) throw new Refused(`scope changed from ${snapshot.scope} to ${live.scope}`);
      if (!live.tiers[assigned].includes(ref)) throw new Refused(`no longer eligible in the assigned ${assigned} tier`);
      const model = this.ctx.modelRegistry.find(ref.slice(0, sep), ref.slice(sep + 1));
      if (!model || `${model.provider}/${model.id}` !== ref) throw new Refused("physical model not registered");
      return model;
    });
  }

  /** One document question, without the conversation, skills, project files or tools. */
  async isolated(step: Step, signal: AbortSignal, changed: (step: Step) => void): Promise<Reply> {
    const model = this.ctx.model;
    if (!model) return { error: "Pi has no model selected" };
    return this.#question(step, signal, changed, `${model.provider}/${model.id}`, () => model);
  }

  async #question(step: Step, signal: AbortSignal, changed: (step: Step) => void, ref: string, select: () => Model): Promise<Reply> {
    const fail = (reason: string): Reply => ({ error: `${ref}: ${reason}` });
    const mode = THINKING.find((level) => level === step.mode) ?? this.ctx.thinkingLevel;
    const reasoning = mode === "off" ? undefined : mode;
    try {
      if (signal.aborted) return fail("stopped");
      const retry = SettingsManager.inMemory(this.settings()).getRetrySettings();
      let status: number | undefined;
      const answer = await retryAssistantCall(async () => {
        status = undefined;
        if (signal.aborted) throw new Refused("stopped");
        const model = select();
        step.usedModel = ref;
        // Every attempt stays on this physical model. Pi owns its retry policy.
        const stream = this.ctx.modelRegistry.streamSimple(model, { messages: [{ role: "user", content: step.send, timestamp: Date.now() }] }, {
          signal, maxRetries: 0, ...(reasoning ? { reasoning } : {}),
          onResponse: (response) => {
            if (Number.isInteger(response.status) && response.status >= 400 && response.status <= 599) status = response.status;
          },
        });
        for await (const event of stream) if (event.type === "text_delta") { step.stream += event.delta; changed(step); }
        const reply = await stream.result();
        if (reply.provider !== model.provider || reply.model !== model.id) throw new Refused("reply did not come from the selected model");
        step.tokens = (step.tokens ?? 0) + reply.usage.totalTokens;
        step.cost = (step.cost ?? 0) + reply.usage.cost.total;
        if (reply.stopReason === "error" && status === 402) throw new Refused("provider payment required (HTTP 402); check its billing and prepaid credits");
        if (reply.stopReason === "error" && isContextOverflow(reply, model.contextWindow)) throw new Refused("request exceeds the model context window");
        return reply;
      }, retry, signal, {
        onRetryScheduled: (attempt, maxAttempts) => {
          step.stream = "";
          step.activity.push(`provider temporarily unavailable; retry ${attempt}/${maxAttempts}`);
          changed(step);
        },
      });
      if (answer.stopReason !== "stop") {
        if (signal.aborted) return fail("stopped");
        if (answer.stopReason === "length") return fail("provider reached the output limit before completing");
        if (isRetryableAssistantError(answer)) return fail(retry.enabled && retry.maxRetries > 0
          ? "provider remained temporarily unavailable after Pi retries"
          : "provider temporarily unavailable; Pi retries are disabled");
        return fail(`provider could not complete the request${status === undefined ? "" : ` (HTTP ${status})`}; details withheld`);
      }
      const text = answer.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
      if (!text.trim()) return fail("empty contribution");
      return { text };
    } catch (error) {
      // Provider exceptions can contain credentials or request headers.
      return fail(signal.aborted ? "stopped" : error instanceof Refused ? error.message : "provider request failed");
    }
  }
}
