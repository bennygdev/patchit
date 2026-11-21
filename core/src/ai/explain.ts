import type { ExplanationOutput } from "../api/ai.ts";
import type { Adapter, CallFailure } from "./call.ts";
import type { ResolvedAi } from "./config.ts";
import type { StoredExplanation } from "./explanations.ts";
import { parseReply } from "./output.ts";
import type { Prepared } from "./prepare.ts";

export type UnitOutcome =
  | { readonly kind: "explained"; readonly model: string; readonly output: ExplanationOutput }
  | {
      readonly kind: "declined";
      readonly model: string;
      readonly category: string | null;
      readonly stopsPass: boolean;
    }
  | { readonly kind: "invalid"; readonly model: string }
  | { readonly kind: "failed"; readonly model: string; readonly failure: CallFailure };

// DESIGN.md §10.7: an invalid reply (bad JSON, a schema violation, a cut-off) is retried once
export const INVALID_REPLY_TRIES = 2;

async function attempt(
  adapter: Adapter,
  prepared: Prepared,
  model: string,
  signal: AbortSignal | undefined,
): Promise<UnitOutcome> {
  for (let tries = 0; tries < INVALID_REPLY_TRIES; tries++) {
    const result = await adapter.call({
      model,
      system: prepared.system,
      payload: prepared.payload,
      ...(signal === undefined ? {} : { signal }),
    });
    if (result.kind === "declined") return { ...result, kind: "declined", model };
    if (result.kind === "failed") return { kind: "failed", model, failure: result.failure };
    if (result.kind === "reply") {
      const parsed = parseReply(result.text, prepared.refs);
      if (parsed.ok) return { kind: "explained", model, output: parsed.output };
    }
  }
  return { kind: "invalid", model };
}

// DESIGN.md §10.9: an Anthropic refusal is retried once on the user's fallback model, if set
export async function explainPrepared(
  prepared: Prepared,
  adapter: Adapter,
  resolved: ResolvedAi,
  signal?: AbortSignal,
): Promise<UnitOutcome> {
  const first = await attempt(adapter, prepared, resolved.model, signal);
  const fallback = resolved.fallbackModel;
  const retry =
    first.kind === "declined" &&
    resolved.provider === "anthropic" &&
    fallback !== null &&
    fallback !== resolved.model;
  return retry ? attempt(adapter, prepared, fallback, signal) : first;
}

// DESIGN.md §10.9: shown as this, with the category when the provider gave one
export function declinedMessage(category: string | null): string {
  const named = category === null ? "" : ` (${category})`;
  return `This model declined${named}. Try another model, or copy the fix prompt into your own agent.`;
}

const INVALID_MESSAGE =
  "The model's answer wasn't in the expected form, twice. Try again, or try another model.";

// Plain words for the user; never the provider's own message or body (DESIGN.md §16.2)
// The automatic pass waits and tries again by itself; a manual call leaves that to the user
export function failureMessage(failure: CallFailure, call: "pass" | "manual" = "pass"): string {
  switch (failure.kind) {
    case "rate_limited":
      return call === "pass"
        ? "The provider is limiting requests. patchit will try again later."
        : "The provider is limiting requests. Try again in a minute.";
    case "key_rejected":
      return `The provider rejected the key (${failure.status}). Check it in Settings.`;
    case "no_credit":
      return "The provider says the account has no credit or quota left.";
    case "server":
      return failure.status === null
        ? "patchit couldn't reach the provider, or it didn't answer in time."
        : `The provider had an error (${failure.status}). Try again later.`;
    case "request_refused":
      return `The provider refused the request (${failure.status}). Check the model name in Settings.`;
    case "not_allowed":
      return failure.message;
    case "aborted":
      return "The request was stopped.";
  }
}

export function recordOf(
  outcome: UnitOutcome,
  prepared: Prepared,
  resolved: ResolvedAi,
  now: Date,
): StoredExplanation {
  const base = {
    inputHash: prepared.inputHash,
    provider: resolved.provider,
    model: outcome.model,
    baseUrl: resolved.baseUrl,
    trainsOnInput: prepared.trainsOnInput,
    createdAt: now.toISOString(),
    output: null,
    declined: null,
    error: null,
    sentSystemPromptVersion: prepared.systemVersion,
    sentPayload: prepared.payload,
  };
  switch (outcome.kind) {
    case "explained":
      return { ...base, state: "current", output: outcome.output };
    case "declined":
      return {
        ...base,
        state: "declined",
        declined: { category: outcome.category, message: declinedMessage(outcome.category) },
      };
    case "invalid":
      return {
        ...base,
        state: "invalid_output",
        error: { code: "upstream_error", message: INVALID_MESSAGE },
      };
    case "failed":
      return {
        ...base,
        state: "failed",
        error: { code: "upstream_error", message: failureMessage(outcome.failure) },
      };
  }
}
