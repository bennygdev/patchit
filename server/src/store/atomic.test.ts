import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { withTempDir } from "../../test/fixtures/store/temp.ts";
import { type AtomicFs, cleanTempFiles, nodeAtomicFs, writeFileAtomic } from "./atomic.ts";

const codeError = (code: string): Error => Object.assign(new Error(code), { code });

test("replaces the file, syncs its folder and leaves no temp file", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "settings.json");
    await writeFile(target, "old");
    const synced: string[] = [];
    const fs: AtomicFs = { ...nodeAtomicFs, syncDir: async (d) => void synced.push(d) };
    await writeFileAtomic(target, "new", fs);
    assert.equal(await readFile(target, "utf8"), "new");
    assert.deepEqual(await readdir(dir), ["settings.json"]);
    assert.deepEqual(synced, [dir]);
  });
});

test("a crash mid-write leaves the old file whole", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "triage.json");
    await writeFile(target, "old");
    const halfWrite: AtomicFs = {
      ...nodeAtomicFs,
      open: async (path, flags, mode) => {
        const handle = await nodeAtomicFs.open(path, flags, mode);
        return {
          writeFile: async (data) => {
            await handle.writeFile(data.slice(0, 1));
            throw codeError("ENOSPC");
          },
          sync: () => handle.sync(),
          close: () => handle.close(),
        };
      },
    };
    await assert.rejects(writeFileAtomic(target, "new", halfWrite), /ENOSPC/);
    assert.equal(await readFile(target, "utf8"), "old");
    assert.deepEqual(await readdir(dir), ["triage.json"]);
  });
});

test("retries a rename Windows refuses while another program holds the file", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "repo.json");
    let refusals = 2;
    const busy: AtomicFs = {
      ...nodeAtomicFs,
      rename: async (from, to) => {
        if (refusals-- > 0) throw codeError(refusals === 0 ? "EBUSY" : "EPERM");
        await nodeAtomicFs.rename(from, to);
      },
    };
    await writeFileAtomic(target, "new", busy);
    assert.equal(await readFile(target, "utf8"), "new");
  });
});

test("gives up after five refusals and keeps the old file", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "repo.json");
    await writeFile(target, "old");
    let tries = 0;
    const held: AtomicFs = {
      ...nodeAtomicFs,
      rename: async () => {
        tries++;
        throw codeError("EPERM");
      },
    };
    await assert.rejects(writeFileAtomic(target, "new", held), /EPERM/);
    assert.equal(tries, 5);
    assert.equal(await readFile(target, "utf8"), "old");
    assert.deepEqual(await readdir(dir), ["repo.json"]);
  });
});

test("cleans only the temp files a crash left, never other files", async () => {
  await withTempDir(async (dir) => {
    await writeFile(join(dir, "settings.json"), "{}");
    await writeFile(join(dir, "settings.json.0123456789ab.tmp"), "half");
    await writeFile(join(dir, "settings.json.corrupt-20261121T000000000Z"), "bad");
    await writeFile(join(dir, "notes.tmp"), "user's");
    assert.deepEqual(await cleanTempFiles(dir), ["settings.json.0123456789ab.tmp"]);
    assert.deepEqual((await readdir(dir)).sort(), [
      "notes.tmp",
      "settings.json",
      "settings.json.corrupt-20261121T000000000Z",
    ]);
    assert.deepEqual(await cleanTempFiles(join(dir, "missing")), []);
  });
});

test("files are 0600 on POSIX", { skip: process.platform === "win32" }, async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "settings.json");
    await writeFileAtomic(target, "{}");
    assert.equal((await stat(target)).mode & 0o777, 0o600);
  });
});
