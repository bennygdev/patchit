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
import { findingDetail } from "./finding-detail.ts";
import { findingsResponse, findingView, TITLE_MAX, unitView } from "./findings.ts";
import { ignore } from "./triage.ts";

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
