import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_TRIAGE } from "@patchit/core/findings/triage";
import {
  fp,
  ids,
  packageFinding,
  scanExample,
  secretFinding,
  triageExample,
} from "../../test/fixtures/store/examples.ts";
import { repoStats } from "./stats.ts";

const S1 = ids.scan;
const S2 = ids.laterScan;
const S3 = "7b1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
const FAILED = "8c2d3e4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";

const kev = { kev: { dateAdded: "2026-01-02", ransomware: false }, epss: null };

// Three days: day 1 finds a KEV package and a secret; day 3 the package is gone
function history() {
  const day1 = scanExample({
    id: S1,
    startedAt: "2026-11-01T00:00:00Z",
    finishedAt: "2026-11-01T00:01:00Z",
    findings: [packageFinding(1, { threatAtScan: kev }), secretFinding(2)],
  });
  const failed = scanExample({
    id: FAILED,
    status: "failed",
    startedAt: "2026-11-02T00:00:00Z",
    finishedAt: "2026-11-02T00:00:30Z",
    findings: [],
  });
  const day2 = scanExample({
    id: S2,
    startedAt: "2026-11-03T00:00:00Z",
    finishedAt: "2026-11-03T00:01:00Z",
    findings: [
      packageFinding(1, {
        threatAtScan: kev,
        lifecycle: "persisting",
        lastSeenAt: "2026-11-03T00:00:00Z",
        lastSeenScanId: S2,
      }),
      { ...secretFinding(2), lifecycle: "persisting" },
    ],
  });
  const day3 = scanExample({
    id: S3,
    startedAt: "2026-11-05T00:00:00Z",
    finishedAt: "2026-11-05T00:01:00Z",
    findings: [
      packageFinding(1, {
        threatAtScan: kev,
        observed: false,
        lifecycle: "not_observed",
        lastSeenAt: "2026-11-03T00:00:00Z",
        lastSeenScanId: S2,
      }),
      { ...secretFinding(2), lifecycle: "persisting" },
    ],
  });
  return [day3, failed, day1, day2];
}

test("open findings per finished scan, by tier, oldest first", () => {
  const stats = repoStats(history(), EMPTY_TRIAGE);
  assert.deepEqual(
    stats.points.map((p) => [p.scanId, p.open.total, p.open.kev, p.open.leaked_secret]),
    [
      [S1, 2, 1, 1],
      [S2, 2, 1, 1],
      [S3, 1, 0, 1],
    ],
  );
  assert.equal(stats.points[0]?.at, "2026-11-01T00:01:00Z");
});

test("the median time to fix runs from first seen to when patchit found it gone", () => {
  const stats = repoStats(history(), EMPTY_TRIAGE);
  // First seen 2026-11-10T00:01 in the fixture is after day 3, so it clamps to 0 days
  assert.equal(stats.timeToFix.count, 1);
  const seen = history().map((s) => ({
    ...s,
    findings: s.findings.map((f) =>
      f.fingerprint === fp(1) ? { ...f, firstSeenAt: "2026-11-01T00:00:00Z" } : f,
    ),
  }));
  // Gone at day 3's finish, 2026-11-05T00:01, four days and a minute after first seen
  assert.equal(repoStats(seen, EMPTY_TRIAGE).timeToFix.medianDays, 4);
});

test("an ignore counts from the time it was made, not before", () => {
  const triage = {
    ...triageExample,
    ignores: triageExample.ignores.map((i) => ({
      ...i,
      createdAt: "2026-11-02T00:00:00Z",
      tierAtIgnore: "kev" as const,
    })),
  };
  const stats = repoStats(history(), triage);
  assert.deepEqual(
    stats.points.map((p) => p.open.total),
    [2, 1, 1],
  );
});

test("no finished scans give no points and no median", () => {
  assert.deepEqual(repoStats([], EMPTY_TRIAGE), {
    points: [],
    timeToFix: { medianDays: null, count: 0 },
  });
});
