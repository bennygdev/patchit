import type { AiFailure } from "@patchit/core/ai/config";
import type { ErrorCode, ErrorDetail } from "@patchit/core/api/errors";
import { apiErrorCode, type GithubFailure } from "@patchit/core/github/failures";
import type { KeyFailure } from "@patchit/core/keys/failures";
import type { UploadError } from "@patchit/core/source/upload";
import { z } from "zod";
import { apiError } from "../http/errors.ts";

// Path parameters: IDs are checked here, so no route reads a path a client made up
export const repoParams = z.strictObject({ repoId: z.uuid() });
export const scanParams = z.strictObject({ scanId: z.uuid() });

export const NOT_FOUND = {
  repo: "There's no saved repository with that ID.",
  scan: "There's no scan with that ID.",
  noScan: "This repository has no finished scan yet. Scan it first.",
  finding: "That finding isn't in this repository's latest scan.",
  unit: "That unit of fix isn't in this repository's latest scan.",
  upload: "That upload has finished, was cancelled, or expired. Pick the folder again.",
} as const;

export const notFound = (message: string): Response => apiError("not_found", message);

export function invalid(details: readonly ErrorDetail[], message?: string): Response {
  return apiError(
    "invalid_request",
    message ?? "Some fields aren't right; details lists each one.",
    details,
  );
}

// DESIGN.md §16.2: GitHub's failures carry their own plain message, never a token or a link
export const githubError = (f: GithubFailure): Response => apiError(apiErrorCode(f), f.message);

export const keyError = (f: KeyFailure): Response => apiError(f.code, f.message);

export const aiError = (f: AiFailure): Response => apiError(f.code, f.message);

export function uploadError(e: UploadError): Response {
  const code: ErrorCode = e.code === "write_failed" ? "internal_error" : e.code;
  return apiError(code, e.message);
}
