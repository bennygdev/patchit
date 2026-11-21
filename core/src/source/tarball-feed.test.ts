import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { type FeedParser, feedTarball } from "./tarball-feed.ts";

type Fake = FeedParser & { written: number[]; full: boolean };

function fakeParser(): Fake {
  const fake = Object.assign(new EventEmitter(), {
    written: [] as number[],
    full: false,
    write(chunk: Buffer) {
      fake.written.push(chunk.length);
      return !fake.full;
    },
  });
  return fake;
}

// Many inflated chunks: zlib hands them over 16 KiB at a time
const body = gzipSync(Buffer.alloc(200_000, 1));
const never = new Promise<void>(() => {});

describe("the tarball feed", () => {
  test("stops parsing at the end-of-archive blocks but keeps counting", async () => {
    const parser = fakeParser();
    const outcome = await feedTarball(body, {
      parser,
      maxBytes: Infinity,
      stopped: never,
      isStopped: () => false,
      sawEnd: () => parser.written.length > 0,
    });
    assert.equal(outcome, "done");
    assert.equal(parser.written.length, 1);
    const capped = fakeParser();
    const over = await feedTarball(body, {
      parser: capped,
      maxBytes: 100_000,
      stopped: never,
      isStopped: () => false,
      sawEnd: () => capped.written.length > 0,
    });
    assert.equal(over, "too_large");
  });

  test("waits for drain after a false write", async () => {
    const parser = fakeParser();
    parser.full = true;
    const feeding = feedTarball(body, {
      parser,
      maxBytes: Infinity,
      stopped: never,
      isStopped: () => false,
      sawEnd: () => false,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(parser.written.length, 1);
    parser.full = false;
    parser.emit("drain");
    assert.equal(await feeding, "done");
    assert.ok(parser.written.length > 1);
  });
});
