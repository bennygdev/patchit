import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientErrorCode } from "./client.ts";
import { ApiError, clientFailure } from "./failure.ts";
import { shouldRetry } from "./query-client.ts";
import { isUnder, queryKeys } from "./query-keys.ts";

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

test("Forget drops the repository's own reads, and only those", () => {
  const [one, two] = [
    "6acab32a-9a1c-4f01-b754-62db46c29f61",
    "7f1c2a9e-1b2c-4d3e-8f4a-5b6c7d8e9f01",
  ];
  const gone = queryKeys.repo(one);
  assert.equal(isUnder(queryKeys.stats(one), gone), true);
  assert.equal(isUnder(queryKeys.repo(one), gone), true);
  assert.equal(isUnder(queryKeys.repos, gone), false);
  assert.equal(isUnder(queryKeys.stats(two), gone), false);
});
