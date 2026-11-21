import type { ErrorCode } from "../api/errors.ts";
import { findNetError } from "../net/errors.ts";
import { scrub } from "./scrub.ts";

export type GithubFailureCode =
  | "github_app_not_configured"
  | "not_connected"
  | "sign_in_again"
  | "token_rejected"
  | "forbidden"
  | "rate_limited"
  | "not_found"
  | "empty_repository"
  | "invalid_name"
  | "store_unavailable"
  | "managed_externally"
  | "upstream"
  | "network";

// Every expected failure; message is for people, detail only for the server's log
export type GithubFailure = {
  readonly ok: false;
  readonly code: GithubFailureCode;
  readonly message: string;
  readonly retryAt: string | null;
  readonly detail: string | null;
};

type Secrets = readonly (string | undefined)[];

type Extra = { retryAt?: string | null; detail?: string | null; secrets?: Secrets };

export function failure(
  code: GithubFailureCode,
  message: string,
  extra: Extra = {},
): GithubFailure {
  const secrets = extra.secrets ?? [];
  const detail = extra.detail ?? null;
  return {
    ok: false,
    code,
    message: scrub(message, secrets),
    retryAt: extra.retryAt ?? null,
    detail: detail === null ? null : scrub(detail, secrets),
  };
}

// DESIGN.md §16.2 and §16.6: the API code the server answers with for each failure
const API_CODES: Readonly<Record<GithubFailureCode, ErrorCode>> = {
  github_app_not_configured: "github_app_not_configured",
  not_connected: "github_not_connected",
  sign_in_again: "github_not_connected",
  token_rejected: "invalid_token",
  forbidden: "upstream_error",
  rate_limited: "upstream_error",
  not_found: "not_found",
  empty_repository: "invalid_state",
  invalid_name: "invalid_request",
  store_unavailable: "key_store_unavailable",
  managed_externally: "key_managed_externally",
  upstream: "upstream_error",
  network: "upstream_error",
};

export function apiErrorCode(failed: GithubFailure): ErrorCode {
  return API_CODES[failed.code];
}

export const MESSAGES = {
  notConfigured:
    "No GitHub App is set up. Add your own app's client ID in Settings, or paste a fine-grained token.",
  notConnected: "GitHub isn't connected. Connect GitHub in Settings.",
  signInAgain: "Your GitHub sign-in has ended. Connect GitHub again.",
  rejected: "GitHub rejected the token. Connect GitHub again, or paste a new token.",
  forbidden: "GitHub refused access. Check that the app or token can read this repository.",
  notFound:
    "GitHub couldn't find it, or patchit can't see it. Check the repository is selected for the app or token.",
  empty: "This repository has no commits yet, so there's nothing to scan.",
  invalidName: "That owner, repository or ref name isn't one patchit puts in a GitHub address.",
  storeUnavailable: "There's nowhere to keep the GitHub token. Set PATCHIT_GITHUB_TOKEN instead.",
  managed: "The GitHub token comes from PATCHIT_GITHUB_TOKEN or a secret file. Change it there.",
  shape: "GitHub answered in a shape patchit doesn't expect. Try again later.",
} as const;

const NET_MESSAGES: Readonly<Record<string, string>> = {
  timeout: "GitHub didn't answer in time. Try again later.",
  too_large: "GitHub's answer was larger than patchit accepts.",
  network: "Couldn't reach GitHub. Check the connection and try again.",
};

// Network errors become failures; anything else is a bug and is thrown on
export function netFailure(error: unknown, secrets: Secrets): GithubFailure {
  const net = findNetError(error);
  if (net === null) throw error;
  const message = NET_MESSAGES[net.code] ?? "patchit refused a GitHub answer that broke its rules.";
  const code = net.code === "network" || net.code === "timeout" ? "network" : "upstream";
  return failure(code, message, { detail: net.message, secrets });
}

const DIGITS = /^[0-9]{1,12}$/;
const DEFAULT_RETRY_MS = 60_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

// GitHub's REST docs: retry-after first; else x-ratelimit-reset once remaining is 0
function rateLimitRetryAt(headers: Headers, now: number, status: number): string | null {
  const retryAfter = headers.get("retry-after");
  if (retryAfter !== null && DIGITS.test(retryAfter)) return iso(now + Number(retryAfter) * 1000);
  if (headers.get("x-ratelimit-remaining") === "0") {
    const reset = headers.get("x-ratelimit-reset");
    if (reset !== null && DIGITS.test(reset)) return iso(Math.max(now, Number(reset) * 1000));
    return iso(now + DEFAULT_RETRY_MS);
  }
  return status === 429 ? iso(now + DEFAULT_RETRY_MS) : null;
}

export function statusFailure(response: Response, now: number): GithubFailure {
  const { status } = response;
  const retryAt =
    status === 403 || status === 429 ? rateLimitRetryAt(response.headers, now, status) : null;
  if (retryAt !== null) {
    const message = `GitHub's rate limit was reached. Try again after ${retryAt}.`;
    return failure("rate_limited", message, { retryAt });
  }
  if (status === 401) return failure("token_rejected", MESSAGES.rejected);
  if (status === 403) return failure("forbidden", MESSAGES.forbidden);
  if (status === 404 || status === 422) return failure("not_found", MESSAGES.notFound);
  if (status === 409) return failure("empty_repository", MESSAGES.empty);
  return failure("upstream", `GitHub answered with HTTP ${status}. Try again later.`);
}
