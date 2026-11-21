import assert from "node:assert/strict";
import { test } from "node:test";
import { scanPathOf } from "./paths.ts";

const ok = (path: string) => ({ ok: true, path });
const drop = (reason: string) => ({ ok: false, reason });

test("POSIX: an absolute path under the root becomes relative", () => {
  assert.deepEqual(
    scanPathOf("/scan-root/a/pnpm-lock.yaml", "/scan-root", "linux"),
    ok("a/pnpm-lock.yaml"),
  );
  assert.deepEqual(scanPathOf("/scan-root/..lock/x", "/scan-root", "linux"), ok("..lock/x"));
  assert.deepEqual(scanPathOf("/scan-root/a/./b/../c", "/scan-root", "linux"), ok("a/c"));
});

test("Windows: forward or back slashes, any case, become POSIX", () => {
  const root = "C:\\Scan Root";
  assert.deepEqual(scanPathOf("C:/Scan Root/a/Cargo.lock", root, "win32"), ok("a/Cargo.lock"));
  assert.deepEqual(scanPathOf("c:\\scan root\\a\\Cargo.lock", root, "win32"), ok("a/Cargo.lock"));
});

test("anything outside the root, or the root itself, is dropped", () => {
  const cases: [string, string, NodeJS.Platform][] = [
    ["/scan-root", "/scan-root", "linux"],
    ["/scan-root/../etc/passwd", "/scan-root", "linux"],
    ["/scan-rooted/x", "/scan-root", "linux"],
    ["/other/x", "/scan-root", "linux"],
    ["D:/scan-root/x", "C:\\scan-root", "win32"],
    ["C:/scan-root/../x", "C:\\scan-root", "win32"],
    ["\\\\server\\share\\x", "C:\\scan-root", "win32"],
  ];
  for (const [path, root, platform] of cases) {
    assert.deepEqual(scanPathOf(path, root, platform), drop("outside_root"), path);
  }
});

test("relative paths, control characters and backslash names are dropped with a reason", () => {
  assert.deepEqual(scanPathOf("scan-root/x", "/scan-root", "linux"), drop("not_absolute"));
  assert.deepEqual(scanPathOf("/scan-root/a\nb", "/scan-root", "linux"), drop("control_character"));
  assert.deepEqual(
    scanPathOf(`/scan-root/a${String.fromCodePoint(0x85)}`, "/scan-root", "linux"),
    drop("control_character"),
  );
  assert.deepEqual(scanPathOf("/scan-root/a\\b", "/scan-root", "linux"), drop("not_a_scan_path"));
});

test("NFD names are normalised to NFC rather than dropped", () => {
  const nfd = `/scan-root/cafe${String.fromCodePoint(0x301)}/go.mod`;
  const nfc = `caf${String.fromCodePoint(0xe9)}/go.mod`;
  assert.deepEqual(scanPathOf(nfd, "/scan-root", "linux"), ok(nfc));
});
