import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { after, before, describe, test } from "node:test";
import { type TempCache, tempCache } from "../../../test/fixtures/install/temp-cache.ts";
import { copyProject, type ProjectName } from "../../../test/fixtures/osv/projects.ts";
import { installScanner } from "../install/install.ts";
import { loadPins, type Pins, type PlatformName, platformPinFor } from "../install/pins.ts";
import { currentHost, platformName } from "../install/platform.ts";
import type { RunnerDeps } from "../run/launch.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner } from "../run/scanner.ts";
import { configPathIn, OSV_CONFIG, type OsvMode, osvArgs } from "./args.ts";
import { runOsvLane } from "./lane.ts";

// PATCHIT_INTEGRATION=1 runs the pinned OSV-Scanner for real, online against api.osv.dev.
// PATCHIT_SCANNER_ASSETS names a folder of release assets to install from instead of GitHub.
const ENABLED = process.env.PATCHIT_INTEGRATION === "1";
const WINDOWS = process.platform === "win32";

let pins: Pins;
let platform: PlatformName | null;
let cache: TempCache;
let work: string;
let binary: { path: string; sha256: string };
let runner: RunnerDeps;

async function assetFetch(): Promise<typeof fetch> {
  const folder = process.env.PATCHIT_SCANNER_ASSETS;
  if (folder === undefined) return fetch;
  return (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    const name = url.slice(url.lastIndexOf("/") + 1);
    const bytes = await readFile(join(folder, name)).catch(() =>
      readFile(join(folder, "osv", name)),
    );
    return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
  }) as typeof fetch;
}

// A fake `go` and `cargo` first on PATH: call analysis would run them and leave a marker
async function fakeToolchain(dir: string): Promise<string> {
  await mkdir(dir);
  for (const tool of ["go", "cargo"]) {
    const version = `${tool} version go1.25.4`;
    if (WINDOWS) {
      const script = ["@echo off", `echo ${tool} %* >> "%~dp0CALLED"`, `echo ${version}`, ""];
      await writeFile(join(dir, `${tool}.bat`), script.join("\r\n"));
    } else {
      const script = `#!/bin/sh\necho "${tool} $*" >> "$(dirname "$0")/CALLED"\necho "${version}"\n`;
      await writeFile(join(dir, tool), script);
      await chmod(join(dir, tool), 0o755);
    }
  }
  return join(dir, "CALLED");
}

async function scanRootWith(name: string, projects: readonly ProjectName[]): Promise<string> {
  const root = join(work, name);
  await mkdir(root);
  for (const project of projects) await copyProject(project, root);
  return realpath(root);
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else
        files[relative(root, path)] = createHash("sha256")
          .update(await readFile(path))
          .digest("hex");
    }
  };
  await walk(root);
  return files;
}

// The runner with our args, minus one flag: the controls that show each flag matters
async function rawRun(scanRoot: string, drop: string | null, mode: OsvMode = { kind: "online" }) {
  const run = await runScanner(
    {
      binary,
      tool: { tool: "osv-scanner", osvCacheDir: join(work, "osv-cache") },
      args: (dirs) => {
        writeFileSync(configPathIn(dirs), OSV_CONFIG, { flag: "wx" });
        return osvArgs({ scanRoot, mode, excludeDirs: [] }, configPathIn(dirs)).filter(
          (arg) => arg !== drop,
        );
      },
      limits: RUN_LIMITS["osv-scan"],
    },
    runner,
  );
  assert.equal(run.kind, "ran");
  if (run.kind !== "ran") throw new Error("unreachable");
  return { exitCode: run.result.exitCode, stderr: new TextDecoder().decode(run.result.stderr) };
}

const lane = (scanRoot: string, mode: OsvMode = { kind: "online" }) =>
  runOsvLane(
    {
      pins,
      platform,
      scannersDir: cache.scannersDir,
      osvCacheDir: join(work, "osv-cache"),
      scanRoot,
      mode,
    },
    { runner },
  );

describe("the pinned OSV-Scanner", { skip: !ENABLED }, () => {
  let called: string;

  before(async () => {
    pins = await loadPins();
    platform = platformName(currentHost());
    cache = await tempCache();
    work = await realpath(await mkdtemp(join(tmpdir(), "patchit-osv-it-")));
    await mkdir(join(work, "osv-cache"));
    const installed = await installScanner({
      fetch: await assetFetch(),
      pins,
      tool: "osv-scanner",
      platform,
      scannersDir: cache.scannersDir,
      downloadsDir: cache.downloadsDir,
    });
    assert.ok(installed.ok, installed.ok ? "" : installed.message);
    const pin = platformPinFor(pins, "osv-scanner", platform);
    assert.ok(installed.ok && pin !== undefined);
    binary = { path: installed.path, sha256: pin.binarySha256 };
    called = await fakeToolchain(join(work, "fakebin"));
    const parentEnv = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH"),
    );
    runner = {
      parentEnv: {
        ...parentEnv,
        PATH: `${join(work, "fakebin")}${delimiter}${process.env.PATH ?? ""}`,
      },
    };
  });

  after(async () => {
    await cache?.cleanup();
    if (work !== undefined) await rm(work, { recursive: true, force: true, maxRetries: 5 });
  });

  test("online: every fixture's findings, the planted config ignored, nothing run or written", async () => {
    const root = await scanRootWith("all", ["pnpm", "cargo", "go", "mal", "planted", "vendored"]);
    const before = await snapshot(root);
    const result = await lane(root);
    assert.equal(result.state, "done");
    if (result.state !== "done") return;
    const byPath = (path: string) => result.findings.filter((f) => f.location.path === path);
    const pnpmIds = byPath("pnpm/pnpm-lock.yaml").flatMap((f) => f.ids);
    for (const id of ["GHSA-29mw-wpgm-hmr9", "GHSA-35jh-r3h4-6jhm", "GHSA-xvch-5gv4-984h"]) {
      assert.ok(pnpmIds.includes(id), id);
    }
    assert.equal(byPath("planted/pnpm-lock.yaml").length, byPath("pnpm/pnpm-lock.yaml").length);
    assert.ok(byPath("cargo/Cargo.lock").some((f) => f.ids.includes("RUSTSEC-2021-0003")));
    assert.ok(byPath("go/go.mod").some((f) => f.ids.includes("GO-2022-1059")));
    const [mal] = byPath("mal/pnpm-lock.yaml");
    assert.equal(mal?.primaryId, "MAL-2025-1");
    assert.equal(mal?.package?.malicious, true);
    assert.ok(result.findings.every((f) => !f.location.path.startsWith("vendored/")));
    assert.deepEqual(await snapshot(root), before);
    await assert.rejects(readFile(called), "no go or cargo was run");
  });

  test("control: without --no-call-analysis=all, OSV-Scanner runs go", async () => {
    const root = await scanRootWith("call-analysis", ["go"]);
    await rawRun(root, "--no-call-analysis=all");
    assert.match(await readFile(called, "utf8"), /^go /m);
    await rm(called);
  });

  test("the vendored extractor stays off: no lookup, where the control makes one", async () => {
    const root = await scanRootWith("vendored", ["vendored"]);
    assert.deepEqual(await lane(root), {
      state: "not_checked",
      reason: "no lockfiles or manifests found",
      notParsed: [],
    });
    const ours = await rawRun(root, null);
    assert.match(ours.stderr, /\b0 Extract calls\b/);
    assert.doesNotMatch(ours.stderr, /^Scanned /m);
    // Online, the extractor sends each C file's hash to OSV's determineversion API
    const control = await rawRun(root, "--x-disable-plugins=filesystem/vendored");
    assert.match(control.stderr, /Scanned \S*vendor\S* file/);
    assert.match(control.stderr, /\b[1-9]\d* Extract calls\b/);
  });

  test("offline with no database: exit 127, and the missing ecosystems by name", async () => {
    const root = await scanRootWith("offline", ["pnpm", "cargo", "go"]);
    assert.deepEqual(await lane(root, { kind: "offline", download: false }), {
      state: "failed",
      failure: "offline_db_missing",
      message: "offline database missing for Go, crates.io, npm",
      action: "download_offline",
      ecosystems: ["Go", "crates.io", "npm"],
    });
  });
});
