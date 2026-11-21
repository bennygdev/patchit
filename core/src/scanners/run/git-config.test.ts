import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { decode, makeTmpRoot, runDirsIn } from "../../../test/fixtures/run/harness.ts";
import { findGit, runGit, safeDirectoryConfig } from "./git.ts";
import type { SpawnFn } from "./kill.ts";
import { RUN_LIMITS } from "./limits.ts";

const WINDOWS = process.platform === "win32";
const tmpRoot = makeTmpRoot();
after(() => rmSync(tmpRoot, { recursive: true, force: true }));

type Seen = { env: NodeJS.ProcessEnv; config: string | null };

// Records each child's env and, while the run dir still exists, its global config file
function spying(seen: Seen[]): SpawnFn {
  return (file, args, options) => {
    const global = options.env?.GIT_CONFIG_GLOBAL;
    const config =
      global === undefined || global === "/dev/null" ? null : readFileSync(global, "utf8");
    seen.push({ env: { ...options.env }, config });
    return nodeSpawn(file, args, options);
  };
}

describe("safeDirectoryConfig", () => {
  test("holds only [safe], with the folder and its .git, quoted, in forward slashes", () => {
    assert.equal(
      safeDirectoryConfig("/src", "linux"),
      '[safe]\n\tdirectory = "/src"\n\tdirectory = "/src/.git"\n',
    );
    assert.equal(
      safeDirectoryConfig("C:\\work\\my repo#1;x", "win32"),
      '[safe]\n\tdirectory = "C:/work/my repo#1;x"\n\tdirectory = "C:/work/my repo#1;x/.git"\n',
    );
    assert.equal(
      safeDirectoryConfig("/", "linux"),
      '[safe]\n\tdirectory = "/"\n\tdirectory = "/.git"\n',
    );
  });

  test("refuses any folder that could end the value, start a section or widen it", () => {
    const hostile = [
      "",
      '/src"\n[core]\n\tfsmonitor = /tmp/evil',
      "/src\n[core]\n\tfsmonitor = /tmp/evil",
      "/src\r[core]",
      "/src]\n[core",
      "/src/[core]",
      "/src/a\\",
      '/src/a\\"',
      "/src/a\u0000b",
      "/src/a\tb",
      "/src/a\u0085b",
      "/src/a\u2028b",
      "/src/a\u2029b",
      "/src/*",
      "*",
      // Each refused character on its own
      '/src/a"b',
      "/src/a[b",
      "/src/a]b",
      "/src/a\\b",
      "/src/a*b",
      "/src/a\nb",
    ];
    for (const folder of hostile) {
      assert.equal(safeDirectoryConfig(folder, "linux"), null, JSON.stringify(folder));
    }
    // A backslash is a separator on Windows, so only there is it turned into a slash
    assert.equal(safeDirectoryConfig("C:\\a]b", "win32"), null);
  });
});

describe("runGit with a child safe.directory", async () => {
  const git = await findGit();
  const skip = git === null ? "git isn't installed" : false;
  // A space, # and ; would cut an unquoted config value short
  const folder = WINDOWS ? "C:\\work\\my project #1;x" : "/src/my project #1;x";
  const shown = folder.replaceAll("\\", "/");

  test("points GIT_CONFIG_GLOBAL at a [safe] file in the run dir, removed with it", {
    skip,
  }, async () => {
    if (git === null) return;
    const seen: Seen[] = [];
    const outcome = await runGit(
      {
        git,
        args: ["config", "--show-scope", "--get-all", "safe.directory"],
        safeDirectory: folder,
        childSafeDirectory: folder,
        limits: RUN_LIMITS["git-ls-files"],
      },
      { tmpRoot, spawn: spying(seen) },
    );
    assert.ok(outcome.kind === "ran");
    assert.deepEqual(decode(outcome.result.stdout).split("\n").filter(Boolean), [
      `global\t${shown}`,
      `global\t${shown}/.git`,
      `command\t${shown}`,
    ]);
    const [child] = seen;
    const file = child?.env.GIT_CONFIG_GLOBAL ?? "";
    assert.equal(child?.config, safeDirectoryConfig(folder, process.platform));
    assert.ok(dirname(file).startsWith(join(tmpRoot, "patchit-run-")));
    assert.equal(child?.env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(child?.env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(existsSync(file), false);
    assert.deepEqual(runDirsIn(tmpRoot), []);
  });

  test("without it, git's global config stays the null device", { skip }, async () => {
    if (git === null) return;
    const seen: Seen[] = [];
    await runGit(
      { git, args: ["--version"], safeDirectory: folder, limits: RUN_LIMITS["git-ls-files"] },
      { tmpRoot, spawn: spying(seen) },
    );
    assert.equal(seen[0]?.env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(seen[0]?.config, null);
  });

  test("a folder the config can't hold as is never starts git", { skip }, async () => {
    if (git === null) return;
    const seen: Seen[] = [];
    const request = {
      git,
      args: ["--version"],
      childSafeDirectory: `${folder}"\n[core]\n\tfsmonitor = evil`,
      limits: RUN_LIMITS["git-ls-files"],
    };
    await assert.rejects(runGit(request, { tmpRoot, spawn: spying(seen) }), /config file/);
    assert.equal(seen.length, 0);
  });
});
