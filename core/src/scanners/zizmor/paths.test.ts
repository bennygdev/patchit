import assert from "node:assert/strict";
import { test } from "node:test";
import { toScanPath } from "./paths.ts";

test("zizmor's printed paths become relative POSIX paths", () => {
  const cases = [
    ["/scan/bad/.github/workflows/bad.yml", "/scan/bad", "linux", ".github/workflows/bad.yml"],
    [
      "C:\\scan\\bad\\.github\\workflows\\a.yml",
      "C:\\scan\\bad",
      "win32",
      ".github/workflows/a.yml",
    ],
    ["C:\\scan\\bad/.github\\workflows/a.yml", "C:\\scan\\bad", "win32", ".github/workflows/a.yml"],
    ["\\\\?\\C:\\scan\\bad\\action.yml", "C:\\scan\\bad", "win32", "action.yml"],
    ["/a.yml", "/", "linux", "a.yml"],
    ["/scan/x/action.yml", "/scan/x/", "linux", "action.yml"],
  ] as const;
  for (const [printed, root, platform, want] of cases) {
    assert.equal(toScanPath(printed, root, platform), want, printed);
  }
});

test("names are NFC, as the finding model wants", () => {
  const nfd = `cafe${String.fromCodePoint(0x301)}.yml`;
  const got = toScanPath(`/scan/r/.github/workflows/${nfd}`, "/scan/r", "linux");
  assert.equal(got, `.github/workflows/caf${String.fromCodePoint(0xe9)}.yml`);
});

test("anything outside the scan root, or not a clean path, is null", () => {
  const cases = [
    ["/scan/other/a.yml", "/scan/bad", "linux"],
    ["/scan/badder/a.yml", "/scan/bad", "linux"],
    ["/scan/bad", "/scan/bad", "linux"],
    ["/scan/bad/", "/scan/bad", "linux"],
    ["/scan/bad/../etc/a.yml", "/scan/bad", "linux"],
    ["/scan/bad/./a.yml", "/scan/bad", "linux"],
    ["/scan/bad//a.yml", "/scan/bad", "linux"],
    ["/scan/bad/x\\y.yml", "/scan/bad", "linux"],
    ["relative/a.yml", "/scan/bad", "linux"],
    ["D:\\scan\\bad\\a.yml", "C:\\scan\\bad", "win32"],
    ["C:\\scan\\bad\\..\\a.yml", "C:\\scan\\bad", "win32"],
  ] as const;
  for (const [printed, root, platform] of cases) {
    assert.equal(toScanPath(printed, root, platform), null, printed);
  }
});
