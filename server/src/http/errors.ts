import { type ErrorCode, type ErrorDetail, errorCodesByStatus } from "@patchit/core/api/errors";

export const MESSAGES = {
  noSession: "Open the link patchit printed when it started.",
  forbiddenHost: "Open patchit at the address it printed: 127.0.0.1 or localhost, with its port.",
  forbiddenOrigin: "This request came from another page. Use patchit from its own tab.",
  notFound: "There's nothing at this address.",
  methodNotAllowed: "This address doesn't take that method.",
  internal: "Something went wrong inside patchit. Try again; the log has the details.",
} as const;

export function statusOf(code: ErrorCode): number {
  for (const [status, codes] of Object.entries(errorCodesByStatus)) {
    if (codes.some((known) => known === code)) return Number(status);
  }
  throw new TypeError(`No status for error code ${code}`);
}

// DESIGN.md §16.2: every failure is this JSON shape, with the status its code belongs to
export function apiError(
  code: ErrorCode,
  message: string,
  details: readonly ErrorDetail[] = [],
): Response {
  const body = JSON.stringify({ error: { code, message, details } });
  return new Response(body, {
    status: statusOf(code),
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
