import assert from "node:assert/strict";
import { test } from "node:test";
import { errorCode } from "../api/errors.ts";
import { NetError } from "../net/errors.ts";
import {
  apiErrorCode,
  failure,
  type GithubFailureCode,
  netFailure,
  statusFailure,
} from "./failures.ts";
import { hasNextPage } from "./rest.ts";
import { scrub } from "./scrub.ts";

const NOW = Date.parse("2026-11-21T03:00:00.000Z");
const answer = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers });

test("scrub removes known secrets, token shapes and the paths and queries of links", () => {
  const text =
    "device 3584d830 with Bearer ghu_abc123 and github_pat_11ZZ_x then " +
    "https://codeload.github.com/o/r/legacy.tar.gz/main?token=AAB5 ghr_q";
  const out = scrub(text, ["3584d830", undefined, "ab"]);
  assert.equal(
    out,
    "device [redacted] with Bearer [redacted] and [redacted] then " +
      "https://codeload.github.com/[link] [redacted]",
  );
  assert.equal(scrub("x".repeat(600)).length, 501);
});

test("failure scrubs both its message and its detail", () => {
  const failed = failure("upstream", "saw ghs_secret1", {
    detail: "keyring: TOPSECRET",
    secrets: ["TOPSECRET"],
  });
  assert.equal(failed.message, "saw [redacted]");
  assert.equal(failed.detail, "keyring: [redacted]");
});

test("every failure code maps to an error code the API contract has", () => {
  const codes: GithubFailureCode[] = [
    "github_app_not_configured",
    "not_connected",
    "sign_in_again",
    "token_rejected",
    "forbidden",
    "rate_limited",
    "not_found",
    "empty_repository",
    "invalid_name",
    "store_unavailable",
    "managed_externally",
    "upstream",
    "network",
  ];
  for (const code of codes) {
    assert.ok(errorCode.safeParse(apiErrorCode(failure(code, "m"))).success, code);
  }
});

test("rate limits: retry-after first, then x-ratelimit-reset, then a minute", () => {
  const reset = String(NOW / 1000 + 600);
  const secondary = statusFailure(answer(403, { "retry-after": "30" }), NOW);
  assert.equal(secondary.retryAt, new Date(NOW + 30_000).toISOString());
  const primary = statusFailure(
    answer(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }),
    NOW,
  );
  assert.equal(primary.code, "rate_limited");
  assert.equal(primary.retryAt, new Date(NOW + 600_000).toISOString());
  assert.equal(statusFailure(answer(429), NOW).retryAt, new Date(NOW + 60_000).toISOString());
  const odd = statusFailure(
    answer(403, { "retry-after": "soon", "x-ratelimit-remaining": "9" }),
    NOW,
  );
  assert.equal(odd.code, "forbidden");
});

test("statuses map to plain failures", () => {
  assert.equal(statusFailure(answer(401), NOW).code, "token_rejected");
  assert.equal(statusFailure(answer(404), NOW).code, "not_found");
  assert.equal(statusFailure(answer(409), NOW).code, "empty_repository");
  assert.equal(statusFailure(answer(502), NOW).code, "upstream");
  assert.match(statusFailure(answer(502), NOW).message, /HTTP 502/);
});

test("network errors become failures without their host's path; other errors are bugs", () => {
  const timeout = new NetError("timeout", "github-api", "api.github.com", "github-api: slow");
  const failed = netFailure(new Error("wrapped", { cause: timeout }), []);
  assert.equal(failed.code, "network");
  assert.equal(failed.message, "GitHub didn't answer in time. Try again later.");
  const refused = new NetError("redirect_not_allowed", "github-tarball", "api.github.com", "no");
  assert.equal(netFailure(refused, []).code, "upstream");
  assert.throws(() => netFailure(new TypeError("bug"), []), /bug/);
});

test("only a rel=next entry in the Link header counts as another page", () => {
  const link =
    '<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=5>; rel="last"';
  assert.equal(hasNextPage(link), true);
  assert.equal(hasNextPage('<https://api.github.com/x?page=1>; rel="prev"'), false);
  assert.equal(hasNextPage('<https://api.github.com/x?next=1>; rel="last"'), false);
  assert.equal(hasNextPage(null), false);
});
