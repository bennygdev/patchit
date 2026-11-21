import assert from "node:assert/strict";
import { test } from "node:test";
import {
  explanationExample,
  findingExample,
  ids,
  ignoreExample,
  scanSummaryExample,
  unitExample,
} from "../../test/fixtures/api.ts";
import {
  createIgnoresRequest,
  findingDetail,
  findingsResponse,
  findingView,
  IGNORE_COMMENT_MAX,
  ignore,
  MAX_BULK_FINGERPRINTS,
  TITLE_MAX,
  unitView,
} from "./findings.ts";

const detail = {
  ...findingExample,
  advisories: [
    {
      id: "GHSA-7m4q-x2fp-c9rw",
      aliases: ["CVE-2026-27104"],
      summary: "Path traversal when extracting archives",
      details: "Entries with ../ segments are written outside the target folder.",
      published: "2026-11-03T18:00:00Z",
      modified: "2026-11-19T10:00:00Z",
      references: [{ type: "ADVISORY", url: "http://example.test/advisory" }],
      severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
    },
  ],
  evidence: { lockfiles: ["pnpm-lock.yaml"] },
  excerpt: null,
  history: [{ scanId: ids.scan, at: "2026-11-21T00:01:12Z", observed: true }],
  unit: unitExample,
  explanation: explanationExample,
};

test("findings, units and ignores parse", () => {
  assert.equal(findingView.safeParse(findingExample).success, true);
  assert.equal(unitView.safeParse(unitExample).success, true);
  assert.equal(ignore.safeParse(ignoreExample).success, true);
  assert.equal(findingDetail.safeParse(detail).success, true);
  const list = {
    scan: scanSummaryExample,
    previousScanId: null,
    baseline: null,
    counts: { open: 1, ignored: 0, suppressed: 0, fixed: 0, provisionallyIgnored: 0 },
    threatAvailable: { kev: true, epss: false },
    findings: [findingExample],
    units: [unitExample],
  };
  assert.equal(findingsResponse.safeParse(list).success, true);
  // A fixed finding's unit has no open findings, and no rank
  const closedUnit = { ...unitExample, rank: null, fingerprints: [] };
  assert.equal(findingDetail.safeParse({ ...detail, unit: closedUnit }).success, true);
});

test("commit IDs are SHA-1 or SHA-256, nothing in between", () => {
  const withCommits = (commits: string[]) => ({
    ...findingExample,
    kind: "secret",
    package: null,
    secret: { ruleId: "r", description: "d", tracked: "history", commits },
  });
  assert.equal(findingView.safeParse(withCommits(["a".repeat(40)])).success, true);
  assert.equal(findingView.safeParse(withCommits(["b".repeat(64)])).success, true);
  for (const bad of ["a".repeat(39), "a".repeat(50), "A".repeat(40), "a".repeat(65)]) {
    assert.equal(findingView.safeParse(withCommits([bad])).success, false, bad);
  }
});

test("findings refuse unknown fields, including a secret value", () => {
  assert.equal(findingView.safeParse({ ...findingExample, match: "AKIA…" }).success, false);
  assert.equal(findingDetail.safeParse({ ...detail, raw: "x" }).success, false);
  const secret = {
    ruleId: "aws-access-token",
    description: "AWS access key ID",
    tracked: "tracked",
    commits: [],
    value: "AKIA…",
  };
  assert.equal(findingView.safeParse({ ...findingExample, secret }).success, false);
});

test("titles, IDs and enums keep their limits", () => {
  const long = { ...findingExample, title: "x".repeat(TITLE_MAX + 1) };
  assert.equal(findingView.safeParse(long).success, false);
  assert.equal(findingView.safeParse({ ...findingExample, tier: "urgent" }).success, false);
  assert.equal(findingView.safeParse({ ...findingExample, unitId: "05D2" }).success, false);
  assert.equal(findingView.safeParse({ ...findingExample, rank: 0 }).success, false);
});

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
