import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { LINE_BYTES_MAX, readLines } from "./line-reader.ts";

const base = mkdtempSync(join(tmpdir(), "patchit-test-lines-"));
const root = join(base, "root");
mkdirSync(root);
after(() => rmSync(base, { recursive: true, force: true }));

const file = (name: string, text: string | Buffer) => {
  const path = join(root, name);
  writeFileSync(path, text);
  return path;
};

describe("readLines", () => {
  test("returns only the wanted lines, the last one even without a newline", async () => {
    const path = file("a.js", "one\r\ntwo // gitleaks:allow\nthree\nfour");
    const lines = await readLines(root, path, new Set([2, 4]));
    assert.deepEqual(
      [...lines],
      [
        [2, "two // gitleaks:allow"],
        [4, "four"],
      ],
    );
  });

  test("stops at the end of the file, and finds nothing past it", async () => {
    const path = file("short.js", "only\n");
    assert.deepEqual([...(await readLines(root, path, new Set([1, 9])))], [[1, "only"]]);
    assert.equal((await readLines(root, path, new Set())).size, 0);
  });

  test("reads lines across chunk boundaries and caps a very long one", async () => {
    const long = "x".repeat(LINE_BYTES_MAX * 2);
    const path = file("long.js", `${"y".repeat(70_000)}\n${long}\nend\n`);
    const lines = await readLines(root, path, new Set([2, 3]));
    assert.equal(lines.get(2)?.length, LINE_BYTES_MAX);
    assert.equal(lines.get(3), "end");
  });

  test("refuses files outside the root, folders and missing files", async () => {
    const outside = join(base, "outside.js");
    writeFileSync(outside, "betterleaks:allow\n");
    assert.equal((await readLines(root, outside, new Set([1]))).size, 0);
    mkdirSync(join(root, "dir"));
    assert.equal((await readLines(root, join(root, "dir"), new Set([1]))).size, 0);
    assert.equal((await readLines(root, join(root, "missing.js"), new Set([1]))).size, 0);
  });

  test("refuses a link pointing out of the root", async (t) => {
    const outside = join(base, "target.js");
    writeFileSync(outside, "betterleaks:allow\n");
    const link = join(root, "link.js");
    try {
      symlinkSync(outside, link);
    } catch {
      t.skip("this account can't create symbolic links");
      return;
    }
    assert.equal((await readLines(root, link, new Set([1]))).size, 0);
  });
});
