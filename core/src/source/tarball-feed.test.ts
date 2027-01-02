import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { feedTarball } from "./tarball-feed.ts";

// Many inflated chunks: zlib hands them over 16 KiB at a time
const body = gzipSync(Buffer.alloc(200_000, 1));

describe("the tarball feed", () => {
  test("hands over every byte, and stops past the cap", async () => {
    let bytes = 0;
    const take = async (chunk: Uint8Array) => {
      bytes += chunk.length;
      return true;
    };
    assert.equal(await feedTarball(body, { maxBytes: 200_000, take }), "done");
    assert.equal(bytes, 200_000);
    bytes = 0;
    assert.equal(await feedTarball(body, { maxBytes: 199_999, take }), "too_large");
    assert.ok(bytes < 200_000);
  });

  test("reads nothing more until a chunk is handled", async () => {
    let chunks = 0;
    const gate = Promise.withResolvers<void>();
    const feeding = feedTarball(body, {
      maxBytes: Infinity,
      take: async () => {
        chunks += 1;
        await gate.promise;
        return true;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(chunks, 1);
    gate.resolve();
    assert.equal(await feeding, "done");
    assert.ok(chunks > 1);
  });

  test("stops reading once a chunk is refused", async () => {
    let chunks = 0;
    const take = async () => {
      chunks += 1;
      return chunks < 2;
    };
    assert.equal(await feedTarball(body, { maxBytes: Infinity, take }), "stopped");
    assert.equal(chunks, 2);
  });
});
