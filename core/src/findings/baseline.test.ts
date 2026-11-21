import assert from "node:assert/strict";
import { test } from "node:test";
import { notObserved, pkg, SCANS, stored } from "../../test/fixtures/findings/builders.ts";
import { previousFinishedScan, resolveBaseline, type ScanRef, setBaseline } from "./baseline.ts";
import { createResolutions } from "./triage.ts";

const scans: ScanRef[] = [
  {
    id: SCANS.three,
    status: "done",
    startedAt: "2026-11-03T00:00:00Z",
    finishedAt: "2026-11-03T00:01:00Z",
  },
  {
    id: SCANS.one,
    status: "failed",
    startedAt: "2026-11-01T00:00:00Z",
    finishedAt: "2026-11-01T00:01:00Z",
  },
  {
    id: SCANS.two,
    status: "done",
    startedAt: "2026-11-02T00:00:00.000Z",
    finishedAt: "2026-11-02T00:01:00Z",
  },
  { id: SCANS.four, status: "cancelled", startedAt: "2026-11-04T00:00:00Z", finishedAt: null },
];

test("the previous finished scan skips failed and cancelled ones", () => {
  assert.equal(previousFinishedScan(scans, SCANS.three)?.id, SCANS.two);
  assert.equal(previousFinishedScan(scans, SCANS.four)?.id, SCANS.three);
  assert.equal(previousFinishedScan(scans, SCANS.two), null);
  assert.equal(previousFinishedScan(scans, "55555555-5555-4555-8555-555555555555"), null);
});

test("the baseline is the first finished scan until the user sets another", () => {
  assert.deepEqual(resolveBaseline(scans, null), {
    scanId: SCANS.two,
    setAt: "2026-11-02T00:01:00Z",
    isFirstScan: true,
  });
  const set = setBaseline(scans, SCANS.three, new Date("2026-11-05T00:00:00Z"));
  assert.ok(set.ok);
  assert.deepEqual(resolveBaseline(scans, set.value), {
    scanId: SCANS.three,
    setAt: "2026-11-05T00:00:00.000Z",
    isFirstScan: false,
  });
  assert.equal(
    setBaseline(scans, SCANS.one, new Date("2026-11-05T00:00:00Z")).ok,
    false,
    "a failed scan",
  );
  // A baseline whose scan is gone falls back to the first scan
  const gone = { schema: 1 as const, scanId: SCANS.four, setAt: "2026-11-05T00:00:00Z" };
  assert.equal(resolveBaseline(scans, gone)?.scanId, SCANS.two);
  assert.equal(resolveBaseline([], null), null);
});

test("resolutions are only for not-observed findings", () => {
  const gone = notObserved(pkg({ name: "gone" }));
  const here = stored(pkg({ name: "here" }));
  const findings = new Map([
    [gone.fingerprint, gone],
    [here.fingerprint, here],
  ]);
  const now = new Date("2026-11-21T00:00:00Z");
  const ok = createResolutions([gone.fingerprint, gone.fingerprint], findings, now);
  assert.deepEqual(ok, {
    ok: true,
    resolutions: [{ fingerprint: gone.fingerprint, ids: gone.ids, resolvedAt: now.toISOString() }],
  });
  const refused = createResolutions(
    [gone.fingerprint, here.fingerprint, "0".repeat(64)],
    findings,
    now,
  );
  assert.deepEqual(refused, {
    ok: false,
    notFound: ["0".repeat(64)],
    notObserved: [here.fingerprint],
  });
});
