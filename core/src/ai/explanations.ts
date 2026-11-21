import { z } from "zod";
import {
  AI_PAYLOAD_MAX_CHARS,
  aiBaseUrl,
  type Explanation,
  explanationOutput,
  modelId,
} from "../api/ai.ts";
import { isoTime, providerId, unitId } from "../api/common.ts";
import { apiErrorBody } from "../api/errors.ts";
import type { UnitExplanation } from "../findings/ai-suggestion.ts";

// DESIGN.md §12.3: explanations.json's record per unit; `stale` is derived, never stored
export const storedExplanation = z.strictObject({
  inputHash: z.string().regex(/^[0-9a-f]{64}$/),
  provider: providerId,
  model: modelId,
  baseUrl: aiBaseUrl,
  trainsOnInput: z.boolean(),
  createdAt: isoTime,
  state: z.enum(["current", "declined", "failed", "invalid_output"]),
  output: explanationOutput.nullable(),
  declined: z
    .strictObject({
      category: z.string().min(1).max(100).nullable(),
      message: z.string().min(1).max(500),
    })
    .nullable(),
  error: apiErrorBody.nullable(),
  sentSystemPromptVersion: z.int().positive(),
  sentPayload: z.string().min(1).max(AI_PAYLOAD_MAX_CHARS),
});
export type StoredExplanation = z.infer<typeof storedExplanation>;

export const explanationsFile = z.strictObject({
  schema: z.literal(1),
  units: z.record(unitId, storedExplanation),
});
export type ExplanationsFile = z.infer<typeof explanationsFile>;

// DESIGN.md §10.7: a unit is skipped when nothing it would send has changed. A decline is kept
// too: the same payload to the same model would be declined again
export function isUnchanged(previous: StoredExplanation | null, inputHash: string): boolean {
  if (previous === null || previous.inputHash !== inputHash) return false;
  return previous.state === "current" || previous.state === "declined";
}

// A failed attempt never replaces a good explanation of the same inputs
export function keepOrReplace(
  previous: StoredExplanation | null,
  next: StoredExplanation,
): StoredExplanation {
  const worse = next.state === "failed" || next.state === "invalid_output";
  const same = previous?.inputHash === next.inputHash && previous.state === "current";
  return worse && same && previous !== null ? previous : next;
}

export function stateOf(
  record: StoredExplanation,
  currentInputHash: string | null,
): Explanation["state"] {
  const changed = currentInputHash !== null && currentInputHash !== record.inputHash;
  return record.state === "current" && changed ? "stale" : record.state;
}

export function toExplanation(
  unit: string,
  record: StoredExplanation,
  currentInputHash: string | null,
): Explanation {
  return {
    unitId: unit,
    state: stateOf(record, currentInputHash),
    provider: record.provider,
    model: record.model,
    createdAt: record.createdAt,
    trainsOnInput: record.trainsOnInput,
    output: record.output,
    declined: record.declined,
    error: record.error,
  };
}

// DESIGN.md §3.11, §10.10: the label is the output's only effect, and only from a current one
export function unitExplanationOf(
  record: StoredExplanation,
  currentInputHash: string | null,
): UnitExplanation {
  return {
    state: stateOf(record, currentInputHash),
    inputHash: record.inputHash,
    findings: record.output?.findings ?? [],
  };
}
