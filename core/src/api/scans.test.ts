import assert from "node:assert/strict";
import { test } from "node:test";
import { laneExample, scanDetailExample, scanSummaryExample } from "../../test/fixtures/api.ts";
import {
  aiResumeRequest,
  laneStatus,
  MAX_SKIPPED_LISTED,
  scanDetail,
  scanSummary,
  startScanRequest,
} from "./scans.ts";

test("a scan summary and detail parse", () => {
  assert.equal(scanSummary.safeParse(scanSummaryExample).success, true);
  assert.equal(scanDetail.safeParse(scanDetailExample).success, true);
});

test("scans refuse unknown fields, in nested objects too", () => {
  assert.equal(scanDetail.safeParse({ ...scanDetailExample, extra: 1 }).success, false);
  const source = { ...scanSummaryExample.source, token: "x" };
  assert.equal(scanSummary.safeParse({ ...scanSummaryExample, source }).success, false);
});

test("a failed lane carries a message and a known action", () => {
  const failed = {
    ...laneExample,
    state: "failed",
    findings: null,
    error: { message: "OSV-Scanner timed out after 10 minutes.", action: "retry" },
  };
  assert.equal(laneStatus.safeParse(failed).success, true);
  const unknownAction = { ...failed, error: { message: "x", action: "ignore" } };
  assert.equal(laneStatus.safeParse(unknownAction).success, false);
});

test("the skipped list is capped", () => {
  const skipped = Array.from({ length: MAX_SKIPPED_LISTED + 1 }, (_, i) => ({
    path: `link-${i}`,
    reason: "symlink",
  }));
  assert.equal(scanDetail.safeParse({ ...scanDetailExample, skipped }).success, false);
});

test("scan requests are checked", () => {
  assert.equal(startScanRequest.safeParse({ history: true, trigger: "verify" }).success, true);
  assert.equal(startScanRequest.safeParse({ history: true, trigger: "daily" }).success, false);
  assert.equal(aiResumeRequest.safeParse({ extraUnits: 50 }).success, true);
  assert.equal(aiResumeRequest.safeParse({ extraUnits: 1001 }).success, false);
  assert.equal(aiResumeRequest.safeParse({ extraUnits: 1.5 }).success, false);
});
