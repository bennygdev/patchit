import assert from "node:assert/strict";
import { test } from "node:test";
import { waitUntil } from "../../test/fixtures/daily/fakes.ts";
import {
  type Before,
  DAY,
  HOUR,
  localAt,
  POLL,
  repoIds,
  withDaily,
} from "../../test/fixtures/daily/setup.ts";

const [one, two] = repoIds;
const first = localAt(one, "2026-11-01T00:00:00Z");
const repos = [first, localAt(two, "2026-11-02T00:00:00Z")];
const START = "2026-11-21T09:00:00.000Z";

test("a first start with no daily.json runs at once, then waits a day", async () => {
  await withDaily({ repos }, async ({ store, time, threat, queue, job, waitForRuns }) => {
    await job.start();
    assert.equal(time.nextDelay, 0);
    await time.advance(0);
    await waitForRuns(1);
    assert.equal(threat.refreshes, 1);
    assert.deepEqual(
      queue.calls.map((c) => [c.repoId, c.trigger, c.history]),
      [
        [one, "daily", false],
        [two, "daily", false],
      ],
    );
    const file = await store.daily.get();
    assert.ok(file.kind === "ok");
    assert.equal(file.value.lastRunAt, START);
    assert.equal(file.value.nextRunAt, "2026-11-22T09:00:00.000Z");
    assert.deepEqual(
      file.value.lastResult.map((r) => [r.repoId, r.ok, r.error]),
      [
        [one, true, null],
        [two, true, null],
      ],
    );
    await waitUntil(() => time.timerCount === 1, "the timer to be armed again");
    assert.equal(time.nextDelay, HOUR);
    const status = await job.status();
    assert.deepEqual(
      { ...status, lastResult: status.lastResult.length },
      {
        enabled: true,
        running: false,
        lastRunAt: START,
        nextRunAt: "2026-11-22T09:00:00.000Z",
        lastResult: 2,
      },
    );
  });
});

test("a fresh last run waits until 24 hours have passed, then every 24 hours", async () => {
  const lastRunAt = new Date(new Date(START).getTime() - 2 * HOUR).toISOString();
  const before: Before = async (store) => {
    await store.daily.put({ schema: 1, lastRunAt, nextRunAt: null, lastResult: [] });
  };
  await withDaily({ repos, before }, async ({ time, job, summaries, waitForRuns }) => {
    await job.start();
    assert.equal(time.nextDelay, HOUR);
    for (let hour = 1; hour < 22; hour++) {
      await time.advance(HOUR);
      assert.equal(summaries.length, 0, `no run after ${hour} hours`);
      // Re-arming reads settings first, so a busy machine can take a moment
      await waitUntil(() => time.timerCount === 1, "the hourly timer");
      assert.equal(time.timerCount, 1, "timers never pile up");
    }
    await time.advance(HOUR);
    await waitForRuns(1);
    assert.equal(summaries[0]?.startedAt, "2026-11-22T07:00:00.000Z");
    // One hour at a time, each re-arm awaited, so no timer is set after the clock moved on
    for (let hour = 1; hour < 24; hour++) {
      await waitUntil(() => time.timerCount === 1, "the timer to be armed again");
      await time.advance(HOUR);
    }
    assert.equal(summaries.length, 1);
    await waitUntil(() => time.timerCount === 1, "the last hourly timer");
    await time.advance(HOUR);
    await waitForRuns(2);
    assert.equal(summaries[1]?.startedAt, "2026-11-23T07:00:00.000Z");
    await waitUntil(() => time.timerCount === 1, "one timer after the second run");
  });
});

test("a last run in the future (the clock went back) counts as stale", async () => {
  const before: Before = async (store) => {
    await store.daily.put({
      schema: 1,
      lastRunAt: "2027-06-01T00:00:00.000Z",
      nextRunAt: null,
      lastResult: [],
    });
  };
  await withDaily({ repos, before }, async ({ time, job, waitForRuns }) => {
    await job.start();
    assert.equal(time.nextDelay, 0);
    await time.advance(0);
    await waitForRuns(1);
  });
});

test("runNow during a run returns the running one", async () => {
  await withDaily(
    { repos: [first], behaviour: () => ({ kind: "held" }) },
    async ({ time, queue, job, summaries }) => {
      const first = job.runNow();
      await waitUntil(() => queue.heldCount === 1, "the scan to be queued");
      const second = job.runNow();
      assert.equal(first, second);
      assert.equal((await job.status()).running, true);
      await waitUntil(() => time.timerCount === 1, "the scan wait to poll");
      await queue.releaseAll();
      await time.advance(POLL);
      const summary = await first;
      assert.equal(summary.results[0]?.outcome, "scanned");
      assert.equal(queue.calls.length, 1);
      assert.equal(summaries.length, 1);
      assert.equal((await job.status()).running, false);
    },
  );
});

test("a busy queue makes the run wait instead of failing", async () => {
  await withDaily({ repos }, async ({ time, threat, queue, job }) => {
    queue.busy = true;
    const run = job.runNow();
    await waitUntil(() => threat.refreshes === 1 && time.timerCount === 1, "the run to wait");
    for (let i = 0; i < 3; i++) {
      await time.advance(POLL);
      await waitUntil(() => time.timerCount === 1, "the next poll");
    }
    assert.equal(queue.calls.length, 0);
    queue.busy = false;
    await time.advance(POLL);
    const summary = await run;
    assert.deepEqual(
      summary.results.map((r) => r.outcome),
      ["scanned", "scanned"],
    );
    assert.ok(queue.calls.every((c) => !c.busy));
  });
});

test("stop cancels the timer, and a stopped run writes nothing", async () => {
  await withDaily(
    { repos, behaviour: () => ({ kind: "held" }) },
    async ({ store, time, queue, job, summaries }) => {
      await job.start();
      assert.equal(time.timerCount, 1);
      await job.stop();
      assert.equal(time.timerCount, 0);
      await time.advance(2 * DAY);
      assert.equal(queue.calls.length, 0);
      const run = job.runNow();
      await waitUntil(() => queue.heldCount === 1, "the first scan");
      await job.stop();
      const summary = await run;
      assert.equal(summary.stopped, true);
      assert.equal(queue.calls.length, 1, "the second repository isn't queued");
      assert.equal((await store.daily.get()).kind, "missing");
      assert.equal(summaries.length, 0);
      assert.equal(time.timerCount, 0);
    },
  );
});

test("turned off, the job doesn't run on its timer but looks again hourly", async () => {
  const before: Before = async (store) => {
    await store.settings.update((s) => ({ ...s, daily: { enabled: false } }));
  };
  await withDaily({ repos, before }, async ({ store, time, job, summaries, waitForRuns }) => {
    await job.start();
    await time.advance(0);
    await waitUntil(() => time.timerCount === 1, "the hourly look");
    assert.equal(time.nextDelay, HOUR);
    assert.equal(summaries.length, 0);
    const status = await job.status();
    assert.equal(status.enabled, false);
    assert.equal(status.nextRunAt, null);
    await store.settings.update((s) => ({ ...s, daily: { enabled: true } }));
    await time.advance(HOUR);
    await waitForRuns(1);
  });
});

test("starting again while the first start is still reading leaves one timer", async () => {
  await withDaily({ repos }, async ({ time, job }) => {
    const firstStart = job.start();
    await job.stop();
    await job.start();
    await firstStart;
    assert.equal(time.timerCount, 1);
  });
});
