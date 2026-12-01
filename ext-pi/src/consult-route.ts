/** Project a version 2 routing table into an explicit council request. No model discovery. */
export type ConsultScope = "personal" | "work" | "local";
export type ConsultRequest = { question: string; scope: ConsultScope; seats: string[]; synthesizer: string };
const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};

export function consultRoute(table: unknown, scope: ConsultScope, question: string): ConsultRequest {
  if (!question.trim() || question.length > 8192) throw new Error("Supply a consult question of at most 8192 characters.");
  const roster = record(table);
  if (roster.version !== 2) throw new Error("Consult requires a version 2 routing table.");
  const local = record(roster.local);
  const scoped = record(record(roster.scopes)[scope]);
  const role = scope === "local" ? record(local.levels).super : record(record(scoped.levels).super).role;
  if (typeof role !== "string" || !role) throw new Error(`No ${scope} SUPER panel is configured. Nothing launched.`);
  const rows = Array.isArray(roster.roles) ? roster.roles.map(record).filter(r => r.name === role) : [];
  const models: unknown = rows.length === 1 ? rows[0]?.models : undefined;
  if (!Array.isArray(models) || models.length < 2 || models.length > 16 || new Set(models).size !== models.length) {
    throw new Error("Consult requires one SUPER role with 2 to 16 distinct seats.");
  }
  const seats = models.map((model: unknown) => {
    if (typeof model !== "string" || !/^[^\s/]+\/[^\s/]+(?:\/[^\s/]+)*$/u.test(model)) throw new Error("Invalid scoped model ID.");
    const provider = model.slice(0, model.indexOf("/"));
    const allowed = scope === "local" ? Array.isArray(local.providers) && local.providers.includes(provider) :
      record(record(roster.accounts)[provider]).scope === scope;
    if (!allowed) throw new Error(`SUPER panel contains a seat outside ${scope} scope. Nothing launched.`);
    return model;
  });
  return { question, scope, seats, synthesizer: seats[0]! };
}
