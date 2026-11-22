import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { githubRepo, ids, scanExample } from "../../test/fixtures/store/examples.ts";
import { withStore } from "../../test/fixtures/store/temp.ts";

const repoDir = (root: string): string => join(root, "repos", ids.repo);

test("a corrupt file is reported, then moved aside before the next write", async () => {
  await withStore(async (store, root) => {
    assert.ok((await store.repos.put(githubRepo())).ok);
    const triagePath = join(repoDir(root), "triage.json");
    await writeFile(triagePath, "{ not json");
    const read = await store.triage.get(ids.repo);
    assert.deepEqual(read, {
      kind: "corrupt",
      path: `repos/${ids.repo}/triage.json`,
      problem: "isn't valid JSON",
    });
    assert.deepEqual(store.problems.corruptFiles(), [
      { path: `repos/${ids.repo}/triage.json`, movedTo: null, at: "2026-11-21T00:00:00.000Z" },
    ]);
    const empty = await store.triage.getOrEmpty(ids.repo);
    assert.equal(empty.ignores.length, 0);
    assert.ok((await store.triage.put(ids.repo, empty)).ok);
    const moved = `triage.json.corrupt-20261121T000000000Z`;
    assert.ok((await readdir(repoDir(root))).includes(moved));
    assert.equal(await readFile(join(repoDir(root), moved), "utf8"), "{ not json");
    assert.equal(store.problems.corruptFiles()[0]?.movedTo, `repos/${ids.repo}/${moved}`);
  });
});

test("a file that parses but breaks its schema is corrupt, not thrown", async () => {
  await withStore(async (store, root) => {
    await mkdir(repoDir(root), { recursive: true });
    await writeFile(join(repoDir(root), "repo.json"), JSON.stringify({ schema: 1, id: ids.repo }));
    const read = await store.repos.get(ids.repo);
    assert.equal(read.kind, "corrupt");
    const listed = await store.repos.list();
    assert.deepEqual(listed.repos, []);
    assert.equal(listed.problems.length, 1);
  });
});

test("a file whose IDs don't match its place is corrupt", async () => {
  await withStore(async (store, root) => {
    await mkdir(repoDir(root), { recursive: true });
    const elsewhere = githubRepo(ids.otherRepo);
    await writeFile(join(repoDir(root), "repo.json"), JSON.stringify(elsewhere));
    const read = await store.repos.get(ids.repo);
    assert.ok(read.kind === "corrupt" && read.problem.includes("doesn't match"));
  });
});

test("a newer patchit's file is reported and never overwritten", async () => {
  await withStore(async (store, root) => {
    const newer = JSON.stringify({ schema: 2, everything: "different" });
    await writeFile(join(root, "settings.json"), newer);
    const loaded = await store.settings.load();
    assert.deepEqual(loaded.problem, { kind: "newer", path: "settings.json", schema: 2 });
    assert.equal(loaded.settings.osv.mode, "online");
    const update = await store.settings.update((s) => ({ ...s, daily: { enabled: false } }));
    assert.deepEqual(update, { ok: false, reason: "newer_file" });
    assert.equal(await readFile(join(root, "settings.json"), "utf8"), newer);
    assert.deepEqual(store.problems.newerFiles(), [{ path: "settings.json", schema: 2 }]);
    assert.deepEqual(store.problems.corruptFiles(), []);
  });
});

test("a put over a newer patchit's file is refused too", async () => {
  await withStore(async (store, root) => {
    await mkdir(repoDir(root), { recursive: true });
    const newer = JSON.stringify({ schema: 3, id: ids.repo });
    await writeFile(join(repoDir(root), "repo.json"), newer);
    assert.deepEqual(await store.repos.get(ids.repo), {
      kind: "newer",
      path: `repos/${ids.repo}/repo.json`,
      schema: 3,
    });
    assert.deepEqual(await store.repos.put(githubRepo()), { ok: false, reason: "newer_file" });
    assert.equal(await readFile(join(repoDir(root), "repo.json"), "utf8"), newer);
  });
});

test("a corrupt scan is left out of history, and the rest still read", async () => {
  await withStore(async (store, root) => {
    assert.ok((await store.repos.put(githubRepo())).ok);
    assert.ok((await store.scans.put(scanExample())).ok);
    const bad = join(repoDir(root), "scans", `${ids.laterScan}.json`);
    await writeFile(bad, JSON.stringify({ ...scanExample({ id: ids.laterScan }), status: "odd" }));
    const listed = await store.scans.list(ids.repo);
    assert.deepEqual(
      listed.scans.map((s) => s.id),
      [ids.scan],
    );
    assert.equal(listed.problems[0]?.path, `repos/${ids.repo}/scans/${ids.laterScan}.json`);
  });
});

test("missing settings are created with defaults and a new install ID", async () => {
  await withStore(async (store, root) => {
    const first = await store.settings.load();
    assert.equal(first.problem, null);
    assert.match(first.settings.installId, /^[0-9a-f]{32}$/);
    const second = await store.settings.load();
    assert.equal(second.settings.installId, first.settings.installId);
    const onDisk = JSON.parse(await readFile(join(root, "settings.json"), "utf8"));
    assert.equal(onDisk.schema, 1);
  });
});

test("corrupt settings are moved aside and replaced by defaults", async () => {
  await withStore(async (store, root) => {
    await writeFile(join(root, "settings.json"), JSON.stringify({ schema: 1, osv: "?" }));
    const loaded = await store.settings.load();
    assert.equal(loaded.problem?.kind, "corrupt");
    assert.equal(loaded.settings.ai.provider, null);
    const names = await readdir(root);
    assert.ok(names.some((n) => n.startsWith("settings.json.corrupt-")));
    assert.ok(names.includes("settings.json"));
  });
});

test("triage.json: schema 1 reads with no done marks, schema 3 is a newer patchit's", async () => {
  await withStore(async (store, root) => {
    assert.ok((await store.repos.put(githubRepo())).ok);
    const path = join(repoDir(root), "triage.json");
    const v1 = { schema: 1, ignores: [], resolutions: [], dismissedSuggestions: [] };
    await writeFile(path, JSON.stringify(v1));
    assert.deepEqual(await store.triage.get(ids.repo), {
      kind: "ok",
      value: { ...v1, schema: 2, doneMarks: [] },
    });
    await writeFile(path, JSON.stringify({ ...v1, schema: 3 }));
    assert.equal((await store.triage.get(ids.repo)).kind, "newer");
    assert.deepEqual(store.problems.corruptFiles(), []);
  });
});
