import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { makeSandbox, type Sandbox } from "../../test/fixtures/source/sandbox.ts";
import {
  accepted,
  b64,
  batch,
  codeOf,
  EMPTY_SANDBOX,
  finished,
  stagedIn,
} from "../../test/fixtures/source/uploads.ts";
import type { UploadLimits } from "./caps.ts";
import { createUploadStaging } from "./upload.ts";

let box: Sandbox;
beforeEach(async () => {
  box = await makeSandbox();
});
afterEach(async () => {
  await box.remove();
});

const staged = (limits?: Partial<UploadLimits>) => stagedIn(box.tmpRoot, limits);

describe("uploads: caps", () => {
  test("declared counts over the caps are refused before a folder exists", async () => {
    const files = await createUploadStaging({
      tmpRoot: box.tmpRoot,
      fileCount: 200_001,
      totalBytes: 1,
    });
    const bytes = await createUploadStaging({
      tmpRoot: box.tmpRoot,
      fileCount: 1,
      totalBytes: 2 ** 31 + 1,
    });
    assert.deepEqual(
      [codeOf(files), codeOf(bytes)],
      ["upload_limit:entries", "upload_limit:total_bytes"],
    );
    assert.deepEqual(await box.list(), EMPTY_SANDBOX);
  });

  test("crossing the entry cap cancels the upload", async () => {
    const staging = await staged({ maxEntries: 3 });
    accepted(
      await staging.addBatch(
        batch([
          ["1", "a"],
          ["2", "b"],
          ["3", "c"],
        ]),
      ),
    );
    assert.equal(codeOf(await staging.addBatch(batch([["4", "d"]]))), "upload_limit:entries");
    assert.deepEqual(await box.list(), EMPTY_SANDBOX);
  });

  test("crossing the total-bytes cap cancels the upload", async () => {
    const staging = await staged({ maxTotalBytes: 10 });
    accepted(
      await staging.addBatch(
        batch([
          ["1", "12345"],
          ["2", "12345"],
        ]),
      ),
    );
    assert.equal(codeOf(await staging.addBatch(batch([["3", "1"]]))), "upload_limit:total_bytes");
    assert.deepEqual(await box.list(), EMPTY_SANDBOX);
  });

  test("an oversized batch is refused before parsing, and the upload goes on", async () => {
    const staging = await staged({ maxBatchBytes: 100 });
    const result = await staging.addBatch(batch([["a", "x".repeat(100)]]));
    assert.deepEqual(result.ok ? "ok" : [result.error.code, result.error.cancelled], [
      "payload_too_large",
      false,
    ]);
    accepted(await staging.addBatch(batch([["a", "x"]])));
    await staging.cancel();
  });

  test("a file over the per-file cap is skipped without being decoded", async () => {
    const staging = await staged({ maxFileBytes: 10 });
    const result = accepted(
      await staging.addBatch(
        batch([
          ["big.bin", "x".repeat(11)],
          ["ok.bin", "y".repeat(10)],
        ]),
      ),
    );
    assert.deepEqual(result.skipped, [{ path: "big.bin", reason: "too_large" }]);
    assert.deepEqual(result.totals, { files: 1, bytes: 10 });
    await staging.cancel();
  });
});

describe("uploads: bad batches are refused whole, and the upload goes on", () => {
  const file = (contentBase64: string, extra: object = {}) =>
    JSON.stringify({ files: [{ path: "a", contentBase64, ...extra }] });
  const bad: [string, string | Uint8Array][] = [
    ["not JSON", "{files:"],
    ["not UTF-8", new Uint8Array([0x7b, 0xff, 0x7d])],
    ["an unknown field", JSON.stringify({ files: [], extra: 1 })],
    ["a file with an unknown field", file("", { mode: 7 })],
    ["a missing field", JSON.stringify({ files: [{ path: "a" }] })],
    ["base64 with a bad length", file("abc")],
    ["base64 with a bad character", file("ab$=")],
    ["base64 with padding in the middle", file("ab==abcd")],
    ["base64 that is all padding", file("====")],
    ["base64 with whitespace", file("YW Jj")],
    ["base64url", file("-_-_")],
  ];
  for (const [name, body] of bad) {
    test(name, async () => {
      const staging = await staged();
      const result = await staging.addBatch(body);
      assert.deepEqual(result.ok ? "ok" : [result.error.code, result.error.cancelled], [
        "invalid_request",
        false,
      ]);
      const root = await finished(staging);
      assert.equal(root.skippedCount, 0);
      const prefix = path.relative(box.dir, root.path).split(path.sep).join("/");
      assert.deepEqual(await box.list(), [...EMPTY_SANDBOX, prefix].sort());
      await root.dispose();
    });
  }

  test("a bad file anywhere in a batch means none of it is written", async () => {
    const staging = await staged();
    const body = JSON.stringify({
      files: [
        { path: "first", contentBase64: b64("1") },
        { path: "second", contentBase64: "not base64!" },
      ],
    });
    assert.equal((await staging.addBatch(body)).ok, false);
    const root = await finished(staging);
    await assert.rejects(readFile(path.join(root.path, "first")));
    await root.dispose();
  });
});
