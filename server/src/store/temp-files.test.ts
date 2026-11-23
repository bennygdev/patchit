import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { withTempDir } from "../../test/fixtures/store/temp.ts";
import { cleanTempFiles } from "./temp-files.ts";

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
