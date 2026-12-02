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
  it("shows failed synthesis separately from each opinion", () => {
    expect(councilSummary({ ...partial, status: "synthesis_failed", synthesisStatus: "failed", decisions: [] }).split("\n")).toEqual([
      "No decision: quorum met, but synthesis did not succeed (failed).", "Participation: 2/3 valid opinions.",
      "  fixture/model-0 — answered", "  fixture/model-1 — answered",
      "  fixture/model-2 — unavailable", "Synthesizer: fixture/model-0 — failed",
    ]);
  });
  it("shows insufficient quorum without implying synthesis ran", () => {
    expect(councilSummary({ ...partial, valid: 1, seats: [seats[0], { ...seats[1], seatStatus: "failed" }, seats[2]],
      status: "insufficient_evidence", synthesisStatus: "not_called", decisions: [] }).split("\n")).toEqual([
      "No decision: fewer than two valid opinions; synthesis not called.", "Participation: 1/3 valid opinions.",
      "  fixture/model-0 — answered", "  fixture/model-1 — failed",
      "  fixture/model-2 — unavailable", "Synthesizer: fixture/model-0 — not_called",
    ]);
  });
  it("shows complete synthesis with unanimous participation", () => {
    expect(councilSummary({ ...partial, seats: seats.slice(0, 2), requested: 2, status: "complete" }).split("\n")).toEqual([
      "Decision: amber", "Participation: 2/2 valid opinions.",
      "  fixture/model-0 — answered", "  fixture/model-1 — answered", "Synthesizer: fixture/model-0 — answered",
    ]);
  });
  it.each(["\uFE0F", "\u202E", "\u2800", "\uFE0F".repeat(650)])("keeps participation for an invisible excerpt", recommendation => {
    expect(councilSummary({ ...partial, decisions: [{ recommendation }] }).split("\n")).toEqual([
      "Decision recorded; recommendation preview unavailable.", "Participation: 2/3 valid opinions.",
      "  fixture/model-0 — answered", "  fixture/model-1 — answered",
      "  fixture/model-2 — unavailable", "Synthesizer: fixture/model-0 — answered",
    ]);
  });
  it("keeps an authored ellipsis distinct from a truncation marker", () => {
    expect(councilSummary({ ...partial, decisions: [{ recommendation: "…" }] }).split("\n").shift())
      .toBe("Decision: …");
  });
  it("does not announce a recommendation when counts or synthesis state conflict", () => {
    for (const mismatch of [{ valid: 3 }, { synthesisStatus: "failed" }, { status: "complete" }, { requested: 4 }]) {
      expect(councilSummary({ ...partial, ...mismatch })).toBe("Council summary unavailable. See verified result below.");
    }
  });
  it("bounds the preview and keeps the original decision unchanged", () => {
    const recommendation = "amber\n\u202efixture" + "x".repeat(700);
    const result = { ...partial, decisions: [{ recommendation }] };
    const [first = ""] = councilSummary(result).split("\n");
    expect(first).toMatch(/^Decision: amber fixture.*…$/);
    expect(Array.from(first).length).toBeLessThanOrEqual(651);
    expect(result.decisions).toEqual([{ recommendation }]);
  });
});
