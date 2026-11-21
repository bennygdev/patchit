import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type TempCache, tempCache } from "../../../test/fixtures/install/temp-cache.ts";
import { testPins } from "../../../test/fixtures/install/test-pins.ts";
import { capturedText, ranWith } from "../../../test/fixtures/osv/captured.ts";
import { installScanner } from "../install/install.ts";
import type { PlatformName } from "../install/pins.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import type { RunDirs } from "../run/run-dir.ts";
import type { ScannerRequest, ScannerRun } from "../run/scanner.ts";
import { CONFIG_FILE, OSV_CONFIG } from "./args.ts";
import { type OsvLaneRequest, runOsvLane } from "./lane.ts";

const PLATFORM: PlatformName = "linux-x64";
const BINARY = randomBytes(4096);
const pins = testPins({
  "osv-scanner": {
    [PLATFORM]: {
      asset: "osv-scanner_linux_amd64",
      bytes: BINARY,
      archive: "none",
      entry: null,
      binary: BINARY,
    },
  },
});

let cache: TempCache;
let work: string;
let scanRoot: string;

before(async () => {
  cache = await tempCache();
  const fetchAsset = (async () =>
    new Response(BINARY, { headers: { "content-length": String(BINARY.length) } })) as typeof fetch;
  const installed = await installScanner({
    fetch: fetchAsset,
    pins,
    tool: "osv-scanner",
    platform: PLATFORM,
    scannersDir: cache.scannersDir,
    downloadsDir: cache.downloadsDir,
  });
  assert.ok(installed.ok);
  work = await realpath(await mkdtemp(join(tmpdir(), "patchit-osv-lane-")));
  scanRoot = join(work, "scan-root");
  await mkdir(scanRoot);
  await mkdir(join(work, "run"));
});

after(async () => {
  await cache.cleanup();
  await rm(work, { recursive: true, force: true });
});

function request(over: Partial<OsvLaneRequest> = {}): OsvLaneRequest {
  return {
    pins,
    platform: PLATFORM,
    scannersDir: cache.scannersDir,
    osvCacheDir: join(work, "osv"),
    scanRoot,
    mode: { kind: "online" },
    ...over,
  };
}

// Stands in for the runner: calls the args builder in a real run dir, then replies
function fakeRun(reply: (args: readonly string[]) => Promise<ScannerRun>) {
  const seen: { request: ScannerRequest; args: readonly string[]; config: string }[] = [];
  const run = async (req: ScannerRequest): Promise<ScannerRun> => {
    const root = await mkdtemp(join(work, "run", "patchit-run-"));
    const dirs: RunDirs = { root, cwd: join(root, "cwd"), home: "", tmp: "", out: "", report: "" };
    const args = req.args(dirs);
    seen.push({ request: req, args, config: await readFile(join(root, CONFIG_FILE), "utf8") });
    return reply(args);
  };
  return { run, seen };
}

async function capturedReply(name: string, exitCode: number): Promise<ScannerRun> {
  const text = await capturedText(name);
  const encoder = new TextEncoder();
  // The capture's root is /scan-root; point it at this test's real root
  const stdout = text.stdout.replaceAll('"/scan-root/', `"${scanRoot.replaceAll("\\", "/")}/`);
  return { kind: "ran", ...ranWith({ exitCode, stdout: encoder.encode(stdout) }) };
}

test("a run gets our config in its run dir, the fixed flags and the verified binary", async () => {
  const { run, seen } = fakeRun(() => capturedReply("cargo", 1));
  const result = await runOsvLane(request({ excludeDirs: ["node_modules"] }), {
    run,
    platform: process.platform,
  });
  assert.equal(result.state, "done");
  assert.equal(result.state === "done" && result.findings[0]?.location.path, "cargo/Cargo.lock");
  const [call] = seen;
  assert.equal(call?.config, OSV_CONFIG);
  assert.ok(call?.args.includes("--no-call-analysis=all"));
  assert.ok(call?.args.includes("--x-exclude=g:**/node_modules"));
  assert.deepEqual(call?.args.slice(-2), ["--", scanRoot]);
  assert.deepEqual(call?.request.tool, { tool: "osv-scanner", osvCacheDir: join(work, "osv") });
  assert.equal(call?.request.limits, RUN_LIMITS["osv-scan"]);
  assert.equal(
    call?.request.binary.sha256,
    pins.tools["osv-scanner"].platforms[PLATFORM]?.binarySha256,
  );
});

test("a download run gets the longer limits", async () => {
  const { run, seen } = fakeRun(() => capturedReply("clean", 0));
  await runOsvLane(request({ mode: { kind: "offline", download: true } }), { run });
  assert.equal(seen[0]?.request.limits, RUN_LIMITS["osv-scan-download"]);
  assert.ok(seen[0]?.args.includes("--download-offline-databases"));
});

test("no build, no install or a changed binary never reaches the runner", async () => {
  const { run, seen } = fakeRun(() => capturedReply("clean", 0));
  assert.deepEqual(await runOsvLane(request({ platform: null }), { run }), {
    state: "not_checked",
    reason: "No build for this platform.",
    notParsed: [],
    nothingToScan: false,
  });
  const missing = await runOsvLane(request({ platform: "mac-arm64" }), { run });
  assert.equal(missing.state, "not_checked");
  const empty = await mkdtemp(join(work, "scanners-"));
  const notInstalled = await runOsvLane(request({ scannersDir: empty }), { run });
  assert.equal(notInstalled.state === "failed" && notInstalled.action, "reinstall");
  assert.equal(seen.length, 0);
});

test("the runner's refusals, start failures and cancels become lane results", async () => {
  const replies: [ScannerRun, string][] = [
    [
      { kind: "refused", reason: "changed", message: "scanner file changed since install" },
      "failed",
    ],
    [{ kind: "start_failed", message: "spawn failed" }, "failed"],
    [{ kind: "cancelled" }, "cancelled"],
  ];
  for (const [reply, state] of replies) {
    const { run } = fakeRun(async () => reply);
    assert.equal((await runOsvLane(request(), { run })).state, state);
  }
  const aborted = AbortSignal.abort();
  assert.deepEqual(await runOsvLane(request({ signal: aborted })), { state: "cancelled" });
  const gone = await runOsvLane(request({ scanRoot: join(work, "missing") }));
  assert.equal(gone.state === "failed" && gone.failure, "start_failed");
});
