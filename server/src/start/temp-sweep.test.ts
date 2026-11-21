import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { sweepTempFolders, TEMP_MAX_AGE_MS } from "./temp-sweep.ts";

let root = "";
let outside = "";
const LATER = Date.now() + TEMP_MAX_AGE_MS + 60_000;

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), "patchit-sweep-test-"));
  outside = await mkdtemp(path.join(tmpdir(), "patchit-sweep-keep-"));
  await writeFile(path.join(outside, "keep.txt"), "not ours to remove");
});

after(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

async function names(): Promise<string[]> {
  return (await readdir(root)).sort();
}

test("removes only patchit's own folders, once they're 24 hours old", async () => {
  for (const name of ["patchit-run-Ab12Cd", "patchit-upload-zz99zz", "patchit-git-000000"]) {
    await mkdir(path.join(root, name, "deep"), { recursive: true });
    await writeFile(path.join(root, name, "deep", "file.txt"), "leftover");
  }
  for (const name of [
    "patchit-other-Ab12Cd",
    "patchit-run-short",
    "patchit-run-Ab12Cd7",
    "other",
  ]) {
    await mkdir(path.join(root, name));
  }
  await writeFile(path.join(root, "patchit-src-file01"), "a file, not a folder");

  assert.deepEqual(await sweepTempFolders({ root, now: Date.now(), uid: null }), {
    removed: 0,
    failed: 0,
  });
  assert.equal((await names()).length, 8, "nothing is young enough to go");

  assert.deepEqual(await sweepTempFolders({ root, now: LATER, uid: null }), {
    removed: 3,
    failed: 0,
  });
  assert.deepEqual(await names(), [
    "other",
    "patchit-other-Ab12Cd",
    "patchit-run-Ab12Cd7",
    "patchit-run-short",
    "patchit-src-file01",
  ]);
});

test("never follows a link, even one with our name", async () => {
  // A junction needs no special rights on Windows; elsewhere it's a plain directory link
  await symlink(outside, path.join(root, "patchit-stage-Lnk123"), "junction");
  const result = await sweepTempFolders({ root, now: LATER, uid: null });
  assert.equal(result.removed, 0);
  assert.deepEqual(await readdir(outside), ["keep.txt"]);
});

test("leaves another user's folders alone", async () => {
  await mkdir(path.join(root, "patchit-run-Other1"));
  const result = await sweepTempFolders({ root, now: LATER, uid: 987_654 });
  assert.equal(result.removed, 0);
  assert.ok((await names()).includes("patchit-run-Other1"));
});

test("does nothing when the temp folder is missing", async () => {
  const missing = path.join(root, "missing");
  assert.deepEqual(await sweepTempFolders({ root: missing, now: LATER, uid: null }), {
    removed: 0,
    failed: 0,
  });
});
