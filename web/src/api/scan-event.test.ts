import assert from "node:assert/strict";
import { test } from "node:test";
import type { LaneStatus, ScanDetail } from "@patchit/core/api/scans";
import { applyScanEvent, withReadDetail } from "./scan-event.ts";

const queued: ScanDetail = {
  id: "aea969c0-9533-454e-807d-d124fe97399d",
  repoId: "6acab32a-9a1c-4f01-b754-62db46c29f61",
  status: "queued",
  trigger: "user",
  startedAt: "2026-11-21T10:00:00.000Z",
  finishedAt: null,
  source: { kind: "local", label: "repo", ref: null, commit: null, history: false },
  counts: null,
  error: null,
  lanes: [],
  data: { osv: { mode: "online", databaseAt: null }, kev: null, epss: null },
  repoConfigs: [],
  repoConfigsCount: 0,
  skipped: [],
  skippedCount: 0,
  notes: [],
  ai: {
    state: "off",
    provider: null,
    model: null,
    done: 0,
    total: 0,
    declined: 0,
    failed: 0,
    remaining: 0,
    pausedUntil: null,
    firstUnitId: null,
    error: null,
  },
};

const lane = (name: LaneStatus["lane"], state: LaneStatus["state"]): LaneStatus => ({
  lane: name,
  scanner: name === "osv" ? "osv-scanner" : name === "zizmor" ? "zizmor" : "betterleaks",
  version: "1.0.0",
  state,
  findings: state === "done" ? 2 : null,
  partial: false,
  reason: null,
  error: null,
  notParsed: [],
  notParsedUnnamed: 0,
  startedAt: null,
  finishedAt: null,
});

test("lanes missing from the snapshot are added, in lane order", () => {
  let scan = applyScanEvent(null, { event: "snapshot", data: queued });
  for (const name of ["zizmor", "osv", "betterleaks-history", "betterleaks"] as const) {
    scan = applyScanEvent(scan, { event: "lane.status", data: lane(name, "queued") });
  }
  assert.deepEqual(
    scan?.lanes.map((l) => l.lane),
    ["osv", "betterleaks", "betterleaks-history", "zizmor"],
  );
  scan = applyScanEvent(scan, { event: "lane.status", data: lane("osv", "done") });
  assert.equal(scan?.lanes.length, 4);
  assert.equal(scan?.lanes[0]?.state, "done");
  assert.equal(scan?.lanes[0]?.findings, 2);
});

test("events before the snapshot change nothing", () => {
  assert.equal(applyScanEvent(null, { event: "lane.status", data: lane("osv", "done") }), null);
});

test("the detail read after scan.done replaces the scan but keeps the stream's AI pass", () => {
  const live = { ...queued, ai: { ...queued.ai, state: "running" as const, done: 3 } };
  const read: ScanDetail = {
    ...queued,
    status: "done",
    data: {
      osv: { mode: "online", databaseAt: null },
      kev: { catalogVersion: "2026.11.20", fetchedAt: "2026-11-21T10:00:01.000Z" },
      epss: null,
    },
  };
  const next = withReadDetail(live, read);
  assert.equal(next.status, "done");
  assert.equal(next.data.kev?.catalogVersion, "2026.11.20");
  assert.equal(next.ai.done, 3);
  assert.equal(withReadDetail(null, read), read);
});
