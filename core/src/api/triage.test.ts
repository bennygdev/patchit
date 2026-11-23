import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "../../test/fixtures/api.ts";
import { createIgnoresRequest, IGNORE_COMMENT_MAX, MAX_BULK_FINGERPRINTS } from "./triage.ts";

const ignoreBody = {
  fingerprints: [ids.fingerprint],
  reason: "false_positive",
  justification: null,
  comment: "The match is a placeholder in a test fixture.",
  expiry: { kind: "none" },
  fromAiSuggestion: true,
};

test("an ignore request parses", () => {
  assert.equal(createIgnoresRequest.safeParse(ignoreBody).success, true);
  const dated = { ...ignoreBody, expiry: { kind: "date", date: "2026-12-31" } };
  assert.equal(createIgnoresRequest.safeParse(dated).success, true);
});

test("false positive and not affected need a comment", () => {
  const result = createIgnoresRequest.safeParse({ ...ignoreBody, comment: null });
  assert.equal(result.success, false);
  assert.deepEqual(result.error?.issues[0]?.path, ["comment"]);
  const blank = createIgnoresRequest.safeParse({ ...ignoreBody, comment: "   " });
  assert.equal(blank.success, false);
  const long = { ...ignoreBody, comment: "x".repeat(IGNORE_COMMENT_MAX + 1) };
  assert.equal(createIgnoresRequest.safeParse(long).success, false);
  const optional = { ...ignoreBody, reason: "no_time", comment: null };
  assert.equal(createIgnoresRequest.safeParse(optional).success, true);
});

test("a justification is required for not affected, and only for it", () => {
  const notAffected = { ...ignoreBody, reason: "not_affected" };
  const missing = createIgnoresRequest.safeParse(notAffected);
  assert.deepEqual(missing.error?.issues[0]?.path, ["justification"]);
  const given = { ...notAffected, justification: "component_not_present" };
  assert.equal(createIgnoresRequest.safeParse(given).success, true);
  const stray = { ...ignoreBody, justification: "component_not_present" };
  assert.equal(createIgnoresRequest.safeParse(stray).success, false);
});

test("bulk ignores take 1 to 1,000 fingerprints", () => {
  assert.equal(createIgnoresRequest.safeParse({ ...ignoreBody, fingerprints: [] }).success, false);
  const many = Array.from({ length: MAX_BULK_FINGERPRINTS + 1 }, () => ids.fingerprint);
  assert.equal(
    createIgnoresRequest.safeParse({ ...ignoreBody, fingerprints: many }).success,
    false,
  );
  const extra = { ...ignoreBody, scope: "repo" };
  assert.equal(createIgnoresRequest.safeParse(extra).success, false);
});
