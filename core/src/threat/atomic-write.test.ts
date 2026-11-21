import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { type AtomicFs, nodeAtomicFs, writeFileAtomic } from "./atomic-write.ts";
import { withTempDir } from "./test-fakes.ts";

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
    const target = join(dir, "kev.json");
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
    assert.deepEqual(await readdir(dir), ["kev.json"]);
  });
});

test("retries a rename Windows refuses while the file is held", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "kev.json");
    let refusals = 2;
    const busy: AtomicFs = {
      ...nodeAtomicFs,
      rename: async (from, to) => {
        if (refusals-- > 0) throw codeError("EPERM");
        await nodeAtomicFs.rename(from, to);
      },
    };
    await writeFileAtomic(target, "new", busy);
    assert.equal(await readFile(target, "utf8"), "new");
  });
});
