import { describe, expect, it } from "vitest";
import { consultRoute } from "../src/consult-route.ts";

const work = ["codex-p/first", "router-p/lab/model", "factory-p/last"];
function roster() {
  return { version: 2, scopes: { work: { levels: { super: { role: "panel" } } } },
    roles: [{ name: "panel", models: [...work] }],
    accounts: Object.fromEntries(work.map(id => [id.split("/")[0], { scope: "work" }])),
    local: { levels: { super: null }, providers: ["loopback"] } };
}
describe("consult route", () => {
  it("preserves table order and unsupported seats, selecting the first model for synthesis", () => {
    const table = roster(); table.roles[0]!.models.reverse();
    expect(consultRoute(table, "work", "Why?")).toEqual({ scope: "work", question: "Why?", seats: [...work].reverse(), synthesizer: work[2] });
  });
  it("does not substitute cloud for an unconfigured local SUPER role", () => {
    expect(() => consultRoute(roster(), "local", "Why?")).toThrow("No local SUPER panel");
  });
  it("rejects cross-scope seats before review", () => {
    const table = roster(); table.accounts["factory-p"] = { scope: "personal" };
    expect(() => consultRoute(table, "work", "Why?")).toThrow("outside work scope");
  });
  it("refuses ambiguous roles and duplicate seats", () => {
    const table = roster(); table.roles.push(table.roles[0]!);
    expect(() => consultRoute(table, "work", "Why?")).toThrow("one SUPER role");
    table.roles.pop(); table.roles[0]!.models.push(work[0]!);
    expect(() => consultRoute(table, "work", "Why?")).toThrow("distinct seats");
  });
});
