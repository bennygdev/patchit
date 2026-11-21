import assert from "node:assert/strict";
import { test } from "node:test";
import { currentHost, platformLabel, platformName } from "./platform.ts";

test("maps the six supported platforms", () => {
  const cases: [string, string, string][] = [
    ["win32", "x64", "win-x64"],
    ["win32", "arm64", "win-arm64"],
    ["linux", "x64", "linux-x64"],
    ["linux", "arm64", "linux-arm64"],
    ["darwin", "x64", "mac-x64"],
    ["darwin", "arm64", "mac-arm64"],
  ];
  for (const [platform, arch, expected] of cases) {
    assert.equal(platformName({ platform, arch, glibc: true }), expected);
  }
  assert.equal(platformLabel("win-arm64"), "Windows on Arm");
});

test("musl, FreeBSD and 32-bit have no scanners", () => {
  assert.equal(platformName({ platform: "linux", arch: "x64", glibc: false }), null);
  assert.equal(platformName({ platform: "freebsd", arch: "x64", glibc: false }), null);
  assert.equal(platformName({ platform: "win32", arch: "ia32", glibc: false }), null);
  assert.equal(platformName({ platform: "linux", arch: "arm", glibc: true }), null);
});

test("reads the running host", () => {
  const host = currentHost();
  assert.equal(host.platform, process.platform);
  assert.equal(host.arch, process.arch);
  if (process.platform === "win32") assert.equal(platformName(host), `win-${process.arch}`);
});
