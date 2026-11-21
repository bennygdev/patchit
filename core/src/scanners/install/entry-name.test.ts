import assert from "node:assert/strict";
import { test } from "node:test";
import { checkEntryName } from "./entry-name.ts";

test("accepts plain names and canonicalises ./ and trailing slashes", () => {
  assert.deepEqual(checkEntryName("zizmor"), { ok: true, canonical: "zizmor", isDir: false });
  assert.deepEqual(checkEntryName("./zizmor"), { ok: true, canonical: "zizmor", isDir: false });
  assert.deepEqual(checkEntryName("bin/"), { ok: true, canonical: "bin", isDir: true });
  assert.deepEqual(checkEntryName("a//b"), { ok: true, canonical: "a/b", isDir: false });
});

test("refuses traversal, absolute paths, drive letters, backslashes and control characters", () => {
  const hostile = [
    "",
    "../zizmor",
    "a/../../zizmor",
    "..",
    "/etc/passwd",
    "//server/share",
    "C:/Windows/zizmor.exe",
    "c:zizmor",
    "zizmor.exe:stream",
    "a\\..\\zizmor",
    "\\zizmor",
    "zizmor\u0000.txt",
    "line\nbreak",
  ];
  for (const name of hostile) {
    assert.equal(checkEntryName(name).ok, false, JSON.stringify(name));
  }
});
