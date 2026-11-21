import assert from "node:assert/strict";
import { test } from "node:test";
import { aiPassExample, laneExample, scanDetailExample } from "../../test/fixtures/api.ts";
import { scanEvent, scanEventName } from "./events.ts";

test("each event parses with its own data", () => {
  const events = [
    { event: "snapshot", data: scanDetailExample },
    { event: "scan.status", data: { status: "running", at: "2026-11-21T00:00:05Z" } },
    {
      event: "source.progress",
      data: { phase: "download", bytes: 1024, entries: 0, totalBytes: null },
    },
    { event: "lane.status", data: laneExample },
    { event: "ai.progress", data: { ...aiPassExample, currentUnitId: "05d25480b2d4bb64" } },
    { event: "scan.done", data: { status: "done", counts: null } },
    { event: "stream.end", data: {} },
  ];
  for (const event of events) assert.equal(scanEvent.safeParse(event).success, true, event.event);
  assert.equal(scanEventName.options.length, events.length);
});

test("events refuse unknown names and fields", () => {
  assert.equal(scanEvent.safeParse({ event: "lane.log", data: {} }).success, false);
  assert.equal(scanEvent.safeParse({ event: "stream.end", data: { bye: 1 } }).success, false);
  const data = { status: "done", counts: null, findings: [] };
  assert.equal(scanEvent.safeParse({ event: "scan.done", data }).success, false);
});
