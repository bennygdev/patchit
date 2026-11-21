import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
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
import { withStore } from "../../test/fixtures/store/temp.ts";
import type { Store } from "./store.ts";

async function fill(store: Store, repoId: string, scanId: string): Promise<void> {
  assert.ok((await store.repos.put(repoId === ids.repo ? githubRepo() : localRepo(repoId))).ok);
  assert.ok((await store.scans.put(scanExample({ id: scanId, repoId }))).ok);
  assert.ok(
    (await store.baselines.put(repoId, { schema: 1, scanId, setAt: "2026-11-12T00:00:00Z" })).ok,
  );
  assert.ok((await store.triage.put(repoId, triageExample)).ok);
  assert.ok((await store.explanations.putUnit(repoId, ids.unit, explanationExample)).ok);
}

async function tree(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true });
  return entries.map((e) => e.split("\\").join("/")).sort();
}

test("Forget removes exactly one repository's files", async () => {
  await withStore(async (store, root) => {
    await fill(store, ids.repo, ids.scan);
    await fill(store, ids.otherRepo, ids.laterScan);
    await store.settings.load();
    await store.daily.put({
      schema: 1,
      lastRunAt: "2026-11-21T00:00:00Z",
      nextRunAt: null,
      lastResult: [
        { repoId: ids.repo, ok: true, scanId: ids.scan, error: null },
        { repoId: ids.otherRepo, ok: true, scanId: ids.laterScan, error: null },
      ],
    });
    const before = await tree(root);
    const settingsBefore = await readFile(join(root, "settings.json"), "utf8");

    assert.deepEqual(await store.forget(ids.repo), { ok: true });

    const after = await tree(root);
    const gone = before.filter((p) => !after.includes(p));
    assert.ok(gone.length > 0);
    assert.ok(gone.every((p) => p === `repos/${ids.repo}` || p.startsWith(`repos/${ids.repo}/`)));
    assert.ok(after.every((p) => !p.includes(ids.repo)));
    assert.equal(await readFile(join(root, "settings.json"), "utf8"), settingsBefore);
    const daily = await store.daily.get();
    assert.ok(daily.kind === "ok");
    assert.deepEqual(
      daily.value.lastResult.map((r) => r.repoId),
      [ids.otherRepo],
    );
    assert.equal((await store.scans.list(ids.otherRepo)).scans.length, 1);
    assert.deepEqual(
      (await store.repos.list()).repos.map((r) => r.id),
      [ids.otherRepo],
    );
  });
});

test("after Forget, a late write can't bring the repository back", async () => {
  await withStore(async (store, root) => {
    await fill(store, ids.repo, ids.scan);
    assert.deepEqual(await store.forget(ids.repo), { ok: true });
    assert.deepEqual(await store.scans.put(scanExample()), { ok: false, reason: "not_found" });
    assert.deepEqual(await store.triage.put(ids.repo, triageExample), {
      ok: false,
      reason: "not_found",
    });
    assert.deepEqual(await readdir(join(root, "repos")), []);
  });
});

test("Forget refuses bad IDs and unknown repositories, and drops their reports", async () => {
  await withStore(async (store, root) => {
    assert.deepEqual(await store.forget("../.."), { ok: false, reason: "invalid_id" });
    assert.deepEqual(await store.forget(ids.repo), { ok: false, reason: "not_found" });
    await fill(store, ids.repo, ids.scan);
    await writeFile(join(root, "repos", ids.repo, "triage.json"), "nope");
    await store.triage.get(ids.repo);
    assert.equal(store.problems.corruptFiles().length, 1);
    assert.deepEqual(await store.forget(ids.repo), { ok: true });
    assert.deepEqual(store.problems.corruptFiles(), []);
  });
});
