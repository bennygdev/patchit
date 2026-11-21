import { AI_REASON_MAX, type ExplanationState } from "../api/ai.ts";
import { clip } from "./format.ts";
import type { IgnoreInput } from "./ignores.ts";
import { type MatchFields, matchesRecord } from "./match.ts";
import type { DismissedSuggestion } from "./triage.ts";

export type AiSuggestion = { kind: "false_positive"; reason: string };

export type UnitExplanation = {
  state: ExplanationState;
  inputHash: string;
  findings: readonly { fingerprint: string; likelyFalsePositive: boolean; reason: string }[];
};

const NO_REASON = "The AI explanation marked this as a likely false positive.";

// DESIGN.md §3.11: a label from the current explanation, until dismissed for that explanation
export function aiSuggestionFor(
  f: MatchFields,
  explanation: UnitExplanation | null,
  dismissed: readonly DismissedSuggestion[],
): AiSuggestion | null {
  if (explanation === null || explanation.state !== "current") return null;
  const entry = explanation.findings.find(
    (e) => e.likelyFalsePositive && matchesRecord(f, { fingerprint: e.fingerprint, ids: [] }),
  );
  if (entry === undefined) return null;
  const wasDismissed = dismissed.some(
    (d) =>
      d.inputHash === explanation.inputHash &&
      matchesRecord(f, { fingerprint: d.fingerprint, ids: [] }),
  );
  if (wasDismissed) return null;
  const reason = entry.reason.trim();
  return {
    kind: "false_positive",
    reason: reason === "" ? NO_REASON : clip(reason, AI_REASON_MAX),
  };
}

// Confirm: a normal false_positive ignore, its comment pre-filled for the user to review
export function confirmDraft(suggestion: AiSuggestion): IgnoreInput {
  return {
    reason: "false_positive",
    justification: null,
    comment: suggestion.reason,
    expiry: { kind: "none" },
    fromAiSuggestion: true,
  };
}

// Dismiss: remembered against this explanation, so a new explanation can suggest again
export function dismissal(
  fingerprint: string,
  explanation: Pick<UnitExplanation, "inputHash">,
  now: Date,
): DismissedSuggestion {
  return { fingerprint, inputHash: explanation.inputHash, at: now.toISOString() };
}
