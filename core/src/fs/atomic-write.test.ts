import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { withTempDir } from "../threat/test-fakes.ts";
import { type AtomicFs, isTempName, nodeAtomicFs, writeFileAtomic } from "./atomic-write.ts";

const codeError = (code: string): Error => Object.assign(new Error(code), { code });

test("replaces the file and leaves no temp file", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "kev.json");
    await writeFile(target, "old");
    await writeFileAtomic(target, "new");
    assert.equal(await readFile(target, "utf8"), "new");
    assert.deepEqual(await readdir(dir), ["kev.json"]);
  });
});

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

test("writes bytes as they are", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "epss.csv.gz");
    await writeFileAtomic(target, new Uint8Array([0x1f, 0x8b, 0x00, 0xff]));
    assert.deepEqual([...(await readFile(target))], [0x1f, 0x8b, 0x00, 0xff]);
  });
});

test("a crash before the rename leaves the old file whole", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "kev.json");
    await writeFile(target, "old");
    const crashing: AtomicFs = {
      ...nodeAtomicFs,
      rename: async () => {
        throw codeError("EIO");
      },
    };
    await assert.rejects(writeFileAtomic(target, "new", crashing));
    assert.equal(await readFile(target, "utf8"), "old");
    assert.deepEqual(await readdir(dir), ["kev.json"]);
  });
});

test("a failure partway through writing leaves the old file whole", async () => {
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

test("temp names are the target's name, 12 hex digits and .tmp", () => {
  assert.equal(isTempName("kev.json.0123456789ab.tmp"), true);
  for (const name of ["notes.tmp", ".0123456789ab.tmp", "kev.json.0123456789AB.tmp", "kev.json"])
    assert.equal(isTempName(name), false, name);
});

test("files are 0600 on POSIX", { skip: process.platform === "win32" }, async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "settings.json");
    await writeFileAtomic(target, "{}");
    assert.equal((await stat(target)).mode & 0o777, 0o600);
  });
});
