import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { buildFakeRepo, fakeTokens } from "../../../test/fixtures/betterleaks/fake-repo.ts";
import { findGit } from "../run/git.ts";
import { parseLsFiles, readTrackedPaths, type TrackedPaths, trackedStatus } from "./tracked.ts";

const base = realpathSync(mkdtempSync(join(tmpdir(), "patchit-test-tracked-")));
after(() => rmSync(base, { recursive: true, force: true }));

const SHA = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";
const lsFiles = (...entries: string[]) =>
  new TextEncoder().encode(entries.map((e) => `${e}\0`).join(""));

describe("parseLsFiles", () => {
  test("reads files and submodules, NFC", () => {
    const parsed = parseLsFiles(
      lsFiles(`100644 ${SHA} 0\tapp.js`, `100755 ${SHA} 0\tcafé.sh`, `160000 ${SHA} 0\tlibs/sub`),
      false,
    );
    assert.deepEqual(parsed, {
      files: new Set(["app.js", "café.sh"]),
      gitlinks: ["libs/sub"],
      foldCase: false,
    });
  });

  test("keeps names with newlines and tabs whole, which -z allows", () => {
    const parsed = parseLsFiles(lsFiles(`100644 ${SHA} 0\ta\nb\tc.js`), false);
    assert.deepEqual([...(parsed?.files ?? [])], ["a\nb\tc.js"]);
  });

  test("refuses output it doesn't recognise", () => {
    assert.equal(parseLsFiles(lsFiles("app.js"), false), null);
    assert.equal(parseLsFiles(lsFiles(`100644 ${SHA}\tapp.js`), false), null);
  });
});

describe("trackedStatus", () => {
  const tracked: TrackedPaths = {
    files: new Set(["app.js", "data/archive.zip", "Docs/Readme.md"]),
    gitlinks: ["vendor/sub"],
    foldCase: false,
  };

  test("tarballs are tracked and uploads unknown, whatever git says", () => {
    assert.equal(trackedStatus("anything", "github", null), "tracked");
    assert.equal(trackedStatus("app.js", "upload", tracked), "unknown");
  });

  test("local folders: tracked, untracked, or unknown without git", () => {
    assert.equal(trackedStatus("app.js", "local", tracked), "tracked");
    assert.equal(trackedStatus(".env", "local", tracked), "untracked");
    assert.equal(trackedStatus("app.js", "local", null), "unknown");
  });

  test("a file in a submodule is unknown; one in a tracked archive is tracked", () => {
    assert.equal(trackedStatus("vendor/sub/key.pem", "local", tracked), "unknown");
    assert.equal(trackedStatus("vendor/subway.js", "local", tracked), "untracked");
    assert.equal(trackedStatus("data/archive.zip!inner/a.txt", "local", tracked), "tracked");
    assert.equal(trackedStatus("data/other.zip!inner/a.txt", "local", tracked), "untracked");
  });

  test("case only counts where the file system ignores it", () => {
    assert.equal(trackedStatus("docs/readme.md", "local", tracked), "untracked");
    const folded = parseLsFiles(lsFiles(`100644 ${SHA} 0\tDocs/Readme.md`), true);
    assert.equal(trackedStatus("docs/readme.md", "local", folded), "tracked");
  });
});

describe("readTrackedPaths with the system's git", async () => {
  const git = await findGit();
  const skip = git === null ? "git isn't installed" : false;

  test("lists the tracked files, and not the gitignored .env", { skip }, async () => {
    if (git === null) return;
    const repo = join(base, "repo");
    mkdirSync(repo);
    await buildFakeRepo(git, repo, fakeTokens(), base);
    const tracked = await readTrackedPaths(repo, { git, runner: { tmpRoot: base } });
    assert.ok(tracked !== null);
    for (const path of ["app.js", "config/aws.ini", "allowed.js", ".gitleaksignore"]) {
      assert.equal(trackedStatus(path, "local", tracked), "tracked", path);
    }
    assert.equal(trackedStatus(".env", "local", tracked), "untracked");
    assert.equal(trackedStatus("old.js", "local", tracked), "untracked");
  });

  test("a folder that isn't a repository is unknown", { skip }, async () => {
    if (git === null) return;
    const plain = join(base, "plain");
    mkdirSync(plain);
    writeFileSync(join(plain, "a.js"), "x");
    assert.equal(await readTrackedPaths(plain, { git, runner: { tmpRoot: base } }), null);
  });

  test("no git, or a git that won't start, is unknown", async () => {
    assert.equal(await readTrackedPaths(base, { git: null }), null);
    const missing = { path: join(base, "no-such-git") };
    assert.equal(await readTrackedPaths(base, { git: missing, runner: { tmpRoot: base } }), null);
  });
});
