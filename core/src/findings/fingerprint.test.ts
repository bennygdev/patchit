import assert from "node:assert/strict";
import { test } from "node:test";
import { pkg, secret, workflow } from "../../test/fixtures/findings/builders.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import {
  fingerprintOf,
  fingerprintParts,
  isScanPath,
  packageIds,
  primaryIdOf,
  secretOccurrences,
  workflowAnchor,
} from "./fingerprint.ts";
import { reportedFinding } from "./schema.ts";

test("hashes the fixed array as JSON, pinned to a known value", () => {
  const fp = fingerprintOf({
    kind: "package",
    ecosystem: "npm",
    name: "lodash",
    version: "4.17.20",
    path: "package-lock.json",
    primaryId: "GHSA-35jh-r3h4-6jhm",
  });
  assert.deepEqual(fp, {
    ok: true,
    value: "bcc69cdc04ece5f5dd50565d0b185918c47091e19ea6c9d3ece58e74f994bf90",
  });
});

test("the same input gives the same fingerprint, whatever the scanner version", () => {
  assert.equal(pkg().fingerprint, pkg().fingerprint);
  assert.equal(
    pkg({ scannerVersion: "2.7.1" }).fingerprint,
    pkg({ scannerVersion: "9.9.9" }).fingerprint,
  );
  assert.notEqual(pkg().fingerprint, pkg({ version: "1.0.1" }).fingerprint);
  assert.notEqual(pkg().fingerprint, pkg({ path: "web/package-lock.json" }).fingerprint);
});

test("moving a secret to another line changes nothing", () => {
  assert.equal(secret({ line: 3 }).fingerprint, secret({ line: 300 }).fingerprint);
  assert.notEqual(secret().fingerprint, secret({ occurrence: 1 }).fingerprint);
});

test("a fake secret never reaches the fingerprint's inputs or the finding", () => {
  const planted = fakeSecret("sk_live", "_FAKE4242424242424242424242");
  // Betterleaks with --redact=100 swaps every copy of the secret inside Match
  const rawMatch = `stripeKey = "${planted}"`;
  const redactedMatch = rawMatch.replaceAll(planted, "REDACTED");
  const parts = fingerprintParts({
    kind: "secret",
    ruleId: "stripe-access-token",
    path: "src/pay.ts",
    redactedMatch,
    occurrence: 0,
  });
  assert.ok(parts.ok);
  assert.ok(parts.value.every((part) => !part.includes(planted)));
  const finding = secret({ redactedMatch });
  assert.ok(!JSON.stringify(finding).includes(planted));
  assert.equal(reportedFinding.safeParse(finding).success, true);
});

test("refuses a match that wasn't redacted, and paths that aren't relative", () => {
  const raw = fingerprintOf({
    kind: "secret",
    ruleId: "generic-api-key",
    path: "a.ts",
    redactedMatch: 'key = "sk_live_FAKE"',
    occurrence: 0,
  });
  assert.equal(raw.ok, false);
  for (const path of ["/home/u/repo/a.ts", "C:/repo/a.ts", "a\\b.ts", "../a.ts", "a//b", ""]) {
    assert.equal(isScanPath(path), false, path);
    const result = fingerprintOf({ kind: "workflow", ruleId: "r", path, anchor: "1" });
    assert.equal(result.ok, false, path);
  }
  assert.equal(isScanPath("e\u0301.ts"), false, "not NFC");
  assert.equal(isScanPath(".github/workflows/ci.yml"), true);
});

test("primaryId: a MAL- record wins, else the lowest record ID by code point", () => {
  assert.equal(primaryIdOf(["GHSA-zzzz", "MAL-2026-9", "GHSA-aaaa"]), "MAL-2026-9");
  assert.equal(primaryIdOf(["PYSEC-2026-1", "GHSA-q", "GHSA-B"]), "GHSA-B");
  assert.equal(primaryIdOf([]), null);
});

test("ids: primaryId, then the other records, then aliases, without repeats", () => {
  assert.deepEqual(packageIds(["GHSA-b", "GHSA-a"], ["CVE-2026-1", "GHSA-b", "CVE-2026-1"]), {
    primaryId: "GHSA-a",
    ids: ["GHSA-a", "GHSA-b", "CVE-2026-1"],
  });
});

test("occurrence counts repeats per file, rule, match and source, by line then column", () => {
  const hit = { path: "a.ts", ruleId: "r", redactedMatch: "REDACTED", source: "tree" };
  const occurrences = secretOccurrences([
    { ...hit, line: 9, column: 1 },
    { ...hit, line: 2, column: 8 },
    { ...hit, line: 2, column: 3 },
    { ...hit, line: 2, column: 3, source: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090" },
    { ...hit, line: 1, column: 1, path: "b.ts" },
  ]);
  assert.deepEqual(occurrences, [2, 1, 0, 0, 0]);
});

test("a workflow's anchor is its route, else its start line", () => {
  assert.equal(
    workflowAnchor(
      [{ Key: "jobs" }, { Key: "build" }, { Key: "steps" }, { Index: 2 }, { Key: "uses" }],
      14,
    ),
    "jobs/build/steps/2/uses",
  );
  assert.equal(workflowAnchor(null, 14), "14");
  assert.equal(workflowAnchor([], null), "");
  assert.notEqual(
    workflow({ line: 10 }).fingerprint,
    workflow({ route: ["jobs", "test"] }).fingerprint,
  );
});
