import { z } from "zod";
import { modelId } from "../../api/ai.ts";
import { type AiPassState, aiPassState, isoTime, providerId, unitId } from "../../api/common.ts";
import { type ApiErrorBody, apiErrorBody } from "../../api/errors.ts";
import type { AiPassStatus } from "../../api/scans.ts";

// DESIGN.md §10.7 (default): what "Explain the rest" adds to a scan's cap
export const EXPLAIN_MORE_UNITS = 50;
export const MAX_QUEUE = 10_000;

// DESIGN.md §12.3: the scan file's `ai`, so a pass survives a restart where it stopped
export const passState = z.strictObject({
  state: aiPassState,
  provider: providerId.nullable(),
  model: modelId.nullable(),
  // Units with open findings that needed an explanation at the start, in unit rank order
  queue: z.array(unitId).max(MAX_QUEUE),
  next: z.int().min(0),
  // The units this scan may send: ai.maxUnitsPerScan, plus 50 per "Explain the rest"
  limit: z.int().min(0),
  explained: z.int().min(0),
  declined: z.int().min(0),
  // Failed and invalid_output units
  failed: z.int().min(0),
  // Units found unchanged when their turn came, which cost nothing and don't count to the cap
  skipped: z.int().min(0),
  retries: z.int().min(0),
  backoffMs: z.int().min(0),
  pausedUntil: isoTime.nullable(),
  firstUnitId: unitId.nullable(),
  error: apiErrorBody.nullable(),
  updatedAt: isoTime,
});
export type PassState = z.infer<typeof passState>;

export const ACTIVE_STATES: readonly AiPassState[] = ["queued", "running", "paused_rate_limit"];

export function isActive(s: PassState): boolean {
  return ACTIVE_STATES.includes(s.state);
}

export function freshPass(
  state: AiPassState,
  now: Date,
  error: ApiErrorBody | null = null,
): PassState {
  return {
    state,
    provider: null,
    model: null,
    queue: [],
    next: 0,
    limit: 0,
    explained: 0,
    declined: 0,
    failed: 0,
    skipped: 0,
    retries: 0,
    backoffMs: 0,
    pausedUntil: null,
    firstUnitId: null,
    error,
    updatedAt: now.toISOString(),
  };
}

export const sentOf = (s: PassState): number => s.explained + s.declined + s.failed;

// DESIGN.md §16.4: every status, events included, says why the pass stopped and what's left
export function passStatus(s: PassState): AiPassStatus {
  return {
    state: s.state,
    provider: s.provider,
    model: s.model,
    done: sentOf(s) + s.skipped,
    total: Math.min(s.queue.length, s.limit + s.skipped),
    declined: s.declined,
    failed: s.failed,
    remaining: remainingOf(s),
    pausedUntil: s.pausedUntil,
    firstUnitId: s.firstUnitId,
    error: s.error,
  };
}

export function remainingOf(s: PassState): number {
  return Math.max(0, s.queue.length - s.next);
}

export function currentUnitOf(s: PassState): string | null {
  return s.state === "running" ? (s.queue[s.next] ?? null) : null;
}
