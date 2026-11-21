import type { ApiFailure, ApiResult, ClientErrorCode } from "./client.ts";

export const CLIENT_MESSAGES: Record<ClientErrorCode, string> = {
  unreachable:
    "patchit's server didn't answer. Check that patchit is still running, then try again.",
  bad_response:
    "patchit's server sent an answer this page can't read. Reload the page; if it happens again, please report it.",
  not_built: "This build of patchit's server can't do this yet.",
  file_unreadable: "A file in the folder couldn't be read. Pick the folder again.",
  cancelled: "The upload was cancelled, so nothing was scanned.",
};

export function clientFailure(code: ClientErrorCode, status = 0, message?: string): ApiFailure {
  return { status, error: { code, message: message ?? CLIENT_MESSAGES[code], details: [] } };
}

export function failed<T>(failure: ApiFailure): ApiResult<T> {
  return { ok: false, failure };
}

// TanStack Query's error channel: hooks throw this so a screen reads query.error.failure
export class ApiError extends Error {
  readonly failure: ApiFailure;

  constructor(failure: ApiFailure) {
    super(failure.error.message);
    this.name = "ApiError";
    this.failure = failure;
  }
}

export function unwrap<T>(result: ApiResult<T>): T {
  if (result.ok) return result.data;
  throw new ApiError(result.failure);
}

// A thrown value that isn't an ApiError is a bug in the page; it's shown as a bad answer
export function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(clientFailure("bad_response"));
}
