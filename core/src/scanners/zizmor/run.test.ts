import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { testPins } from "../../../test/fixtures/install/test-pins.ts";
import { repoDir } from "../../../test/fixtures/zizmor/captures.ts";
import { binaryPath } from "../install/cache.ts";
import type { SpawnFn } from "../run/kill.ts";
import { ZIZMOR_FLAGS } from "./args.ts";
import { listZizmorInputs } from "./inputs.ts";
import { runZizmor, type ZizmorRequest } from "./run.ts";

const REPLAY = fileURLToPath(new URL("../../../test/fixtures/zizmor/replay.mjs", import.meta.url));
const CAPTURED = fileURLToPath(
  new URL("../../../test/fixtures/zizmor/captured/linux/", import.meta.url),
);
const BINARY = Buffer.from("a stand-in for the zizmor binary");
const pins = testPins({
  zizmor: {
    "linux-x64": {
      asset: "z.tar.gz",
      bytes: Buffer.from("x"),
      archive: "tar.gz",
      entry: "zizmor",
      binary: BINARY,
    },
  },
});

let root: string;
let scannersDir: string;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "patchit-zizmor-test-"));
  scannersDir = join(root, "scanners");
  const path = binaryPath(scannersDir, "zizmor", "v1.0.0", "linux-x64");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, BINARY);
});
after(() => rm(root, { recursive: true, force: true }));

// Replays a capture through the real runner, and records the arguments it was given
function replaying(name: string, code: number, seen: string[][]): SpawnFn {
  return (_file, args, options) => {
    seen.push([...args]);
    const files = [join(CAPTURED, `${name}.stdout`), join(CAPTURED, `${name}.stderr`)];
    return nodeSpawn(process.execPath, [REPLAY, ...files, String(code)], options);
  };
}

const request = (o: Partial<ZizmorRequest>): ZizmorRequest => ({
  pins,
  platform: "linux-x64",
  scannersDir,
  scanRoot: "/scan/bad",
  hostPlatform: "linux",
  runner: { tmpRoot: root },
  ...o,
});

test("a run passes only the fixed flags and the root, and reads the findings", async () => {
  const seen: string[][] = [];
  const lane = await runZizmor(
    request({ runner: { tmpRoot: root, spawn: replaying("bad", 14, seen) } }),
  );
  assert.deepEqual(seen, [[...ZIZMOR_FLAGS, "/scan/bad"]]);
  assert.equal(lane.state, "done");
  if (lane.state === "done") assert.equal(lane.hits.length, 9);
});

test("exit 3 with a broken file is not checked, with the file named", async () => {
  const lane = await runZizmor(
    request({
      scanRoot: "/scan/unparsed",
      runner: { tmpRoot: root, spawn: replaying("unparsed", 3, []) },
      listInputs: (_root, mode) => listZizmorInputs(repoDir("unparsed"), mode),
    }),
  );
  assert.deepEqual(lane, {
    state: "not_checked",
    reason: "no workflow file could be parsed",
    notParsed: { paths: [".github/workflows/broken.yml"], unnamed: 0 },
    nothingToScan: false,
  });
});

test("no build, no install, a changed binary or a bad root never runs zizmor", async () => {
  const never: SpawnFn = () => {
    throw new Error("zizmor must not start");
  };
  const runner = { tmpRoot: root, spawn: never };
  assert.deepEqual(await runZizmor(request({ platform: "win-arm64", runner })), {
    state: "not_checked",
    reason: "No zizmor build for Windows on Arm.",
    notParsed: { paths: [], unnamed: 0 },
    nothingToScan: false,
  });
  const missing = await runZizmor(request({ scannersDir: join(root, "none"), runner }));
  assert.deepEqual(
    [missing.state, missing.state === "failed" && missing.action],
    ["failed", "reinstall"],
  );
  const swapped = join(root, "swapped");
  const path = binaryPath(swapped, "zizmor", "v1.0.0", "linux-x64");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "a planted binary");
  const changed = await runZizmor(request({ scannersDir: swapped, runner }));
  assert.deepEqual(
    [changed.state, changed.state === "failed" && changed.action],
    ["failed", "reinstall"],
  );
  const bad = await runZizmor(request({ scanRoot: "relative/repo", runner }));
  assert.deepEqual([bad.state, bad.state === "failed" && bad.failure], ["failed", "patchit_bug"]);
  const cancelled = new AbortController();
  cancelled.abort();
  assert.deepEqual(await runZizmor(request({ runner, signal: cancelled.signal })), {
    state: "cancelled",
  });
});
