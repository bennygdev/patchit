import assert from "node:assert/strict";
import { readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  explanationExample,
  githubRepo,
  ids,
  localRepo,
  scanExample,
  triageExample,
} from "../../test/fixtures/store/examples.ts";
import { storeOptions, withStore, withTempDir } from "../../test/fixtures/store/temp.ts";
import { consentFor, toSettings, withConsent, withoutConsents } from "./settings.ts";
import { openStore } from "./store.ts";

test("settings round-trip, with consents per provider, URL and training", async () => {
  await withStore(async (store) => {
    const { settings } = await store.settings.load();
    const consent = {
      provider: "anthropic" as const,
      baseUrl: "https://api.anthropic.com",
      trainsOnInput: false,
      grantedAt: "2026-11-21T00:00:00Z",
    };
    const updated = await store.settings.update((s) =>
      withConsent({ ...s, ai: { ...s.ai, provider: "anthropic" } }, consent),
    );
    assert.ok(updated.ok);
    const again = await store.settings.load();
    assert.equal(again.settings.installId, settings.installId);
    assert.equal(again.settings.ai.provider, "anthropic");
    assert.deepEqual(consentFor(again.settings, consent), consent);
    assert.equal(consentFor(again.settings, { ...consent, trainsOnInput: true }), null);
    assert.equal("installId" in toSettings(again.settings), false);
    assert.deepEqual(withoutConsents(again.settings).ai.consents, []);
  });
});

test("repositories round-trip, listed oldest first", async () => {
  await withStore(async (store) => {
    assert.ok((await store.repos.put(localRepo(ids.otherRepo))).ok);
    assert.ok((await store.repos.put(githubRepo())).ok);
    const listed = await store.repos.list();
    assert.deepEqual(
      listed.repos.map((r) => r.id),
      [ids.repo, ids.otherRepo],
    );
    const patched = await store.repos.update(ids.repo, (r) => ({ ...r, dailyRescan: false }));
    assert.ok(patched.ok && patched.value?.dailyRescan === false);
    const read = await store.repos.get(ids.repo);
    assert.deepEqual(read, { kind: "ok", value: { ...githubRepo(), dailyRescan: false } });
    assert.deepEqual(await store.repos.update(ids.scan, (r) => r), {
      ok: false,
      reason: "not_found",
    });
    assert.deepEqual(await store.repos.put(githubRepo("../escape")), {
      ok: false,
      reason: "invalid_id",
    });
  });
});

test("scans round-trip with findings, advisories, excerpts, targets and the AI pass", async () => {
  await withStore(async (store) => {
    assert.ok((await store.repos.put(githubRepo())).ok);
    const first = scanExample();
    const later = scanExample({ id: ids.laterScan, startedAt: "2026-11-11T00:00:00Z" });
    assert.ok((await store.scans.put(first)).ok);
    assert.ok((await store.scans.put(later)).ok);
    assert.deepEqual(await store.scans.get(ids.repo, ids.scan), { kind: "ok", value: first });
    const listed = await store.scans.list(ids.repo);
    assert.deepEqual(
      listed.scans.map((s) => s.id),
      [ids.laterScan, ids.scan],
    );
    assert.equal(await store.scans.locate(ids.laterScan), ids.repo);
    assert.equal(await store.scans.locate(ids.instance), null);
    const resumed = await store.scans.updateAiPass(ids.repo, ids.scan, (ai) => ({
      ...ai,
      state: "running",
      pausedUntil: null,
      limit: ai.limit + 50,
    }));
    assert.ok(resumed.ok);
    const read = await store.scans.get(ids.repo, ids.scan);
    assert.ok(
      read.kind === "ok" && read.value.ai.state === "running" && read.value.ai.limit === 100,
    );
    assert.equal((await store.scans.all()).scans.length, 2);
  });
});

test("a scan, triage or explanation can't be written for a repository that isn't saved", async () => {
  await withStore(async (store, root) => {
    assert.deepEqual(await store.scans.put(scanExample()), { ok: false, reason: "not_found" });
    assert.deepEqual(await store.triage.put(ids.repo, triageExample), {
      ok: false,
      reason: "not_found",
    });
    assert.deepEqual(await store.explanations.putUnit(ids.repo, ids.unit, explanationExample), {
      ok: false,
      reason: "not_found",
    });
    assert.deepEqual(await readdir(join(root, "repos")), []);
  });
});

test("baseline, triage, explanations, daily and OSV download state round-trip", async () => {
  await withStore(async (store) => {
    assert.ok((await store.repos.put(githubRepo())).ok);
    const baseline = { schema: 1 as const, scanId: ids.scan, setAt: "2026-11-12T00:00:00Z" };
    assert.ok((await store.baselines.put(ids.repo, baseline)).ok);
    assert.deepEqual(await store.baselines.get(ids.repo), { kind: "ok", value: baseline });

    assert.equal((await store.triage.getOrEmpty(ids.repo)).ignores.length, 0);
    assert.ok((await store.triage.put(ids.repo, triageExample)).ok);
    assert.deepEqual(await store.triage.getOrEmpty(ids.repo), triageExample);

    assert.equal(await store.explanations.getUnit(ids.repo, ids.unit), null);
    assert.ok((await store.explanations.putUnit(ids.repo, ids.unit, explanationExample)).ok);
    assert.deepEqual(await store.explanations.getUnit(ids.repo, ids.unit), explanationExample);
    assert.equal(await store.explanations.getUnit(ids.repo, "__proto__"), null);
    assert.deepEqual(await store.explanations.putUnit(ids.repo, "../x", explanationExample), {
      ok: false,
      reason: "invalid_id",
    });

    const daily = {
      schema: 1 as const,
      lastRunAt: "2026-11-21T00:00:00Z",
      nextRunAt: "2026-11-22T00:00:00Z",
      lastResult: [{ repoId: ids.repo, ok: true, scanId: ids.scan, error: null }],
    };
    assert.ok((await store.daily.put(daily)).ok);
    assert.deepEqual(await store.daily.get(), { kind: "ok", value: daily });

    const osv = { schema: 1 as const, downloadedAt: "2026-11-20T00:00:00Z" };
    assert.ok((await store.osvDownload.put(osv)).ok);
    assert.deepEqual(await store.osvDownload.get(), { kind: "ok", value: osv });
  });
});

test("concurrent updates to one file are queued, so none is lost", async () => {
  await withStore(async (store) => {
    assert.ok((await store.repos.put(githubRepo())).ok);
    const at = (i: number): string => `2026-11-21T00:00:${String(i).padStart(2, "0")}Z`;
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.triage.update(ids.repo, (current) => ({
          schema: 2,
          ignores: current?.ignores ?? [],
          resolutions: [
            ...(current?.resolutions ?? []),
            { fingerprint: "f".repeat(64), ids: ["GHSA-x"], resolvedAt: at(i) },
          ],
          dismissedSuggestions: [],
          doneMarks: [],
        })),
      ),
    );
    assert.equal((await store.triage.getOrEmpty(ids.repo)).resolutions.length, 20);
  });
});

test("opening cleans leftover temp files and creates the layout", async () => {
  await withTempDir(async (root) => {
    const first = await openStore(storeOptions(root));
    assert.ok(first.ok);
    assert.ok((await first.store.repos.put(githubRepo())).ok);
    await first.store.close();
    const leftover = join(root, "repos", ids.repo, "repo.json.0123456789ab.tmp");
    await writeFile(leftover, "half");
    await writeFile(join(root, "settings.json.abcdefabcdef.tmp"), "half");
    const second = await openStore(storeOptions(root));
    assert.ok(second.ok);
    try {
      assert.deepEqual((await readdir(join(root, "repos", ids.repo))).sort(), ["repo.json"]);
      assert.equal(
        (await readdir(root)).some((n) => n.endsWith(".tmp")),
        false,
      );
      for (const dir of ["state", "repos", "cache"]) {
        assert.ok((await stat(join(root, dir))).isDirectory());
      }
    } finally {
      await second.store.close();
    }
  });
});

test("a second patchit on the same folder is refused while the first runs", async () => {
  await withTempDir(async (root) => {
    const first = await openStore(storeOptions(root));
    assert.ok(first.ok);
    try {
      const other = await openStore(
        storeOptions(root, { hostname: "other-host", instanceId: ids.ignore }),
      );
      assert.equal(other.ok, false);
      assert.ok(!other.ok && other.reason === "locked");
    } finally {
      await first.store.close();
    }
  });
});

test("the data folder is 0700 on POSIX", { skip: process.platform === "win32" }, async () => {
  await withStore(async (_store, root) => {
    assert.equal((await stat(root)).mode & 0o777, 0o700);
    assert.equal((await stat(join(root, "repos"))).mode & 0o777, 0o700);
  });
});
