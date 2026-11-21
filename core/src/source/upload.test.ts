import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { makeSandbox, type Sandbox } from "../../test/fixtures/source/sandbox.ts";
import {
  accepted,
  batch,
  codeOf,
  EMPTY_SANDBOX,
  finished,
  stagedIn,
} from "../../test/fixtures/source/uploads.ts";
import type { UploadLimits } from "./caps.ts";

let box: Sandbox;
beforeEach(async () => {
  box = await makeSandbox();
});
afterEach(async () => {
  await box.remove();
});

const staged = (limits?: Partial<UploadLimits>, now?: () => number) =>
  stagedIn(box.tmpRoot, limits, now);

describe("uploads: the happy path", () => {
  test("writes each file under a fresh temp folder, NFC-normalised", async () => {
    const staging = await staged();
    assert.equal(staging.limits.maxFileBytes, 20 * 1024 * 1024);
    const first = accepted(
      await staging.addBatch(
        batch([
          ["src/a.ts", "a"],
          ["cafe\u0301.md", "nfd"],
        ]),
      ),
    );
    assert.deepEqual(first, { ok: true, accepted: 2, skipped: [], totals: { files: 2, bytes: 4 } });
    accepted(await staging.addBatch(new TextEncoder().encode(batch([["b.txt", ""]]))));
    const root = await finished(staging);
    assert.equal(root.kind, "upload");
    assert.equal(await readFile(path.join(root.path, "caf\u00e9.md"), "utf8"), "nfd");
    assert.equal(await readFile(path.join(root.path, "src", "a.ts"), "utf8"), "a");
    await root.dispose();
    assert.deepEqual(await box.list(), EMPTY_SANDBOX);
  });

  test("an upload ends once: no batches after finish, and cancel leaves the scan's copy", async () => {
    const staging = await staged();
    accepted(await staging.addBatch(batch([["a", "1"]])));
    const root = await finished(staging);
    assert.equal(codeOf(await staging.addBatch(batch([["b", "2"]]))), "invalid_state");
    await staging.cancel();
    assert.equal(await readFile(path.join(root.path, "a"), "utf8"), "1");
    await root.dispose();
  });

  test("cancel removes the folder and closes the upload", async () => {
    const staging = await staged();
    accepted(await staging.addBatch(batch([["a", "1"]])));
    await staging.cancel();
    await staging.cancel();
    assert.deepEqual(await box.list(), EMPTY_SANDBOX);
    assert.equal(codeOf(await staging.finish()), "invalid_state");
  });

  test("expiry moves with each batch", async () => {
    let clock = 1_000;
    const staging = await staged({}, () => clock);
    assert.equal(staging.expiresAt().getTime(), 1_000 + 30 * 60 * 1000);
    clock = 50_000;
    accepted(await staging.addBatch(batch([["a", "1"]])));
    assert.equal(staging.expiresAt().getTime(), 50_000 + 30 * 60 * 1000);
    await staging.cancel();
  });

  test("batches sent at once are applied one at a time", async () => {
    const staging = await staged();
    const results = await Promise.all([
      staging.addBatch(batch([["Same.txt", "1"]])),
      staging.addBatch(batch([["same.txt", "2"]])),
    ]);
    assert.deepEqual(
      results.map((r) => (r.ok ? r.accepted : -1)),
      [1, 0],
    );
    await staging.cancel();
  });
});

describe("uploads: refused paths cancel the whole upload", () => {
  const cases: [string, string][] = [
    ["../evil", "dot_segment"],
    ["a/../../b", "dot_segment"],
    ["./a", "dot_segment"],
    ["/etc/passwd", "absolute"],
    ["C:/Windows/evil", "drive_letter"],
    ["c:evil", "drive_letter"],
    ["a\\..\\evil", "backslash"],
    ["a//b", "empty_segment"],
    ["a/", "empty_segment"],
    ["", "empty"],
    ["a\u0000b", "control_char"],
    ["a\u009bb", "control_char"],
    ["a\ud800b", "invalid_unicode"],
  ];
  for (const [badPath, problem] of cases) {
    test(JSON.stringify(badPath), async () => {
      const staging = await staged();
      accepted(await staging.addBatch(batch([["kept-before.txt", "1"]])));
      const result = await staging.addBatch(
        batch([
          ["fine.txt", "2"],
          [badPath, "evil"],
        ]),
      );
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.deepEqual(
        [result.error.code, (result.error as { problem?: string }).problem, result.error.cancelled],
        ["invalid_path", problem, true],
      );
      assert.deepEqual(await box.list(), EMPTY_SANDBOX);
      assert.equal(codeOf(await staging.addBatch(batch([["x", "1"]]))), "invalid_state");
    });
  }
});

describe("uploads: skipped paths are listed and the batch goes on", () => {
  test("case and NFC clashes, reserved names, long paths and the skip list", async () => {
    const staging = await staged({ maxDepth: 4 });
    accepted(await staging.addBatch(batch([["README.md", "1"]])));
    const result = accepted(
      await staging.addBatch(
        batch([
          ["readme.md", "clash with an earlier batch"],
          ["caf\u00e9", "1"],
          ["cafe\u0301", "nfd clash"],
          ["CON.txt", "reserved"],
          ["a/b/c/d/e", "too deep"],
          ["node_modules/x/index.js", "skip list"],
          ["pkg/dist/out.js", "skip list"],
          ["pkg/dist", "a file named dist is kept"],
          [".gitleaksignore", "root ignore file"],
        ]),
      ),
    );
    assert.equal(result.accepted, 2);
    assert.deepEqual(result.skipped, [
      { path: "readme.md", reason: "case_clash" },
      { path: "caf\u00e9", reason: "case_clash" },
      { path: "CON.txt", reason: "reserved_name" },
      { path: "a/b/c/d/e", reason: "too_long" },
      { path: "node_modules/x/index.js", reason: "default_skip" },
      { path: "pkg/dist/out.js", reason: "default_skip" },
    ]);
    const root = await finished(staging);
    assert.deepEqual(root.repoConfigs, [{ path: ".gitleaksignore", scanner: "betterleaks" }]);
    await assert.rejects(readFile(path.join(root.path, ".gitleaksignore")));
    const kept = await readFile(path.join(root.path, "pkg", "dist"), "utf8");
    assert.equal(kept, "a file named dist is kept");
    assert.equal(root.skippedCount, 6);
    await root.dispose();
  });
});
