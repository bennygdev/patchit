import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { testPins } from "../../test/fixtures/install/test-pins.ts";
import { osvDone } from "../../test/fixtures/scan/fakes.ts";
import type { OsvLaneRequest, OsvLaneResult } from "../scanners/osv/lane.ts";
import { runOsvWithPolicy } from "./osv.ts";

const NOW = Date.parse("2026-11-21T08:00:00Z");
const base = {
  pins: testPins({}),
  platform: null,
  scannersDir: "/x",
  osvCacheDir: "/x/osv",
  scanRoot: "/x/root",
};
const failed = (failure: string): OsvLaneResult =>
  ({
    state: "failed",
    failure,
    message: failure,
    action: "retry",
    ecosystems: [],
  }) as OsvLaneResult;

// Answers each run in turn and records the mode it was asked for
function lane(...answers: OsvLaneResult[]) {
  const modes: OsvLaneRequest["mode"][] = [];
  const run = async (req: OsvLaneRequest) => {
    modes.push(req.mode);
    const next = answers.shift();
    if (next === undefined) throw new Error("one run too many");
    return next;
  };
  return { run, modes };
}

const policy = (
  settings: { mode: "online" | "offline"; lastDownloadAt: string | null },
  l: ReturnType<typeof lane>,
) => runOsvWithPolicy(base, settings, l.run, {}, () => NOW);

describe("OSV-Scanner's online and offline runs", () => {
  test("online: one run, no database date", async () => {
    const l = lane(osvDone());
    const run = await policy({ mode: "online", lastDownloadAt: null }, l);
    assert.deepEqual(l.modes, [{ kind: "online" }]);
    assert.deepEqual([run.downloadedAt, run.databaseAt], [null, null]);
  });

  test("offline and stale: download, and record when", async () => {
    const l = lane(osvDone());
    const run = await policy({ mode: "offline", lastDownloadAt: "2026-11-19T00:00:00Z" }, l);
    assert.deepEqual(l.modes, [{ kind: "offline", download: true }]);
    assert.equal(run.downloadedAt, "2026-11-21T08:00:00.000Z");
    assert.equal(run.databaseAt, run.downloadedAt);
  });

  test("a failed download runs once more on the cache", async () => {
    for (const failure of ["download_failed", "network"]) {
      const l = lane(failed(failure), osvDone());
      const run = await policy({ mode: "offline", lastDownloadAt: null }, l);
      assert.deepEqual(l.modes, [
        { kind: "offline", download: true },
        { kind: "offline", download: false },
      ]);
      assert.deepEqual([run.result.state, run.downloadedAt], ["done", null]);
    }
  });

  test("fresh: no download, unless an ecosystem is missing, then once", async () => {
    const fresh = { mode: "offline" as const, lastDownloadAt: "2026-11-21T01:00:00Z" };
    const quiet = lane(osvDone());
    const kept = await policy(fresh, quiet);
    assert.deepEqual(quiet.modes, [{ kind: "offline", download: false }]);
    assert.equal(kept.databaseAt, fresh.lastDownloadAt);

    const missing = lane(failed("offline_db_missing"), osvDone());
    const fetched = await policy(fresh, missing);
    assert.deepEqual(missing.modes, [
      { kind: "offline", download: false },
      { kind: "offline", download: true },
    ]);
    assert.equal(fetched.downloadedAt, "2026-11-21T08:00:00.000Z");

    const stillMissing = lane(failed("offline_db_missing"), failed("download_failed"));
    const gaveUp = await policy(fresh, stillMissing);
    assert.equal(stillMissing.modes.length, 2);
    assert.deepEqual([gaveUp.result.state, gaveUp.downloadedAt], ["failed", null]);
  });

  test("other failures and a cancel aren't retried", async () => {
    for (const result of [failed("timed_out"), { state: "cancelled" } as const]) {
      const l = lane(result);
      await policy({ mode: "offline", lastDownloadAt: null }, l);
      assert.equal(l.modes.length, 1);
    }
  });
});
