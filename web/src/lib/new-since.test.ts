import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindingCounts } from "@patchit/core/api/common";
import type { ScanSummary } from "@patchit/core/api/scans";
import {
  firstScanIds,
  newSinceText,
  onFirstScan,
  repoNewText,
  scanCountText,
  tallyText,
} from "./new-since.ts";

const counts = (open: number, newSinceLast: number): FindingCounts => ({
  open,
  newSinceLast,
  malicious: 0,
  kev: 0,
});

const scan = (
  id: string,
  repoId: string,
  status: ScanSummary["status"],
  startedAt: string,
): Pick<ScanSummary, "id" | "repoId" | "status" | "startedAt"> => ({
  id,
  repoId,
  status,
  startedAt,
});

test("each repository's oldest finished scan is its first; failed and running ones don't count", () => {
  const ids = firstScanIds([
    scan("a3", "a", "done", "2026-11-22T10:00:00Z"),
    scan("a2", "a", "done", "2026-11-21T10:00:00Z"),
    scan("a1", "a", "failed", "2026-11-20T10:00:00Z"),
    scan("b2", "b", "running", "2026-11-22T09:00:00Z"),
    scan("b1", "b", "done", "2026-11-22T08:00:00Z"),
    scan("c1", "c", "cancelled", "2026-11-22T08:00:00Z"),
  ]);
  assert.deepEqual([...ids].sort(), ["a2", "b1"]);
});

test("two scans started at the same moment break the tie by ID, as the server does", () => {
  const ids = firstScanIds([
    scan("y", "a", "done", "2026-11-21T10:00:00Z"),
    scan("x", "a", "done", "2026-11-21T10:00:00Z"),
  ]);
  assert.deepEqual([...ids], ["x"]);
});

type RepoBits = Parameters<typeof onFirstScan>[0];
const last = (id: string, status: ScanSummary["status"]) => ({ id, status });
const base = (scanId: string, isFirstScan: boolean) => ({
  scanId,
  setAt: "2026-11-21T10:00:00Z",
  isFirstScan,
});

test("a repository is on its first scan when its newest finished scan is the first", () => {
  const first: RepoBits = {
    lastScan: last("s1", "done"),
    baseline: base("s1", true),
    counts: counts(15, 15),
  };
  assert.equal(onFirstScan(first), true);
  const second: RepoBits = {
    lastScan: last("s2", "done"),
    baseline: base("s1", true),
    counts: counts(15, 2),
  };
  assert.equal(onFirstScan(second), false);
  const moved: RepoBits = {
    lastScan: last("s2", "done"),
    baseline: base("s2", false),
    counts: counts(15, 0),
  };
  assert.equal(onFirstScan(moved), false);
  assert.equal(onFirstScan({ lastScan: null, baseline: null, counts: null }), false);
});

test("while a newer scan runs or after it failed, all new is read as the first scan", () => {
  const running: RepoBits = {
    lastScan: last("s2", "running"),
    baseline: base("s1", true),
    counts: counts(15, 15),
  };
  assert.equal(onFirstScan(running), true);
  const failed: RepoBits = {
    lastScan: last("s3", "failed"),
    baseline: base("s1", true),
    counts: counts(15, 2),
  };
  assert.equal(onFirstScan(failed), false);
});

test("a scan row says first scan instead of a new count", () => {
  assert.equal(
    scanCountText({ status: "done", counts: counts(15, 15) }, true),
    "15 open, first scan",
  );
  assert.equal(scanCountText({ status: "done", counts: counts(15, 3) }, false), "15 open, 3 new");
  assert.equal(scanCountText({ status: "done", counts: counts(15, 0) }, false), "15 open");
  assert.equal(scanCountText({ status: "failed", counts: null }, false), "No results");
  assert.equal(scanCountText({ status: "running", counts: null }, false), "—");
});

test("the header's tally has no new count on a first scan", () => {
  assert.deepEqual(tallyText(15, 15, true), {
    line: "15 open findings. First scan.",
    short: "15 open. First scan.",
  });
  assert.deepEqual(tallyText(15, 3, false), {
    line: "15 open findings, 3 new since the last scan.",
    short: "15 open, 3 new.",
  });
  assert.deepEqual(tallyText(1, 0, false), { line: "1 open finding.", short: "1 open." });
});

test("the Repositories chip is hidden on a first scan and when nothing is new", () => {
  assert.equal(repoNewText(counts(15, 3), "user", false), "3 new since last scan");
  assert.equal(repoNewText(counts(15, 3), "daily", false), "3 new since yesterday");
  assert.equal(repoNewText(counts(15, 15), "user", true), null);
  assert.equal(repoNewText(counts(15, 0), "user", false), null);
  assert.equal(repoNewText(null, null, false), null);
});

test("the baseline's filter item names its day, and the year only when it isn't this one", () => {
  const now = new Date("2026-11-22T12:00:00Z");
  assert.equal(newSinceText("2026-11-22T10:46:00Z", now), "New since 22 Nov");
  assert.equal(newSinceText("2025-06-03T10:46:00Z", now), "New since 3 Jun 2025");
});
