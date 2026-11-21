import assert from "node:assert/strict";
import { test } from "node:test";
import { scanRootOf, ZIZMOR_FLAGS, zizmorArgs } from "./args.ts";

test("the arguments are the fixed flags, then the scan root, and nothing else", () => {
  assert.deepEqual(zizmorArgs("/tmp/patchit-src-1"), [
    "--offline",
    "--no-config",
    "--no-ignores",
    "--collect=all",
    "--persona=pedantic",
    "--format=json-v1",
    "/tmp/patchit-src-1",
  ]);
  assert.equal(ZIZMOR_FLAGS.length, 6);
});

test("the scan root must be absolute, and is given in one resolved form", () => {
  assert.deepEqual(scanRootOf("/tmp/src/", "linux"), { ok: true, value: "/tmp/src" });
  assert.deepEqual(scanRootOf("/tmp/a/../src", "linux"), { ok: true, value: "/tmp/src" });
  assert.deepEqual(scanRootOf("C:\\scan\\repo\\", "win32"), { ok: true, value: "C:\\scan\\repo" });
  assert.deepEqual(scanRootOf("C:/scan/repo", "win32"), { ok: true, value: "C:\\scan\\repo" });
  for (const [raw, platform] of [
    ["repo", "linux"],
    ["--config=planted.yml", "linux"],
    ["-v", "win32"],
    ["/tmp/a\0b", "linux"],
    ["", "linux"],
    ["scan\\repo", "win32"],
  ] as const) {
    assert.equal(scanRootOf(raw, platform).ok, false, raw);
  }
});
