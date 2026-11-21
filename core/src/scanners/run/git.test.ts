import assert from "node:assert/strict";
import { chmodSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, describe, test } from "node:test";
import { decode, makeTmpRoot, runDirsIn } from "../../../test/fixtures/run/harness.ts";
import { findGit, GIT_SAFE_OPTIONS, gitArgs, gitVersion, runGit } from "./git.ts";
import { RUN_LIMITS } from "./limits.ts";

const WINDOWS = process.platform === "win32";
const tmpRoot = makeTmpRoot();
after(() => rmSync(tmpRoot, { recursive: true, force: true }));

describe("gitArgs", () => {
  test("puts the safety options before the subcommand", () => {
    assert.deepEqual(gitArgs(["ls-files", "-z"], null, "linux"), [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "protocol.file.allow=user",
      "ls-files",
      "-z",
    ]);
  });

  test("adds safe.directory when asked, with forward slashes on Windows", () => {
    const posix = gitArgs(["status"], "/src/project", "linux");
    assert.deepEqual(posix.slice(GIT_SAFE_OPTIONS.length), [
      "-c",
      "safe.directory=/src/project",
      "status",
    ]);
    const windows = gitArgs(["status"], "C:\\work\\project", "win32");
    assert.deepEqual(windows.slice(GIT_SAFE_OPTIONS.length, -1), [
      "-c",
      "safe.directory=C:/work/project",
    ]);
  });
});

describe("findGit", () => {
  const name = WINDOWS ? "git.exe" : "git";
  const folder = (label: string) => {
    const dir = join(tmpRoot, label);
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  test("skips relative entries, folders without git, and scripts", async () => {
    const empty = folder("empty");
    const scripts = folder("scripts");
    writeFileSync(join(scripts, WINDOWS ? "git.cmd" : "git"), "planted");
    if (!WINDOWS) chmodSync(join(scripts, "git"), 0o644);
    const real = folder("real");
    writeFileSync(join(real, name), "binary");
    if (!WINDOWS) chmodSync(join(real, name), 0o755);
    const searchPath = [".", "", "relative/bin", empty, scripts, real].join(delimiter);
    const found = await findGit({ parentEnv: { PATH: searchPath } });
    assert.deepEqual(found, { path: realpathSync(join(real, name)) });
  });

  test("returns null when no git is on PATH", async () => {
    assert.equal(await findGit({ parentEnv: { PATH: folder("none") } }), null);
    assert.equal(await findGit({ parentEnv: {} }), null);
  });
});

describe("runGit with the system's git", async () => {
  const git = await findGit();
  const skip = git === null ? "git isn't installed" : false;
  const lines = (bytes: Uint8Array) => decode(bytes).split("\n").filter(Boolean);

  test("uses only command-line config, even with config planted in the parent", {
    skip,
  }, async () => {
    if (git === null) return;
    const parentEnv = { ...process.env, GIT_CONFIG_PARAMETERS: "'user.name'='planted'" };
    const outcome = await runGit(
      { git, args: ["config", "--list", "--show-scope"], limits: RUN_LIMITS["git-ls-files"] },
      { parentEnv, tmpRoot },
    );
    assert.equal(outcome.kind, "ran");
    if (outcome.kind !== "ran") return;
    assert.deepEqual(lines(outcome.result.stdout), [
      "command\tcore.fsmonitor=false",
      "command\tcore.hookspath=/dev/null",
      "command\tprotocol.file.allow=user",
    ]);
    assert.deepEqual(runDirsIn(tmpRoot), []);
  });

  test("passes safe.directory and the token's extraheader only when asked", { skip }, async () => {
    if (git === null) return;
    const folder = WINDOWS ? "C:\\work\\project" : "/src/project";
    const outcome = await runGit(
      {
        git,
        args: ["config", "--get-regexp", "^(safe\\.directory|http\\..*\\.extraheader)$"],
        safeDirectory: folder,
        githubToken: "ghu_example",
        limits: RUN_LIMITS["git-ls-files"],
      },
      { tmpRoot },
    );
    assert.equal(outcome.kind, "ran");
    if (outcome.kind !== "ran") return;
    const basic = Buffer.from("x-access-token:ghu_example").toString("base64");
    assert.deepEqual(lines(outcome.result.stdout).sort(), [
      `http.https://github.com/.extraheader AUTHORIZATION: basic ${basic}`,
      `safe.directory ${folder.replaceAll("\\", "/")}`,
    ]);
  });

  test("reads git's version for doctor", { skip }, async () => {
    if (git === null) return;
    assert.match((await gitVersion(git, { tmpRoot })) ?? "", /^\d+\.\d+/);
  });

  test("refuses a relative git path", async () => {
    const request = { git: { path: "git" }, args: [], limits: RUN_LIMITS["git-ls-files"] };
    await assert.rejects(runGit(request), /absolute/);
  });
});
