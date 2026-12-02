// Human-facing preview only. The model receives the original verified JSON.
const failures = new Set(["unavailable", "invalid", "failed", "timeout", "unverified"]);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function preview(text: string, limit: number): string {
  const points = Array.from(text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim());
  const excerpt = points.slice(0, limit).join("");
  if (!/[^\p{Default_Ignorable_Code_Point}\p{M}\u2800\s]/u.test(excerpt)) return "";
  return points.length > limit ? excerpt + "…" : excerpt;
}

export function councilSummary(v: Record<string, unknown>): string {
  const invalid = "Council summary unavailable. See verified result below.";
  if (!Array.isArray(v.seats) || v.seats.length !== v.requested || !Array.isArray(v.decisions) ||
      typeof v.synthesizer !== "string") return invalid;
  const seats: string[] = [];
  let answered = 0;
  for (const seat of v.seats) {
    if (!record(seat) || typeof seat.modelId !== "string" || typeof seat.seatStatus !== "string" ||
        (seat.seatStatus !== "answered" && !failures.has(seat.seatStatus))) return invalid;
    if (seat.seatStatus === "answered") answered++;
    seats.push(`  ${preview(seat.modelId, 256)} — ${seat.seatStatus}`);
  }
  if (answered !== v.valid) return invalid;
  let outcome: string;
  if (v.status === "insufficient_evidence" && answered < 2 && v.synthesisStatus === "not_called" && !v.decisions.length) {
    outcome = "No decision: fewer than two valid opinions; synthesis not called.";
  } else if (v.status === "synthesis_failed" && answered >= 2 && typeof v.synthesisStatus === "string" &&
      failures.has(v.synthesisStatus) && !v.decisions.length) {
    outcome = `No decision: quorum met, but synthesis did not succeed (${v.synthesisStatus}).`;
  } else if (v.status === (answered === v.requested ? "complete" : "partial") && answered >= 2 &&
      v.synthesisStatus === "answered" && v.decisions.length === 1 && record(v.decisions[0]) &&
      typeof v.decisions[0].recommendation === "string") {
    const excerpt = preview(v.decisions[0].recommendation, 640);
    outcome = excerpt
      ? `Decision: ${excerpt}`
      : "Decision recorded; recommendation preview unavailable.";
  } else return invalid;
  return [outcome, `Participation: ${answered}/${v.requested} valid opinions.`, ...seats,
    `Synthesizer: ${preview(v.synthesizer, 256)} — ${v.synthesisStatus}`].join("\n");
}
