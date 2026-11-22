import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { scanListResponse, scanResponse } from "@patchit/core/api/scans";
import { pkg, secret, workflow } from "../../test/fixtures/api/findings.ts";
import {
  type Api,
  addLocal,
  json,
  openApi,
  scanAndWait,
  tmpLeft,
} from "../../test/fixtures/api/harness.ts";
import { readEvents } from "../../test/fixtures/api/sse.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("a scan through the manager", () => {
  test("streams its events in order, from snapshot to stream.end, then stores the result", async () => {
    api = await openApi({ files: { "src/config.ts": "a\nb\nconst apiKey = 1;\nd\n" } });
    api.lanes.osv = [pkg()];
    api.lanes.tree = [secret()];
    api.lanes.zizmor = [workflow()];
    const held = gate();
    api.lanes.hold = held.promise;
    const repoId = await addLocal(api);
    const started = await api.call("POST", `/api/repos/${repoId}/scans`, {
      history: false,
      trigger: "user",
    });
    assert.equal(started.status, 202);
    const { scanId } = await json<{ scanId: string }>(started);
    const stream = await api.call("GET", `/api/scans/${scanId}/events`);
    assert.equal(stream.headers.get("content-type"), "text/event-stream");
    assert.equal(stream.headers.get("cache-control"), "no-store");
    const busy = await api.call("POST", `/api/repos/${repoId}/scans`, {
      history: false,
      trigger: "user",
    });
    assert.equal(await errorCode(busy), "scan_in_progress");
    assert.equal(api.s.scans.isBusy(), true);
    const reading = readEvents(stream, (e) => {
      if (e.event.event === "lane.status" && e.event.data.lane === "betterleaks") held.open();
    });
    const { events } = await reading;
    const names = events.map((e) => e.event.event);
    assert.equal(names[0], "snapshot");
    assert.equal(names.at(-1), "stream.end");
    const done = names.indexOf("scan.done");
    assert.ok(done > names.lastIndexOf("lane.status"));
    assert.deepEqual(names.slice(done - 1, done + 3), [
      "scan.status",
      "scan.done",
      "ai.progress",
      "stream.end",
    ]);
    const ids = events.map((e) => e.id);
    assert.deepEqual(
      [...ids].sort((a, b) => a - b),
      ids,
    );
    assert.equal(new Set(ids).size, ids.length);
    const last = events[done];
    assert.ok(last?.event.event === "scan.done");
    assert.deepEqual(last.event.data, {
      status: "done",
      counts: {
        open: 3,
        newSinceLast: 3,
        malicious: 0,
        kev: 0,
        tiers: { malicious: 0, kev: 0, leaked_secret: 1, likely_exploited: 0, other: 2 },
        firstScan: true,
      },
    });
    await api.s.scans.idle();
    assert.equal(api.s.scans.isBusy(), false);

    const got = scanResponse.parse(await (await api.call("GET", `/api/scans/${scanId}`)).json());
    assert.equal(got.scan.status, "done");
    assert.equal(got.scan.ai.state, "no_provider");
    assert.deepEqual(
      got.scan.lanes.map((l) => [l.lane, l.state]),
      [
        ["osv", "done"],
        ["betterleaks", "done"],
        ["betterleaks-history", "not_checked"],
        ["zizmor", "done"],
      ],
    );
    const list = scanListResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/scans`)).json(),
    );
    assert.deepEqual(
      list.scans.map((s) => [s.id, s.status, s.counts?.open]),
      [[scanId, "done", 3]],
    );
    assert.deepEqual(await tmpLeft(api), []);

    // A finished scan's stream is its snapshot, then its end
    const again = await readEvents(await api.call("GET", `/api/scans/${scanId}/events`));
    assert.deepEqual(
      again.events.map((e) => e.event.event),
      ["snapshot", "stream.end"],
    );
  });

  test("cancels a running scan and a queued one; a finished one can't be", async () => {
    api = await openApi();
    const held = gate();
    api.lanes.hold = held.promise;
    const first = await addLocal(api);
    const upload = await api.call("POST", "/api/uploads", {
      label: "notes",
      fileCount: 1,
      totalBytes: 2,
    });
    const { uploadId } = await json<{ uploadId: string }>(upload);
    const files = [{ path: "a.txt", contentBase64: Buffer.from("hi").toString("base64") }];
    await api.call("POST", `/api/uploads/${uploadId}/files`, { files });
    const run = await api.call("POST", `/api/repos/${first}/scans`, {
      history: false,
      trigger: "user",
    });
    const running = (await json<{ scanId: string }>(run)).scanId;
    const queued = await api.call("POST", `/api/uploads/${uploadId}/finish`, { history: false });
    const { scanId: waiting } = await json<{ scanId: string }>(queued);
    assert.equal((await api.call("POST", `/api/scans/${waiting}/cancel`, {})).status, 202);
    assert.equal((await api.call("POST", `/api/scans/${running}/cancel`, {})).status, 202);
    await api.s.scans.idle();
    for (const id of [running, waiting]) {
      const got = scanResponse.parse(await (await api.call("GET", `/api/scans/${id}`)).json());
      assert.equal(got.scan.status, "cancelled", id);
    }
    const finished = await api.call("POST", `/api/scans/${running}/cancel`, {});
    assert.equal(await errorCode(finished), "invalid_state");
    const unknown = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
    assert.equal(
      await errorCode(await api.call("POST", `/api/scans/${unknown}/cancel`, {})),
      "not_found",
    );
    assert.deepEqual(await tmpLeft(api), []);
  });

  test("history needs git; an upload can't be scanned again; unknown repos are 404", async () => {
    api = await openApi();
    const id = await addLocal(api);
    const history = await api.call("POST", `/api/repos/${id}/scans`, {
      history: true,
      trigger: "user",
    });
    assert.equal(history.status, 422);
    assert.equal(await errorCode(history), "invalid_state");
    const bad = await api.call("POST", `/api/repos/${id}/scans`, {
      history: false,
      trigger: "daily",
    });
    assert.equal(await errorCode(bad), "invalid_request");
    const unknown = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
    const none = await api.call("POST", `/api/repos/${unknown}/scans`, {
      history: false,
      trigger: "user",
    });
    assert.equal(await errorCode(none), "not_found");
  });

  test("scans left queued or running by a crash are marked failed at the next start", async () => {
    api = await openApi();
    const id = await addLocal(api);
    const scanId = await scanAndWait(api, id);
    await api.s.store.scans.update(id, scanId, (s) => ({ ...s, status: "running" }));
    assert.equal(await api.s.scans.recover(), 1);
    const got = scanResponse.parse(await (await api.call("GET", `/api/scans/${scanId}`)).json());
    assert.equal(got.scan.status, "failed");
    assert.equal(got.scan.error?.code, "interrupted");
  });
});
