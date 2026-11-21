import assert from "node:assert/strict";
import path from "node:path";
import { describe, test } from "node:test";
import { isAtOrUnder, isUnder, resolveUnder } from "./contain.ts";

describe("containment", () => {
  test("POSIX: under the root, never beside it or above it", () => {
    const api = path.posix;
    assert.equal(resolveUnder("/tmp/root", "a/b", api), "/tmp/root/a/b");
    assert.equal(resolveUnder("/tmp/root", "../root-evil/x", api), null);
    assert.equal(resolveUnder("/tmp/root", "a/../../x", api), null);
    assert.equal(resolveUnder("/tmp/root", "/etc/passwd", api), null);
    assert.equal(resolveUnder("/tmp/root", "", api), null);
    assert.ok(!isUnder("/src", "/srcevil", api));
    assert.ok(!isUnder("/src", "/src", api));
    assert.ok(isUnder("/src", "/src/a", api));
    assert.ok(isUnder("/", "/a", api));
    assert.ok(isAtOrUnder("/src", "/src", api));
    assert.ok(isAtOrUnder("/src/", "/src/a/../b", api));
    assert.ok(!isAtOrUnder("/src", "/src/../srcx", api));
  });

  test("Windows: drive letters, backslashes and drive-relative paths", () => {
    const api = path.win32;
    assert.equal(resolveUnder("C:\\tmp\\root", "a/b", api), "C:\\tmp\\root\\a\\b");
    assert.equal(resolveUnder("C:\\tmp\\root", "..\\root-evil", api), null);
    assert.equal(resolveUnder("C:\\tmp\\root", "D:\\x", api), null);
    assert.equal(resolveUnder("C:\\tmp\\root", "\\\\server\\share\\x", api), null);
    assert.ok(!isUnder("C:\\src", "C:\\srcevil", api));
    assert.ok(isUnder("C:\\", "C:\\a", api));
  });
});
