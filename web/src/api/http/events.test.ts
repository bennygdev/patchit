import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScanEvent } from "@patchit/core/api/events";
import type { ScanDetail } from "@patchit/core/api/scans";
import type { ApiResult, StreamState } from "../client.ts";
import { clientFailure } from "../failure.ts";
import { type EventSourceLike, MAX_QUIET_ERRORS, type StreamDeps, watchEvents } from "./events.ts";
import type { BugReport } from "./request.ts";

const scanId = "8a1f3c2e-4b5d-4e6f-8a7b-9c0d1e2f3a4b";
const repoId = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";

const snapshot = {
  id: scanId,
  repoId,
  status: "done",
  trigger: "user",
  startedAt: "2026-11-21T08:00:00Z",
  finishedAt: "2026-11-21T08:01:00Z",
  source: { kind: "local", label: "site", ref: null, commit: null, history: false },
  counts: {
    open: 1,
    newSinceLast: 0,
    malicious: 0,
    kev: 0,
    tiers: { malicious: 0, kev: 0, leaked_secret: 0, likely_exploited: 0, other: 1 },
    firstScan: false,
  },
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
} satisfies ScanDetail;

class FakeSource implements EventSourceLike {
  readyState = 0;
  closed = false;
  readonly url: string;
  private readonly listeners = new Map<string, ((event: Event) => void)[]>();

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close() {
    this.closed = true;
    this.readyState = 2;
  }

  emit(type: string, data: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  fail(readyState: number) {
    this.readyState = readyState;
    for (const listener of this.listeners.get("error") ?? []) listener(new Event("error"));
  }
}

function harness(probe: () => Promise<ApiResult<unknown>>) {
  const sources: FakeSource[] = [];
  const bugs: BugReport[] = [];
  const waits: { ms: number; run: () => void }[] = [];
  const events: ScanEvent[] = [];
  const states: StreamState[] = [];
  const deps: StreamDeps = {
    open: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    probe,
    reportBug: (bug) => bugs.push(bug),
    wait: (ms, run) => {
      waits.push({ ms, run });
      return () => {};
    },
  };
  const stop = watchEvents(
    `/api/scans/${scanId}/events`,
    deps,
    (e) => events.push(e),
    (s) => states.push(s),
  );
  const last = () => sources.at(-1) ?? assert.fail("no source opened");
  return { sources, bugs, waits, events, states, stop, last };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const scanOk = async (): Promise<ApiResult<unknown>> => ({ ok: true, data: null });

test("events are parsed per name, and stream.end closes the stream", async () => {
  const h = harness(scanOk);
  h.last().emit("snapshot", snapshot);
  h.last().emit("scan.status", { status: "running", at: "2026-11-21T08:00:05Z" });
  h.last().emit("stream.end", {});
  assert.deepEqual(
    h.events.map((e) => e.event),
    ["snapshot", "scan.status", "stream.end"],
  );
  assert.deepEqual(h.states, [{ kind: "live" }, { kind: "ended" }]);
  assert.equal(h.last().closed, true);
  assert.equal(h.last().url, `/api/scans/${scanId}/events`);
});

test("an event that doesn't match its schema closes the stream as a bug", async () => {
  const h = harness(scanOk);
  h.last().emit("lane.status", { lane: "osv", state: "exploded" });
  h.last().emit("snapshot", snapshot);
  assert.deepEqual(h.events, []);
  assert.equal(h.bugs.length, 1);
  assert.deepEqual(h.states, [{ kind: "failed", failure: clientFailure("bad_response", 200) }]);
  assert.equal(h.last().closed, true);
});

test("an unnamed message is a bug, since the server names every event", async () => {
  const h = harness(scanOk);
  h.last().emit("message", { status: "running" });
  assert.equal(h.bugs.length, 1);
  assert.equal(h.states[0]?.kind, "failed");
});

test("a refused stream asks the API why, and shows that failure", async () => {
  const noSession = {
    status: 401,
    error: { code: "no_session" as const, message: "Open the link.", details: [] },
  };
  const h = harness(async () => ({ ok: false, failure: noSession }));
  h.last().fail(2);
  await settle();
  assert.deepEqual(h.states, [{ kind: "failed", failure: noSession }]);
  assert.equal(h.waits.length, 0);
});

test("a dropped stream is reopened after a pause when the scan is still there", async () => {
  const h = harness(scanOk);
  h.last().emit("snapshot", snapshot);
  h.last().fail(2);
  await settle();
  assert.deepEqual(h.states.at(-1), { kind: "reconnecting" });
  assert.equal(h.waits[0]?.ms, 1000);
  h.waits[0]?.run();
  assert.equal(h.sources.length, 2);
  h.last().emit("snapshot", snapshot);
  assert.deepEqual(h.states.at(-1), { kind: "live" });
});

test("the browser's own retries are left alone until too many fail in a row", async () => {
  let probes = 0;
  const h = harness(async () => {
    probes += 1;
    return { ok: false, failure: clientFailure("unreachable") };
  });
  for (let i = 1; i < MAX_QUIET_ERRORS; i += 1) h.last().fail(0);
  assert.equal(probes, 0);
  assert.equal(h.last().closed, false);
  h.last().fail(0);
  await settle();
  assert.equal(probes, 1);
  assert.deepEqual(h.states.at(-1), { kind: "failed", failure: clientFailure("unreachable") });
});

test("stopping closes the stream and ignores anything after", async () => {
  const h = harness(scanOk);
  h.stop();
  h.last().emit("snapshot", snapshot);
  assert.equal(h.last().closed, true);
  assert.deepEqual(h.events, []);
});
