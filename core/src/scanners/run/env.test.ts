import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildChildEnv, type EnvProfile, readParentVar, systemRootOf } from "./env.ts";

const WINDOWS_PARENT = {
  Path: "C:\\Windows\\system32;C:\\Program Files\\Git\\cmd",
  PATHEXT: ".COM;.EXE",
  systemroot: "C:\\Windows",
  SystemDrive: "C:",
  windir: "C:\\Windows",
  USERPROFILE: "C:\\Users\\someone",
  HOMEDRIVE: "C:",
  HOMEPATH: "\\Users\\someone",
  USERNAME: "someone",
  GITHUB_TOKEN: "ghp_planted",
  ZIZMOR_CONFIG: "planted.yml",
  OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: "C:\\planted",
};
const WINDOWS_DIRS = { home: "C:\\Temp\\patchit-run-1\\home", tmp: "C:\\Temp\\patchit-run-1\\tmp" };

const POSIX_PARENT = {
  PATH: "/usr/bin:/bin",
  HOME: "/home/someone",
  TMPDIR: "/tmp",
  SystemRoot: "C:\\Windows",
  GH_TOKEN: "ghp_planted",
  GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='planted'",
};
const POSIX_DIRS = { home: "/tmp/patchit-run-1/home", tmp: "/tmp/patchit-run-1/tmp" };

const GIT_ISOLATION = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
};

describe("buildChildEnv on Windows", () => {
  const build = (profile: EnvProfile) =>
    buildChildEnv(profile, WINDOWS_DIRS, WINDOWS_PARENT, "win32");

  test("copies only PATH, PATHEXT and the system folders, whatever their case in the parent", () => {
    assert.deepEqual(build({ kind: "zizmor" }), {
      PATH: WINDOWS_PARENT.Path,
      PATHEXT: ".COM;.EXE",
      SystemRoot: "C:\\Windows",
      SystemDrive: "C:",
      windir: "C:\\Windows",
      USERPROFILE: WINDOWS_DIRS.home,
      TEMP: WINDOWS_DIRS.tmp,
      TMP: WINDOWS_DIRS.tmp,
      HOMEDRIVE: "C:",
      HOMEPATH: "\\Temp\\patchit-run-1\\home",
      LOGONSERVER: "",
      USERDOMAIN: "",
      USERNAME: "",
      NO_COLOR: "1",
    });
  });

  test("points HOMEDRIVE and HOMEPATH at the run dir's home on a network share too", () => {
    const share = { home: "\\\\server\\share\\run\\home", tmp: "\\\\server\\share\\run\\tmp" };
    const env = buildChildEnv({ kind: "zizmor" }, share, WINDOWS_PARENT, "win32");
    assert.equal(`${env.HOMEDRIVE}${env.HOMEPATH}`, share.home);
  });

  test("finds SystemRoot for taskkill only when it's an absolute path", () => {
    assert.equal(systemRootOf(WINDOWS_PARENT, "win32"), "C:\\Windows");
    assert.equal(systemRootOf({ SystemRoot: "Windows" }, "win32"), null);
    assert.equal(systemRootOf(POSIX_PARENT, "linux"), null);
  });
});

describe("buildChildEnv on POSIX", () => {
  const build = (profile: EnvProfile) => buildChildEnv(profile, POSIX_DIRS, POSIX_PARENT, "linux");

  test("sets PATH, HOME, TMPDIR and NO_COLOR, and no Windows variables", () => {
    assert.deepEqual(build({ kind: "zizmor" }), {
      PATH: "/usr/bin:/bin",
      HOME: POSIX_DIRS.home,
      TMPDIR: POSIX_DIRS.tmp,
      NO_COLOR: "1",
    });
  });

  test("reads names exactly, as POSIX does", () => {
    assert.equal(readParentVar({ Path: "/bin" }, "PATH", "linux"), undefined);
    assert.equal(readParentVar({ Path: "C:\\bin" }, "PATH", "win32"), "C:\\bin");
  });
});

describe("per-tool variables", () => {
  const build = (profile: EnvProfile) => buildChildEnv(profile, POSIX_DIRS, POSIX_PARENT, "linux");
  const extras = (profile: EnvProfile) => {
    const { PATH: _path, HOME: _home, TMPDIR: _tmp, NO_COLOR: _color, ...rest } = build(profile);
    return rest;
  };

  test("OSV-Scanner gets our database cache, never the parent's", () => {
    assert.deepEqual(extras({ kind: "osv-scanner", osvCacheDir: "/data/cache/osv" }), {
      OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: "/data/cache/osv",
    });
    assert.throws(() => build({ kind: "osv-scanner", osvCacheDir: "cache/osv" }), /absolute/);
  });

  test("only Betterleaks' history lane gets the git isolation variables", () => {
    assert.deepEqual(extras({ kind: "betterleaks", gitHistory: true }), GIT_ISOLATION);
    assert.deepEqual(extras({ kind: "betterleaks", gitHistory: false }), {});
    assert.deepEqual(extras({ kind: "zizmor" }), {});
  });

  test("git gets the isolation variables, and the token only as an extraheader", () => {
    assert.deepEqual(extras({ kind: "git", githubToken: null, globalConfig: null }), GIT_ISOLATION);
    const basic = Buffer.from("x-access-token:ghu_example", "utf8").toString("base64");
    assert.deepEqual(extras({ kind: "git", githubToken: "ghu_example", globalConfig: null }), {
      ...GIT_ISOLATION,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    });
    assert.throws(() => build({ kind: "git", githubToken: "", globalConfig: null }), /empty/);
  });

  test("a git profile with its own global config points git at the run dir's file", () => {
    const profile: EnvProfile = { kind: "git", githubToken: null, globalConfig: "[safe]\n" };
    const gitConfig = "/tmp/patchit-run-1/gitconfig";
    const env = buildChildEnv(profile, { ...POSIX_DIRS, gitConfig }, POSIX_PARENT, "linux");
    assert.deepEqual(
      [env.GIT_CONFIG_GLOBAL, env.GIT_CONFIG_NOSYSTEM, env.GIT_TERMINAL_PROMPT],
      [gitConfig, "1", "0"],
    );
    assert.equal(env.GIT_CONFIG_PARAMETERS, undefined);
    assert.throws(() => build(profile), /absolute/);
    const relative = { ...POSIX_DIRS, gitConfig: "gitconfig" };
    assert.throws(() => buildChildEnv(profile, relative, POSIX_PARENT, "linux"), /absolute/);
    // The file's path is never used for a profile without config of its own
    const plain = buildChildEnv(
      { kind: "git", githubToken: null, globalConfig: null },
      { ...POSIX_DIRS, gitConfig },
      POSIX_PARENT,
      "linux",
    );
    assert.equal(plain.GIT_CONFIG_GLOBAL, "/dev/null");
  });
});
