import { z } from "zod";
import { uuid } from "./common.ts";

// DESIGN.md §16.2: every code the API can answer with, by status
export const errorCodesByStatus = {
  400: ["invalid_request", "invalid_path"],
  401: ["no_session"],
  403: ["forbidden_host", "forbidden_origin"],
  404: ["not_found"],
  405: ["method_not_allowed"],
  409: [
    "scan_in_progress",
    "consent_required",
    "consent_mismatch",
    "key_managed_externally",
    "reupload_required",
    "already_exists",
    "github_not_connected",
    "provider_not_configured",
    "key_missing",
  ],
  413: ["payload_too_large", "upload_limit"],
  415: ["unsupported_media_type"],
  422: ["invalid_state"],
  500: ["internal_error"],
  502: ["upstream_error", "invalid_token"],
  503: ["key_store_unavailable", "scanner_unavailable", "github_app_not_configured"],
} as const;

export const errorCode = z.enum(Object.values(errorCodesByStatus).flat());
export type ErrorCode = z.infer<typeof errorCode>;

// invalid_request lists each issue without the values sent; already_exists names the saved repo
export const errorDetail = z.union([
  z.strictObject({ path: z.string().max(200), problem: z.string().max(500) }),
  z.strictObject({ repoId: uuid }),
]);
export type ErrorDetail = z.infer<typeof errorDetail>;

export const errorResponse = z.strictObject({
  error: z.strictObject({
    code: errorCode,
    message: z.string().min(1).max(500),
    details: z.array(errorDetail).max(100),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

// The short error that scans, lanes and device flows carry (DESIGN.md §16.4, ApiErrorBody)
export const apiErrorBody = z.strictObject({
  code: z.string().min(1).max(100),
  message: z.string().min(1).max(500),
});
export type ApiErrorBody = z.infer<typeof apiErrorBody>;
