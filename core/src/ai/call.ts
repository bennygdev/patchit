import type { ModelsResponse } from "../api/ai.ts";
import { findNetError } from "../net/errors.ts";
import { cleanLine } from "../prompts/clean.ts";

export type CallRequest = {
  readonly model: string;
  readonly system: string;
  readonly payload: string;
  readonly signal?: AbortSignal;
};

export type CallFailure =
  | { readonly kind: "rate_limited"; readonly retryAfterMs: number | null }
  | { readonly kind: "key_rejected"; readonly status: number }
  | { readonly kind: "no_credit" }
  | { readonly kind: "server"; readonly status: number | null }
  | { readonly kind: "request_refused"; readonly status: number }
  | { readonly kind: "not_allowed"; readonly message: string }
  | { readonly kind: "aborted" };

// One tool-less call (DESIGN.md §1.2, §10.2). A refusal is an answer, not an error (§10.9)
export type CallResult =
  | { readonly kind: "reply"; readonly text: string }
  | { readonly kind: "cut_off" }
  | { readonly kind: "unusable" }
  | { readonly kind: "declined"; readonly category: string | null; readonly stopsPass: boolean }
  | { readonly kind: "failed"; readonly failure: CallFailure };

export type ModelsResult =
  | { readonly ok: true; readonly models: ModelsResponse["models"] }
  | { readonly ok: false; readonly failure: CallFailure };

export interface Adapter {
  call(request: CallRequest): Promise<CallResult>;
  listModels(signal?: AbortSignal): Promise<ModelsResult>;
}

export const MAX_MODELS = 500;
// Model IDs as providers write them: claude-haiku-5-5, models/gemini-…, qwen3.5:9b
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;

export function listedModel(id: unknown, name: unknown): { id: string; name: string } | null {
  if (typeof id !== "string" || !MODEL_ID.test(id)) return null;
  const shown = typeof name === "string" ? cleanLine(name).trim().slice(0, 200) : "";
  return { id, name: shown === "" ? id : shown };
}
export const RETRY_AFTER_MAX_MS = 24 * 60 * 60 * 1000;
const CATEGORY = /^[a-z0-9_]{1,50}$/;

// A provider's category is shown to the user, so only a plain identifier passes
export function categoryOf(value: unknown): string | null {
  return typeof value === "string" && CATEGORY.test(value) ? value : null;
}

const clampMs = (ms: number): number | null =>
  Number.isFinite(ms) && ms >= 0 ? Math.min(Math.ceil(ms), RETRY_AFTER_MAX_MS) : null;

export function retryAfterMs(headers: Headers | undefined, now: Date): number | null {
  const ms = headers?.get("retry-after-ms");
  if (ms !== null && ms !== undefined && /^\d+(\.\d+)?$/.test(ms.trim())) {
    return clampMs(Number(ms));
  }
  const value = headers?.get("retry-after")?.trim();
  if (value === undefined || value === "") return null;
  if (/^\d+(\.\d+)?$/.test(value)) return clampMs(Number(value) * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : clampMs(at - now.getTime());
}

export type StatusError = {
  readonly status: number;
  readonly headers: Headers | undefined;
  readonly code: string | null;
};

// DESIGN.md §10.7: what each status means for the pass
export function failureForStatus(error: StatusError, now: Date): CallFailure {
  const { status } = error;
  if (status === 401 || status === 403) return { kind: "key_rejected", status };
  if (status === 429) {
    if (error.code === "insufficient_quota") return { kind: "no_credit" };
    return { kind: "rate_limited", retryAfterMs: retryAfterMs(error.headers, now) };
  }
  if (status === 402) return { kind: "no_credit" };
  if (status >= 500 || status === 408) return { kind: "server", status };
  return { kind: "request_refused", status };
}

const failed = (failure: CallFailure): CallResult => ({ kind: "failed", failure });

// Net errors: a timeout or a dropped line may pass; the rest are settings, so never retried
export function resultForThrown(error: unknown, signal: AbortSignal | undefined): CallResult {
  if (signal?.aborted === true) return failed({ kind: "aborted" });
  const net = findNetError(error);
  if (net === null) return failed({ kind: "server", status: null });
  if (net.code === "too_large") return { kind: "unusable" };
  if (net.code === "timeout" || net.code === "network")
    return failed({ kind: "server", status: null });
  return failed({ kind: "not_allowed", message: net.message });
}

export function failureOfResult(result: CallResult): CallFailure {
  return result.kind === "failed" ? result.failure : { kind: "server", status: null };
}
