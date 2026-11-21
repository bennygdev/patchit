import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { appendFile, chmod } from "node:fs/promises";
import { test } from "node:test";
import { tempCache } from "../../../test/fixtures/install/temp-cache.ts";
import { type TestAsset, testPins } from "../../../test/fixtures/install/test-pins.ts";
import { binaryFileName, installDir, placeBinary } from "./cache.ts";
import { scannerDoctor } from "./doctor.ts";

const bare = (asset: string): TestAsset => {
  const bytes = randomBytes(64);
  return { asset, bytes, archive: "none", entry: null, binary: bytes };
};
const assets = { osv: bare("osv"), betterleaks: bare("betterleaks"), zizmor: bare("zizmor") };
const pins = testPins({
  "osv-scanner": { "linux-x64": assets.osv },
  betterleaks: { "linux-x64": assets.betterleaks },
  zizmor: { "linux-x64": assets.zizmor, "win-x64": assets.zizmor },
});
const linux = { platform: "linux", arch: "x64", glibc: true };

test("reports ok, not installed, changed, installing and failed without changing anything", async () => {
  const cache = await tempCache();
  try {
    const place = (tool: "osv-scanner" | "betterleaks", bytes: Buffer) =>
      placeBinary(
        installDir(cache.scannersDir, tool, "v1.0.0", "linux-x64"),
        binaryFileName(tool, "linux-x64"),
        bytes,
      );
    const osv = await place("osv-scanner", assets.osv.binary);
    const betterleaks = await place("betterleaks", assets.betterleaks.binary);
    assert.ok(osv.ok && betterleaks.ok);
    await chmod(betterleaks.path, 0o644);
    await appendFile(betterleaks.path, "x");

    const report = await scannerDoctor({ pins, host: linux, scannersDir: cache.scannersDir });
    assert.equal(report.platform, "linux-x64");
    assert.deepEqual(
      report.scanners.map((s) => [s.tool, s.version, s.state]),
      [
        ["osv-scanner", "v1.0.0", "ok"],
        ["betterleaks", "v1.0.0", "changed"],
        ["zizmor", "v1.0.0", "not_installed"],
      ],
    );
    assert.equal(report.scanners[0]?.message, null);
    assert.match(report.scanners[1]?.message ?? "", /changed since install/);

    const activity = {
      installing: new Set(["osv-scanner"] as const),
      lastErrors: new Map([["zizmor", "The download doesn't match its pinned SHA-256."]] as const),
    };
    const busy = await scannerDoctor({
      pins,
      host: linux,
      scannersDir: cache.scannersDir,
      activity,
    });
    assert.deepEqual(
      busy.scanners.map((s) => s.state),
      ["installing", "changed", "failed"],
    );
    assert.equal(busy.scanners[2]?.message, "The download doesn't match its pinned SHA-256.");
  } finally {
    await cache.cleanup();
  }
});

test("reports not available for missing builds and unsupported hosts", async () => {
  const cache = await tempCache();
  try {
    const windows = await scannerDoctor({
      pins,
      host: { platform: "win32", arch: "x64", glibc: false },
      scannersDir: cache.scannersDir,
    });
    assert.equal(windows.platform, "win-x64");
    assert.deepEqual(
      windows.scanners.map((s) => s.state),
      ["not_available", "not_available", "not_installed"],
    );
    const musl = await scannerDoctor({
      pins,
      host: { platform: "linux", arch: "x64", glibc: false },
      scannersDir: cache.scannersDir,
    });
    assert.equal(musl.platform, "linux-x64-musl");
    for (const row of musl.scanners) {
      assert.deepEqual([row.state, row.message], ["not_available", "No build for this platform."]);
    }
  } finally {
    await cache.cleanup();
  }
});
