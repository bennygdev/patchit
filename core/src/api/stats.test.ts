import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "../../test/fixtures/api.ts";
import { exportQuery, statsResponse } from "./stats.ts";

test("statistics parse, and refuse unknown fields", () => {
  const open = { total: 10, malicious: 1, kev: 1, leaked_secret: 2, likely_exploited: 1, other: 5 };
  const body = {
    points: [{ scanId: ids.scan, at: "2026-11-21T00:01:12Z", open }],
    timeToFix: { medianDays: 4.5, count: 6 },
  };
  assert.equal(statsResponse.safeParse(body).success, true);
  const extra = { ...body, timeToFix: { ...body.timeToFix, sentTo: "nowhere" } };
  assert.equal(statsResponse.safeParse(extra).success, false);
});

test("export takes json or sarif, and latest or a scan ID", () => {
  assert.equal(exportQuery.safeParse({ format: "sarif", scan: "latest" }).success, true);
  assert.equal(exportQuery.safeParse({ format: "json", scan: ids.scan }).success, true);
  assert.equal(exportQuery.safeParse({ format: "csv", scan: "latest" }).success, false);
  assert.equal(exportQuery.safeParse({ format: "json", scan: "previous" }).success, false);
});
