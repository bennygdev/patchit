import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import {
  type FakeServer,
  fetchVia,
  startFakeServer,
} from "../../../test/fixtures/install/fake-server.ts";
import { makeTarGz } from "../../../test/fixtures/install/make-tar.ts";
import { makeZip } from "../../../test/fixtures/install/make-zip.ts";
import { tempCache } from "../../../test/fixtures/install/temp-cache.ts";
import { assetPath, type TestAsset, testPins } from "../../../test/fixtures/install/test-pins.ts";
import { type InstallRequest, installScanner } from "./install.ts";
import { verifyInstalled } from "./verify.ts";

// Random bytes pack like real binaries do, well inside the 4 × cap
const BETTERLEAKS = randomBytes(6000);
const ZIZMOR = randomBytes(6000);
const OSV = randomBytes(6000);

const tarAsset: TestAsset = {
  asset: "betterleaks_linux_x64.tar.gz",
  bytes: makeTarGz([
    { name: "LICENSE", data: "MIT" },
    { name: "README.md", data: "read me" },
    { name: "betterleaks", data: BETTERLEAKS },
  ]),
  archive: "tar.gz",
  entry: "betterleaks",
  binary: BETTERLEAKS,
};
const zipAsset: TestAsset = {
  asset: "zizmor-x86_64-pc-windows-msvc.zip",
  bytes: makeZip([{ name: "zizmor.exe", data: ZIZMOR }]),
  archive: "zip",
  entry: "zizmor.exe",
  binary: ZIZMOR,
};
const bareAsset: TestAsset = {
  asset: "osv-scanner_darwin_arm64",
  bytes: OSV,
  archive: "none",
  entry: null,
  binary: OSV,
};
const pins = testPins({
  betterleaks: { "linux-x64": tarAsset },
  zizmor: { "win-x64": zipAsset },
  "osv-scanner": { "mac-arm64": bareAsset },
});

let server: FakeServer;
before(async () => {
  server = await startFakeServer();
  server.routes.set(assetPath("betterleaks", tarAsset.asset), { body: tarAsset.bytes });
  server.routes.set(assetPath("zizmor", zipAsset.asset), { body: zipAsset.bytes });
  server.routes.set(assetPath("osv-scanner", bareAsset.asset), { body: bareAsset.bytes });
});
after(() => server.close());

async function withCache(run: (cache: Awaited<ReturnType<typeof tempCache>>) => Promise<void>) {
  const cache = await tempCache();
  try {
    await run(cache);
  } finally {
    await cache.cleanup();
  }
}

function request(cache: Awaited<ReturnType<typeof tempCache>>, over: Partial<InstallRequest>) {
  return {
    fetch: fetchVia(server),
    pins,
    tool: "betterleaks",
    platform: "linux-x64",
    scannersDir: cache.scannersDir,
    downloadsDir: cache.downloadsDir,
    ...over,
  } satisfies InstallRequest;
}

test("installs tar.gz, zip and bare binaries read-only into the cache layout", async () => {
  await withCache(async (cache) => {
    const cases = [
      ["betterleaks", "linux-x64", "betterleaks", BETTERLEAKS],
      ["zizmor", "win-x64", "zizmor.exe", ZIZMOR],
      ["osv-scanner", "mac-arm64", "osv-scanner", OSV],
    ] as const;
    for (const [tool, platform, fileName, binary] of cases) {
      const result = await installScanner(request(cache, { tool, platform }));
      assert.ok(result.ok, tool);
      assert.equal(result.path, join(cache.scannersDir, tool, "v1.0.0", platform, fileName));
      assert.equal(result.alreadyInstalled, false);
      assert.deepEqual(await readFile(result.path), binary);
      assert.equal((await stat(result.path)).mode & 0o222, 0, `${tool} is read-only`);
      if (process.platform !== "win32") {
        assert.equal((await stat(dirname(result.path))).mode & 0o777, 0o555, "folder sealed");
      }
      assert.deepEqual(await readdir(dirname(result.path)), [fileName]);
      const check = await verifyInstalled({ pins, tool, platform, scannersDir: cache.scannersDir });
      assert.deepEqual(check, { state: "ok", path: result.path });
    }
    assert.deepEqual(await cache.downloads(), []);
    const again = await installScanner(request(cache, {}));
    assert.ok(again.ok && again.alreadyInstalled);
  });
});

test("a wrong hash or a truncated download installs nothing and leaves no temp file", async () => {
  await withCache(async (cache) => {
    const tampered = Buffer.from(tarAsset.bytes);
    tampered.writeUInt8(tampered.readUInt8(100) ^ 0xff, 100);
    // A traversing archive behind a wrong hash: the hash is checked before anything is parsed
    const hostile = makeTarGz([{ name: "../evil", data: "x" }]);
    const padded = Buffer.concat([hostile, Buffer.alloc(tarAsset.bytes.length)]);
    const bodies = [
      ["hash_mismatch", { body: tampered }],
      ["hash_mismatch", { body: padded.subarray(0, tarAsset.bytes.length) }],
      ["truncated", { body: tarAsset.bytes, dropAfter: 100 }],
    ] as const;
    for (const [code, route] of bodies) {
      server.routes.set(assetPath("betterleaks", tarAsset.asset), route);
      const result = await installScanner(request(cache, {}));
      assert.equal(result.ok ? "ok" : result.code, code);
      const check = await verifyInstalled(request(cache, {}));
      assert.equal(check.state, "not_installed");
      assert.deepEqual(await cache.downloads(), []);
    }
    server.routes.set(assetPath("betterleaks", tarAsset.asset), { body: tarAsset.bytes });
  });
});

test("an archive that verifies but unpacks badly installs nothing", async () => {
  const traversing = makeTarGz([{ name: "/etc/evil" }, { name: "betterleaks", data: BETTERLEAKS }]);
  // 1 MiB of zeros packs to about 1 KiB, far past 4 × the asset size
  const bomb = makeTarGz([{ name: "betterleaks", data: Buffer.alloc(1 << 20) }]);
  const cases: [string, Buffer, Buffer][] = [
    ["unsafe_entry", traversing, BETTERLEAKS],
    ["entry_missing", makeTarGz([{ name: "LICENSE", data: randomBytes(4000) }]), BETTERLEAKS],
    ["too_large", bomb, Buffer.alloc(1 << 20)],
    ["binary_mismatch", tarAsset.bytes, Buffer.from("another binary")],
  ];
  await withCache(async (cache) => {
    for (const [code, bytes, binary] of cases) {
      const asset = `${code}.tar.gz`;
      const hostilePins = testPins({
        betterleaks: { "linux-x64": { ...tarAsset, asset, bytes, binary } },
      });
      server.routes.set(assetPath("betterleaks", asset), { body: bytes });
      const result = await installScanner(request(cache, { pins: hostilePins }));
      assert.equal(result.ok ? "ok" : result.code, code);
      const check = await verifyInstalled(request(cache, { pins: hostilePins }));
      assert.equal(check.state, "not_installed", code);
      assert.deepEqual(await cache.downloads(), []);
    }
  });
});

test("a platform with no build is not available", async () => {
  await withCache(async (cache) => {
    const winArm = await installScanner(request(cache, { tool: "zizmor", platform: "win-arm64" }));
    assert.deepEqual(winArm, {
      ok: false,
      code: "not_available",
      message: "No zizmor build for Windows on Arm.",
    });
    const unknown = await installScanner(request(cache, { platform: null }));
    assert.equal(unknown.ok ? "ok" : unknown.message, "No build for this platform.");
  });
});

test("a cache file changed after install is caught, never silently repaired", async () => {
  await withCache(async (cache) => {
    const installed = await installScanner(request(cache, {}));
    assert.ok(installed.ok);
    await chmod(installed.path, 0o644);
    await appendFile(installed.path, "tampered");
    const check = await verifyInstalled(request(cache, {}));
    assert.equal(check.state, "changed");

    const before = server.requests.length;
    const refused = await installScanner(request(cache, {}));
    assert.equal(refused.ok ? "ok" : refused.code, "changed");
    assert.equal(server.requests.length, before, "no download without Reinstall");

    const reinstalled = await installScanner(request(cache, { reinstall: true }));
    assert.ok(reinstalled.ok && !reinstalled.alreadyInstalled);
    assert.equal((await verifyInstalled(request(cache, {}))).state, "ok");

    // Something other than a file in the binary's place is a change too
    await chmod(dirname(installed.path), 0o755);
    await chmod(installed.path, 0o644);
    await rm(installed.path);
    await mkdir(installed.path);
    assert.equal((await verifyInstalled(request(cache, {}))).state, "changed");
  });
});

test("a symlink in the binary's place is a change, even to an identical file", async (t) => {
  await withCache(async (cache) => {
    const installed = await installScanner(request(cache, {}));
    assert.ok(installed.ok);
    const copy = `${installed.path}.copy`;
    await chmod(dirname(installed.path), 0o755);
    await copyFile(installed.path, copy);
    await chmod(installed.path, 0o644);
    await rm(installed.path);
    const linked = await symlink(copy, installed.path, "file").then(
      () => true,
      () => false,
    );
    // Windows needs Developer Mode or admin rights for symlinks; CI on Linux runs this case
    if (!linked) {
      t.skip("symlinks need extra rights here");
      return;
    }
    assert.equal((await verifyInstalled(request(cache, {}))).state, "changed");
  });
});
