import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientErrorCode } from "./client.ts";
import { ApiError, clientFailure } from "./failure.ts";
import { shouldRetry } from "./query-client.ts";

const server = (status: number, code: string) =>
  new ApiError({ status, error: { code: code as ClientErrorCode, message: "x", details: [] } });

test("reads retry only when the server may answer differently next time", () => {
  assert.equal(shouldRetry(0, new ApiError(clientFailure("unreachable"))), true);
  assert.equal(shouldRetry(1, server(500, "internal_error")), true);
  assert.equal(shouldRetry(0, server(502, "upstream_error")), true);
  assert.equal(shouldRetry(2, new ApiError(clientFailure("unreachable"))), false);
});

test("a 4xx, a 503 or an answer the page can't read is never retried", () => {
  for (const [status, code] of [
    [400, "invalid_request"],
    [401, "no_session"],
    [404, "not_found"],
    [404, "not_built"],
    [409, "consent_required"],
    [503, "key_store_unavailable"],
    [200, "bad_response"],
  ] as const) {
    assert.equal(shouldRetry(0, server(status, code)), false, code);
  }
  assert.equal(shouldRetry(0, new Error("a bug")), false);
});
