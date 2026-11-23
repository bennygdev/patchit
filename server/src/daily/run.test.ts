import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { type AtomicFs, nodeAtomicFs } from "@patchit/core/fs/atomic-write";
import { type Behaviour, uploadRepo, waitUntil } from "../../test/fixtures/daily/fakes.ts";
import { localAt, POLL, repoIds, withDaily } from "../../test/fixtures/daily/setup.ts";
import { githubRepo } from "../../test/fixtures/store/examples.ts";
import { dailyFile } from "../store/state-files.ts";

const [a, b, c, d] = repoIds;

test("uploads and GitHub repos without a connection are skipped with a reason", async () => {
  const repos = [
    githubRepo(a),
    uploadRepo(b),
    localAt(c, "2026-11-04T00:00:00Z"),
    uploadRepo(d, false),
  ];
  await withDaily({ repos }, async ({ store, queue, job, github }) => {
    github.connected = false;
    const summary = await job.runNow();
    assert.deepEqual(
      queue.calls.map((call) => call.repoId),
      [c],
    );
    assert.deepEqual(
      summary.results.map((r) => [
        r.repoId,
        r.outcome,
        r.outcome === "scanned" ? null : r.error.code,
      ]),
      [
        [a, "skipped", "github_not_connected"],
        [b, "skipped", "reupload_required"],
        [c, "scanned", null],
      ],
    );
    const file = await store.daily.get();
    assert.ok(file.kind === "ok");
    assert.deepEqual(file.value.lastResult[0], {
      repoId: a,
      ok: false,
      scanId: null,
      error: {
        code: "github_not_connected",
        message: "Connect GitHub in Settings to re-scan this repository.",
      },
    });
    assert.equal(file.value.lastResult.length, 3, "a repo with the daily switch off isn't listed");
  });
});

test("a failed scan is recorded and the others still run", async () => {
  const plans: Record<string, Behaviour> = {
    [a]: { kind: "failed", message: "OSV-Scanner isn't installed. Install it from Settings." },
    [b]: { kind: "throw" },
    [c]: { kind: "refuse", reason: "not_found" },
    [d]: { kind: "cancelled" },
  };
  const repos = [a, b, c, d].map((id, i) => localAt(id, `2026-11-0${i + 1}T00:00:00Z`));
  const extra = localAt("55555555-5555-4555-8555-555555555555", "2026-11-09T00:00:00Z");
  await withDaily(
    { repos: [...repos, extra], behaviour: (id) => plans[id] ?? { kind: "done" } },
    async ({ store, queue, job }) => {
      const summary = await job.runNow();
      assert.equal(queue.calls.length, 5);
      assert.deepEqual(
        summary.results.map((r) => r.outcome),
        ["failed", "failed", "failed", "failed", "scanned"],
      );
      const file = await store.daily.get();
      assert.ok(file.kind === "ok");
      const [failed, thrown, gone, cancelled, ok] = file.value.lastResult;
      assert.deepEqual(failed?.error, {
        code: "scanner_unavailable",
        message: "OSV-Scanner isn't installed. Install it from Settings.",
      });
      assert.ok(failed?.scanId !== null);
      assert.equal(thrown?.error?.code, "internal_error");
      assert.doesNotMatch(JSON.stringify(file.value), /someone|secret|ghp_/);
      assert.equal(gone?.error?.code, "not_found");
      assert.equal(cancelled?.error?.code, "cancelled");
      assert.equal(ok?.ok, true);
    },
  );
});

test("a run refreshes threat data, then offline databases, then re-scans", async () => {
  const log: string[] = [];
  await withDaily(
    {
      repos: [localAt(a, "2026-11-01T00:00:00Z")],
      before: async (store) => {
        await store.settings.update((s) => ({ ...s, osv: { mode: "offline" } }));
      },
      deps: {
        refreshOsvOffline: async () => {
          log.push("osv");
          return { ok: true, downloadedAt: "2026-11-21T09:00:30.000Z" };
        },
      },
    },
    async ({ store, threat, queue, job }) => {
      const refresh = threat.refresh;
      threat.refresh = (options) => {
        log.push("threat");
        return refresh(options);
      };
      const enqueue = queue.enqueueScan;
      queue.enqueueScan = (repoId, options) => {
        log.push("scan");
        return enqueue(repoId, options);
      };
      const summary = await job.runNow();
      assert.deepEqual(log, ["threat", "osv", "scan"]);
      assert.equal(summary.osvOffline, "refreshed");
      assert.deepEqual(await store.osvDownload.get(), {
        kind: "ok",
        value: { schema: 1, downloadedAt: "2026-11-21T09:00:30.000Z" },
      });
    },
  );
});

test("failed threat and offline refreshes don't stop the re-scans", async () => {
  await withDaily(
    {
      repos: [localAt(a, "2026-11-01T00:00:00Z")],
      before: async (store) => {
        await store.settings.update((s) => ({ ...s, osv: { mode: "offline" } }));
      },
      deps: { refreshOsvOffline: async () => ({ ok: false }) },
    },
    async ({ store, threat, job }) => {
      threat.fail = true;
      const summary = await job.runNow();
      assert.equal(summary.threat, "failed");
      assert.equal(summary.osvOffline, "failed");
      assert.equal(summary.results[0]?.outcome, "scanned");
      assert.equal((await store.osvDownload.get()).kind, "missing");
    },
  );
});

test("online mode never calls the offline refresh", async () => {
  let called = false;
  const deps = {
    refreshOsvOffline: async () => {
      called = true;
      return { ok: false } as const;
    },
  };
  await withDaily({ repos: [], deps }, async ({ job }) => {
    assert.equal((await job.runNow()).osvOffline, "not_used");
    assert.equal(called, false);
  });
});

test("daily.json is written atomically through the store", async () => {
  const renames: [string, string][] = [];
  const fs: AtomicFs = {
    ...nodeAtomicFs,
    rename: async (from, to) => {
      renames.push([from, to]);
      await nodeAtomicFs.rename(from, to);
    },
  };
  await withDaily(
    { repos: [localAt(a, "2026-11-01T00:00:00Z")], store: { fs } },
    async ({ root, job }) => {
      await job.runNow();
      const target = join(root, "state", "daily.json");
      const write = renames.find(([, to]) => to === target);
      assert.ok(write, "daily.json was renamed into place");
      assert.match(write[0], /daily\.json\.[0-9a-f]{12}\.tmp$/);
      assert.deepEqual(await readdir(join(root, "state")), ["daily.json"]);
      const { readFile } = await import("node:fs/promises");
      const parsed = dailyFile.safeParse(JSON.parse(await readFile(target, "utf8")));
      assert.ok(parsed.success);
    },
  );
});

test("a repository still being scanned is retried, then recorded as failed", async () => {
  await withDaily(
    {
      repos: [localAt(a, "2026-11-01T00:00:00Z")],
      behaviour: () => ({ kind: "refuse", reason: "scan_in_progress" }),
    },
    async ({ time, queue, job }) => {
      const run = job.runNow();
      for (let i = 0; i < 2; i++) {
        await waitUntil(() => time.timerCount === 1, "the retry pause");
        await time.advance(POLL);
      }
      const summary = await run;
      assert.equal(queue.calls.length, 3);
      const result = summary.results[0];
      assert.ok(result?.outcome === "failed");
      assert.equal(result.error.code, "scan_in_progress");
    },
  );
});

test("a scan the idle queue never finishes is recorded as failed", async () => {
  await withDaily(
    {
      repos: [localAt(a, "2026-11-01T00:00:00Z"), localAt(b, "2026-11-02T00:00:00Z")],
      behaviour: (id) => (id === a ? { kind: "lost" } : { kind: "done" }),
    },
    async ({ time, job }) => {
      const run = job.runNow();
      await waitUntil(() => time.timerCount === 1, "the scan wait");
      await time.advance(POLL);
      const summary = await run;
      const [lost, ok] = summary.results;
      assert.ok(lost?.outcome === "failed");
      assert.equal(lost.error.code, "internal_error");
      assert.notEqual(lost.scanId, null);
      assert.equal(ok?.outcome, "scanned");
    },
  );
});
