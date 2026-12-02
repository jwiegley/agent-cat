import { describe, expect, it } from "vitest";
import { councilSummary } from "../src/council-display.ts";

const seats = ["answered", "answered", "unavailable"].map((seatStatus, i) => ({
  modelId: "fixture/model-" + i, seatStatus,
}));
const partial = {
  requested: 3, valid: 2, seats, synthesizer: "fixture/model-0",
  status: "partial", synthesisStatus: "answered", decisions: [{ recommendation: "amber" }],
};

describe("verified council operator preview", () => {
  it("shows decision and ordered participation, counting unavailable seats only as requested", () => {
    expect(councilSummary(partial).split("\n")).toEqual([
      "Decision: amber", "Participation: 2/3 valid opinions.",
      "  fixture/model-0 — answered", "  fixture/model-1 — answered",
      "  fixture/model-2 — unavailable", "Synthesizer: fixture/model-0 — answered",
    ]);
  });
  it("distinguishes a synthesis failure from insufficient quorum", () => {
    expect(councilSummary({ ...partial, status: "synthesis_failed", synthesisStatus: "failed", decisions: [] }))
      .toMatch(/^No decision: quorum met, but synthesis did not succeed \(failed\)\./);
    expect(councilSummary({ ...partial, valid: 1, seats: [seats[0], { ...seats[1], seatStatus: "failed" }, seats[2]],
      status: "insufficient_evidence", synthesisStatus: "not_called", decisions: [] }))
      .toMatch(/^No decision: fewer than two valid opinions; synthesis not called\./);
  });
  it("does not announce a recommendation when counts or synthesis state conflict", () => {
    for (const mismatch of [{ valid: 3 }, { synthesisStatus: "failed" }, { status: "complete" }, { requested: 4 }]) {
      expect(councilSummary({ ...partial, ...mismatch })).toBe("Council summary unavailable. See verified result below.");
    }
  });
  it("bounds the preview and keeps the original decision unchanged", () => {
    const recommendation = "amber\n\u202efixture" + "x".repeat(700);
    const result = { ...partial, decisions: [{ recommendation }] };
    const first = councilSummary(result).split("\n")[0]!;
    expect(first).toMatch(/^Decision: amber fixture.*…$/);
    expect(Array.from(first).length).toBeLessThanOrEqual(651);
    expect(result.decisions[0]!.recommendation).toBe(recommendation);
  });
});
