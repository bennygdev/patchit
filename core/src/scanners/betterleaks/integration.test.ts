import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  buildFakeRepo,
  type FakeRepo,
  FILES,
  fakeGithubToken,
  fakeTokens,
  tokenValues,
} from "../../../test/fixtures/betterleaks/fake-repo.ts";
import { fetchVia, startFakeServer } from "../../../test/fixtures/install/fake-server.ts";
import { type TempCache, tempCache } from "../../../test/fixtures/install/temp-cache.ts";
import type { ReportedFinding } from "../../findings/schema.ts";
import { openLocalFolder } from "../../source/local.ts";
import { installScanner } from "../install/install.ts";
import { loadPins, type Pins, type PlatformName, platformPinFor } from "../install/pins.ts";
import { currentHost, platformName } from "../install/platform.ts";
import { verifyInstalled } from "../install/verify.ts";
import { findGit, type GitBinary } from "../run/git.ts";
import type { SpawnFn } from "../run/kill.ts";
import type { RunnerDeps } from "../run/launch.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner, type ScannerBinary } from "../run/scanner.ts";
import { betterleaksArgs, commonFlags } from "./args.ts";
import { betterleaksConfig, writeConfig } from "./config.ts";
import { runBetterleaksHistory } from "./history.ts";
import { runBetterleaksWorkingTree } from "./lane.ts";
import type { BetterleaksLane, BetterleaksRequest } from "./outcome.ts";
import { redactWithBetterleaks } from "./redact.ts";
import { parseReport } from "./report.ts";

// Runs the pinned Betterleaks for real: PATCHIT_INTEGRATION=1, and PATCHIT_SCANNER_ASSETS set
// to a folder holding betterleaks/<release asset>, already downloaded and verified
const ASSETS = process.env.PATCHIT_SCANNER_ASSETS;
const skip = process.env.PATCHIT_INTEGRATION !== "1" || ASSETS === undefined;

const PLANTED_ENV = ["BETTERLEAKS_CONFIG", "GITLEAKS_CONFIG"] as const;

describe("Betterleaks v1.10.1, installed and run for real", { skip }, () => {
  const tokens = fakeTokens();
  const saved = new Map<string, string | undefined>();
  const outputs: unknown[] = [];
  let pins: Pins;
  let platform: PlatformName | null;
  let cache: TempCache;
  let work: string;
  let git: GitBinary;
  let repo: FakeRepo;
  let binary: ScannerBinary;
  let base: BetterleaksRequest;

  before(async () => {
    pins = await loadPins();
    platform = platformName(currentHost());
    const pin = platformPinFor(pins, "betterleaks", platform);
    assert.ok(pin !== undefined && ASSETS !== undefined, "no Betterleaks build for this machine");
    const server = await startFakeServer();
    const tool = pins.tools.betterleaks;
    server.routes.set(`/${tool.repo}/releases/download/${tool.version}/${pin.asset}`, {
      body: await readFile(join(ASSETS, "betterleaks", pin.asset)),
    });
    cache = await tempCache();
    const installed = await installScanner({
      ...cache,
      fetch: fetchVia(server),
      pins,
      tool: "betterleaks",
      platform,
    });
    await server.close();
    assert.ok(installed.ok, installed.ok ? "" : installed.message);
    const verified = await verifyInstalled({ ...cache, pins, tool: "betterleaks", platform });
    assert.equal(verified.state, "ok");
    binary = { path: installed.path, sha256: pin.binarySha256 };

    const found = await findGit();
    assert.ok(found !== null, "these tests need git");
    git = found;
    work = await realpath(await mkdtemp(join(tmpdir(), "patchit-betterleaks-it-")));
    const root = join(work, "repo");
    await mkdir(root);
    repo = await buildFakeRepo(git, root, tokens, work);
    base = { pins, platform, scannersDir: cache.scannersDir, runner: { tmpRoot: work } };

    // A user's shell pointing Betterleaks at the planted config, which the runner must drop
    for (const name of PLANTED_ENV) {
      saved.set(name, process.env[name]);
      process.env[name] = join(root, ".gitleaks.toml");
    }
  });

  after(async () => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    // A secret never enters a finding, a note, an error or a message
    const text = JSON.stringify(outputs);
    for (const secret of tokenValues(tokens)) assert.equal(text.includes(secret), false);
    await cache?.cleanup();
    if (work !== undefined) await rm(work, { recursive: true, force: true });
  });

  const keep = (lane: BetterleaksLane): BetterleaksLane => {
    outputs.push(lane);
    return lane;
  };

  const found = (lane: BetterleaksLane): Map<string, ReportedFinding> => {
    assert.equal(lane.state, "done", JSON.stringify(lane));
    return new Map(lane.state === "done" ? lane.findings.map((f) => [f.location.path, f]) : []);
  };

  // A run with hand-made arguments, to show what each guard stops
  async function rawRun(
    args: (config: string, dirs: Parameters<typeof commonFlags>[1]) => string[],
    runner: RunnerDeps = {},
  ) {
    const config = betterleaksConfig({ kind: "plain" }, process.platform);
    const run = await runScanner(
      {
        binary,
        tool: { tool: "betterleaks", mode: "dir" },
        args: (dirs) => args(writeConfig(dirs, config), dirs),
        limits: RUN_LIMITS["betterleaks-dir"],
      },
      { tmpRoot: work, ...runner },
    );
    assert.equal(run.kind, "ran");
    if (run.kind !== "ran" || run.report?.state !== "read") return [];
    const parsed = parseReport(run.report.bytes);
    assert.ok(parsed.ok);
    return parsed.ok ? parsed.hits : [];
  }

  test("the planted config hides everything; ours finds all four", async () => {
    const planted = join(repo.root, ".gitleaks.toml");
    const theirs = await rawRun((_, dirs) => [
      "dir",
      ...commonFlags(planted, dirs),
      "--",
      repo.root,
    ]);
    assert.equal(theirs.length, 0);
    // The env var alone hides everything too, if it reaches Betterleaks
    const leakEnv: SpawnFn = (file, args, options) =>
      nodeSpawn(file, args, { ...options, env: { ...options.env, BETTERLEAKS_CONFIG: planted } });
    const viaEnv = await rawRun(
      (config, dirs) => ["dir", ...commonFlags(config, dirs).slice(1), "--", repo.root],
      { spawn: leakEnv },
    );
    assert.equal(viaEnv.length, 0);

    const lane = keep(
      await runBetterleaksWorkingTree({
        ...base,
        root: { kind: "github", path: repo.root, betterleaksPath: repo.root },
        git,
      }),
    );
    assert.deepEqual([...found(lane).keys()].sort(), [
      ".env",
      "allowed.js",
      "app.js",
      "config/aws.ini",
    ]);
  });

  test("a root ignore file hides findings in place; the staged copy shows them all", async () => {
    const slashed = repo.root.replaceAll("\\", "/");
    const ignore = ["app.js:github-pat:2", "config/aws.ini:aws-access-token:2", ".env:github-pat:1"]
      .map((entry) => `${slashed}/${entry}`)
      .join("\n");
    await writeFile(join(repo.root, ".gitleaksignore"), `${ignore}\n`);
    const inPlace = keep(
      await runBetterleaksWorkingTree({
        ...base,
        root: { kind: "local", path: repo.root, betterleaksPath: repo.root },
        git,
      }),
    );
    assert.deepEqual([...found(inPlace).keys()], ["allowed.js"]);

    const opened = await openLocalFolder({ path: repo.root, roots: null, tmpRoot: work });
    assert.ok(opened.ok);
    if (!opened.ok) return;
    try {
      const staged = opened.root.betterleaksPath;
      assert.ok(staged !== null && staged !== repo.root);
      const root = { kind: opened.root.kind, path: opened.root.path, betterleaksPath: staged };
      const lane = keep(await runBetterleaksWorkingTree({ ...base, root, git }));
      const byPath = found(lane);
      assert.deepEqual([...byPath.keys()].sort(), [
        ".env",
        "allowed.js",
        "app.js",
        "config/aws.ini",
      ]);
      const tracked = (path: string) => {
        const f = byPath.get(path);
        return f?.kind === "secret" ? f.secret.tracked : null;
      };
      assert.equal(tracked("app.js"), "tracked");
      assert.equal(tracked("config/aws.ini"), "tracked");
      assert.equal(tracked("allowed.js"), "tracked");
      assert.equal(tracked(".env"), "untracked");
      assert.deepEqual(byPath.get("allowed.js")?.suppressedInCode, {
        marker: "gitleaks:allow",
        path: "allowed.js",
        line: 1,
      });
      assert.equal(byPath.get("app.js")?.suppressedInCode, null);
    } finally {
      await opened.root.dispose();
      await writeFile(join(repo.root, ".gitleaksignore"), FILES.plantedIgnore);
    }
  });

  test("history: a bare mirror finds the deleted file, and the committed ignore file is unseen", async () => {
    // In the working copy, git mode obeys the committed .gitleaksignore and hides three
    const worktree = await runScanner(
      {
        binary,
        tool: { tool: "betterleaks", mode: "git" },
        args: (dirs) =>
          betterleaksArgs(
            { kind: "git", mirror: repo.root },
            writeConfig(dirs, betterleaksConfig({ kind: "plain" }, process.platform)),
            dirs,
          ),
        limits: RUN_LIMITS["betterleaks-git"],
      },
      { tmpRoot: work },
    );
    assert.ok(worktree.kind === "ran" && worktree.report?.state === "read");
    const hidden = parseReport(worktree.report.bytes);
    assert.deepEqual(hidden.ok ? hidden.hits.map((h) => h.file) : null, ["old.js"]);

    const lane = keep(
      await runBetterleaksHistory({ ...base, source: { kind: "local", folder: repo.root }, git }),
    );
    const byPath = found(lane);
    assert.deepEqual([...byPath.keys()].sort(), [
      "allowed.js",
      "app.js",
      "config/aws.ini",
      "old.js",
    ]);
    const old = byPath.get("old.js");
    assert.equal(old?.kind, "secret");
    if (old?.kind !== "secret") return;
    assert.deepEqual(old.secret.commits, [repo.commits[0]]);
    assert.equal(old.secret.tracked, "history");
    assert.equal(old.location.line, 1);
    assert.match(
      lane.state === "done" ? (lane.commitDates[repo.commits[0] ?? ""] ?? "") : "",
      /^\d{4}-/,
    );
  });

  test("stdin redaction replaces the lines holding the fake secrets", async () => {
    const token = fakeGithubToken();
    const text = `line one\nconst k = "${token}";\n${FILES.aws(tokens)}last\n`;
    const result = await redactWithBetterleaks(text, base);
    outputs.push(result);
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) return;
    for (const secret of [token, tokens.awsKeyId, tokens.awsSecret]) {
      assert.equal(result.text.includes(secret), false);
    }
    assert.equal(
      result.text,
      [
        "line one",
        "[REDACTED:github-pat]",
        "[default]",
        "[REDACTED:aws-access-token]",
        "[REDACTED:aws-access-token]",
        "last",
        "",
      ].join("\n"),
    );
  });

  test("local folders skip the default list at the root only; copies are scanned whole", async () => {
    const root = join(work, "build", "proj");
    await mkdir(join(root, "dist"), { recursive: true });
    await writeFile(join(root, "app.js"), FILES.app(tokens));
    await writeFile(join(root, "dist", "bundle.js"), FILES.app(tokens));
    const local = keep(
      await runBetterleaksWorkingTree({
        ...base,
        root: { kind: "local", path: root, betterleaksPath: root },
        git,
      }),
    );
    assert.deepEqual([...found(local).keys()], ["app.js"]);
    const copy = keep(
      await runBetterleaksWorkingTree({
        ...base,
        root: { kind: "upload", path: root, betterleaksPath: root },
        git,
      }),
    );
    assert.deepEqual([...found(copy).keys()].sort(), ["app.js", "dist/bundle.js"]);
  });
});
