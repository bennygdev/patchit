import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  decode,
  FAKE_SCANNER,
  makeTmpRoot,
  nodeBinary,
  runDirsIn,
  testLimits,
} from "../../../test/fixtures/run/harness.ts";
import type { SpawnFn } from "./kill.ts";
import type { RunDirs } from "./run-dir.ts";
import { runScanner, type ScannerRun, type ScannerTool } from "./scanner.ts";

const WINDOWS = process.platform === "win32";
const tmpRoot = makeTmpRoot();
const osvCacheDir = join(tmpRoot, "osv-cache");

// Everything a user's shell might hold that must never reach a scanner (DESIGN.md §5.2).
const HOSTILE: Record<string, string> = {
  BETTERLEAKS_CONFIG: "planted.toml",
  BETTERLEAKS_CONFIG_TOML: "[allowlist]",
  GITLEAKS_CONFIG: "planted.toml",
  GITLEAKS_CONFIG_TOML: "[allowlist]",
  ZIZMOR_CONFIG: "planted.yml",
  ZIZMOR_GITHUB_TOKEN: "ghp_plantedzizmor",
  ZIZMOR_NO_ONLINE_AUDITS: "1",
  OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: join(tmpRoot, "planted-cache"),
  OSV_SCANNER_CONFIG: "planted.toml",
  GITHUB_TOKEN: "ghp_plantedgithub",
  GH_TOKEN: "ghp_plantedgh",
  GH_HOST: "planted.example",
  PATCHIT_GITHUB_TOKEN: "ghp_plantedpatchit",
  PATCHIT_ANTHROPIC_API_KEY: "sk-ant-planted",
  ANTHROPIC_API_KEY: "sk-ant-planted",
  OPENAI_API_KEY: "sk-planted",
  GEMINI_API_KEY: "planted",
  AWS_ACCESS_KEY_ID: "AKIAPLANTED",
  AWS_SECRET_ACCESS_KEY: "planted",
  HTTP_PROXY: "http://127.0.0.1:9",
  HTTPS_PROXY: "http://127.0.0.1:9",
  ALL_PROXY: "http://127.0.0.1:9",
  NO_PROXY: "*",
  GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='planted'",
  GIT_SSH_COMMAND: "planted",
  FORCE_COLOR: "1",
  NODE_OPTIONS: "--no-warnings",
  ...(WINDOWS ? {} : { http_proxy: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9" }),
};
const saved = new Map<string, string | undefined>();

before(() => {
  for (const [name, value] of Object.entries(HOSTILE)) {
    saved.set(name, process.env[name]);
    process.env[name] = value;
  }
});

after(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(tmpRoot, { recursive: true, force: true });
});

type EnvReport = {
  env: Record<string, string>;
  cwd: string;
  cwdEntries: string[];
  homeEntries: string[];
  tmpEntries: string[];
};

async function run(
  tool: ScannerTool,
  args: (dirs: RunDirs) => readonly string[],
  reportCap: number | null = null,
): Promise<ScannerRun> {
  const binary = await nodeBinary();
  return runScanner({ binary, tool, args, limits: testLimits({ reportCap }) }, { tmpRoot });
}

function ran(outcome: ScannerRun) {
  assert.equal(outcome.kind, "ran", JSON.stringify(outcome));
  if (outcome.kind !== "ran") throw new Error("unreachable");
  return outcome;
}

async function envOf(tool: ScannerTool): Promise<EnvReport> {
  const outcome = ran(await run(tool, () => [FAKE_SCANNER, "env"]));
  assert.equal(outcome.result.exitCode, 0, outcome.result.stderrTail);
  return JSON.parse(decode(outcome.result.stdout)) as EnvReport;
}

const BASE_KEYS = WINDOWS
  ? ["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "NO_COLOR", "PATH", "PATHEXT", "SYSTEMDRIVE"].concat([
      "SYSTEMROOT",
      "TEMP",
      "TMP",
      "USERDOMAIN",
      "USERNAME",
      "USERPROFILE",
      "WINDIR",
    ])
  : ["HOME", "NO_COLOR", "PATH", "TMPDIR"];
const GIT_KEYS = ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT"];

const TOOLS: [string, ScannerTool, string[]][] = [
  ["osv-scanner", { tool: "osv-scanner", osvCacheDir }, ["OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY"]],
  ["betterleaks dir", { tool: "betterleaks", mode: "dir" }, []],
  ["betterleaks git", { tool: "betterleaks", mode: "git" }, GIT_KEYS],
  ["betterleaks stdin", { tool: "betterleaks", mode: "stdin", input: new Uint8Array() }, []],
  ["zizmor", { tool: "zizmor" }, []],
];

describe("the child's environment", () => {
  for (const [name, tool, extra] of TOOLS) {
    test(`${name} gets only the allowlist, with hostile variables set in the parent`, async () => {
      const { env } = await envOf(tool);
      const keys = Object.keys(env).map((key) => key.toUpperCase());
      assert.deepEqual(keys.sort(), [...BASE_KEYS, ...extra].sort());
      for (const hostile of Object.keys(HOSTILE)) {
        if (hostile !== "OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY")
          assert.equal(env[hostile], undefined);
      }
      assert.equal(env.NO_COLOR, "1");
      if (tool.tool === "osv-scanner") {
        assert.equal(env.OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY, osvCacheDir);
      }
    });
  }

  test("runs in an empty cwd, with home and tmp inside the run dir", async () => {
    const report = await envOf({ tool: "zizmor" });
    const runDir = join(report.cwd, "..");
    assert.equal(join(runDir, ".."), tmpRoot);
    assert.match(runDir.slice(tmpRoot.length + 1), /^patchit-run-/);
    assert.equal(report.cwd, join(runDir, "cwd"));
    assert.deepEqual([report.cwdEntries, report.homeEntries, report.tmpEntries], [[], [], []]);
    const home = WINDOWS ? report.env.USERPROFILE : report.env.HOME;
    assert.equal(home, join(runDir, "home"));
    for (const name of WINDOWS ? ["TEMP", "TMP"] : ["TMPDIR"]) {
      assert.equal(report.env[name], join(runDir, "tmp"));
    }
    if (WINDOWS) assert.equal(`${report.env.HOMEDRIVE}${report.env.HOMEPATH}`, home);
  });
});

describe("the run dir", () => {
  test("is removed after a run, a failing exit, a start failure and a throwing args builder", async () => {
    ran(await run({ tool: "zizmor" }, () => [FAKE_SCANNER, "env"]));
    assert.equal(
      ran(await run({ tool: "zizmor" }, () => [FAKE_SCANNER, "exit", "1"])).result.exitCode,
      1,
    );
    const binary = await nodeBinary();
    const refusingSpawn = () => {
      throw Object.assign(new Error("refused"), { code: "EACCES" });
    };
    const failedStart = await runScanner(
      { binary, tool: { tool: "zizmor" }, args: () => [], limits: testLimits() },
      { tmpRoot, spawn: refusingSpawn },
    );
    assert.deepEqual(failedStart, {
      kind: "start_failed",
      message: "couldn't start the program (EACCES)",
    });
    // The binary vanishing between the hash and the spawn shows up as an async ENOENT.
    const vanished: SpawnFn = (_file, args, options) =>
      nodeSpawn(join(tmpRoot, "vanished-binary"), args, options);
    const lateFailure = await runScanner(
      { binary, tool: { tool: "zizmor" }, args: () => [], limits: testLimits() },
      { tmpRoot, spawn: vanished },
    );
    assert.deepEqual(lateFailure, {
      kind: "start_failed",
      message: "couldn't start the program (ENOENT)",
    });
    const throwing = run({ tool: "zizmor" }, () => {
      throw new Error("a reader bug");
    });
    await assert.rejects(throwing, /a reader bug/);
    assert.deepEqual(runDirsIn(tmpRoot), []);
  });
});

describe("arguments and stdin", () => {
  test("arguments reach the child exactly, with no shell to interpret them", async () => {
    const tricky = [";", "&&", "|", "a;b", "x && y", "p | q", "$(whoami)", "`id`", "%PATH%"]
      .concat(["$HOME", "!x!", "^&", "<in", ">out", '"quoted"', "'single'", 'a\\"b', "end\\"])
      .concat(["with space", "tab\there", "", "--flag=a b", "\\\\server\\share\\"]);
    const outcome = ran(await run({ tool: "zizmor" }, () => [FAKE_SCANNER, "args", ...tricky]));
    assert.deepEqual(JSON.parse(decode(outcome.result.stdout)), tricky);
  });

  test("stdin is closed, so a scanner reading it gets nothing and doesn't wait", async () => {
    const outcome = ran(await run({ tool: "zizmor" }, () => [FAKE_SCANNER, "stdin"]));
    assert.equal(outcome.result.timedOut, false);
    assert.equal(outcome.result.exitCode, 0);
    assert.equal(decode(outcome.result.stdout), "");
  });

  test("Betterleaks' stdin mode gets exactly the bytes it was given", async () => {
    const input = new Uint8Array(300 * 1024).map((_, i) => (i * 7) % 256);
    const tool: ScannerTool = { tool: "betterleaks", mode: "stdin", input };
    const outcome = ran(await run(tool, () => [FAKE_SCANNER, "stdin"]));
    assert.equal(decode(outcome.result.stdout), Buffer.from(input).toString("base64"));
  });
});

describe("the report file", () => {
  const tool: ScannerTool = { tool: "betterleaks", mode: "dir" };
  const writeReport = (size: number) => (dirs: RunDirs) => [
    FAKE_SCANNER,
    "report",
    dirs.report,
    String(size),
  ];

  test("is read when it fits its cap", async () => {
    const outcome = ran(await run(tool, writeReport(1000), 1000));
    assert.deepEqual(outcome.report, { state: "read", bytes: Buffer.alloc(1000, 0x5b) });
  });

  test("is refused unread over its cap, and missing when not written", async () => {
    assert.deepEqual(ran(await run(tool, writeReport(1001), 1000)).report, { state: "too_large" });
    const missing = ran(await run(tool, () => [FAKE_SCANNER, "exit", "0"], 1000));
    assert.deepEqual(missing.report, { state: "missing" });
  });

  test("isn't looked for when the run kind has no report cap", async () => {
    assert.equal(ran(await run(tool, writeReport(10))).report, null);
  });
});
