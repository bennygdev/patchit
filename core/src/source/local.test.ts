import assert from "node:assert/strict";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  listTree,
  makeLink,
  makeSandbox,
  type Sandbox,
  snapshot,
  writeTree,
} from "../../test/fixtures/source/sandbox.ts";
import { UPLOAD_LIMITS } from "./caps.ts";
import { openLocalFolder, resolveLocalFolder } from "./local.ts";

let box: Sandbox;
let project: string;
let outside: string;
beforeEach(async () => {
  box = await makeSandbox();
  project = path.join(box.dir, "project");
  outside = path.join(box.dir, "outside");
  await writeTree(outside, { "osv-scanner.toml": "outside", "secret.txt": "outside secret" });
  await writeTree(project, {
    "package-lock.json": "{}",
    "src/index.ts": "export {};",
    "pkg/osv-scanner.toml": "[[IgnoredVulns]]",
    ".github/zizmor.yml": "rules: {}",
    "node_modules/x/osv-scanner.toml": "hidden by the skip list",
    "web/dist/bundle.js": "built",
    "web/dist-notes/dist": "a file named dist",
  });
});
afterEach(async () => {
  await box.remove();
});

const open = (roots: string[] | null = null, limits = UPLOAD_LIMITS) =>
  openLocalFolder({ path: project, roots, tmpRoot: box.tmpRoot, limits });

async function opened(roots: string[] | null = null, limits = UPLOAD_LIMITS) {
  const result = await open(roots, limits);
  assert.ok(result.ok, `expected success, got ${JSON.stringify(result)}`);
  return result.root;
}

const problem = (result: Awaited<ReturnType<typeof resolveLocalFolder>>) =>
  result.ok ? "ok" : result.error.problem;

describe("local folders: resolving the path", () => {
  test("refuses relative, missing and file paths, and returns the real path", async () => {
    assert.equal(problem(await resolveLocalFolder("project", null)), "not_absolute");
    assert.equal(problem(await resolveLocalFolder(path.join(box.dir, "nope"), null)), "not_found");
    const file = path.join(project, "package-lock.json");
    assert.equal(problem(await resolveLocalFolder(file, null)), "not_folder");
    const resolved = await resolveLocalFolder(path.join(project, "src", ".."), null);
    assert.deepEqual(resolved, { ok: true, path: await realpath(project) });
  });

  test("a link to the folder resolves to its real path", async () => {
    const link = path.join(box.dir, "via-link");
    assert.ok(await makeLink(project, link, "dir"));
    assert.deepEqual(await resolveLocalFolder(link, null), {
      ok: true,
      path: await realpath(project),
    });
  });

  test("Docker's rule: only the roots or folders under them", async () => {
    const src = path.join(box.dir, "src");
    const evil = path.join(box.dir, "srcevil");
    await mkdir(path.join(src, "inner"), { recursive: true });
    await mkdir(evil);
    assert.equal(problem(await resolveLocalFolder(src, [src])), "ok");
    assert.equal(problem(await resolveLocalFolder(path.join(src, "inner"), [src])), "ok");
    assert.equal(problem(await resolveLocalFolder(evil, [src])), "outside_roots");
    assert.equal(problem(await resolveLocalFolder(project, [src])), "outside_roots");
    assert.equal(
      problem(await resolveLocalFolder(src, [path.join(box.dir, "missing")])),
      "outside_roots",
    );
    // A link under the root that points out of it is judged by where it really goes
    assert.ok(await makeLink(project, path.join(src, "escape"), "dir"));
    assert.equal(
      problem(await resolveLocalFolder(path.join(src, "escape"), [src])),
      "outside_roots",
    );
  });
});

describe("local folders: scanned in place", () => {
  test("lists configs and skip-list folders, and never writes to the folder", async () => {
    const before = await snapshot(project);
    const root = await opened();
    assert.equal(root.kind, "local");
    assert.equal(root.path, await realpath(project));
    assert.equal(root.betterleaksPath, root.path);
    assert.deepEqual(root.repoConfigs, [
      { path: ".github/zizmor.yml", scanner: "zizmor" },
      { path: "pkg/osv-scanner.toml", scanner: "osv-scanner" },
    ]);
    assert.deepEqual(root.skipped, [
      { path: "node_modules", reason: "default_skip" },
      { path: "web/dist", reason: "default_skip" },
    ]);
    await root.dispose();
    assert.deepEqual(await snapshot(project), before);
    assert.deepEqual(await listTree(box.tmpRoot), []);
  });

  test("a link out of the folder is never followed", async () => {
    assert.ok(await makeLink(outside, path.join(project, "escape"), "dir"));
    const root = await opened();
    assert.ok(!root.repoConfigs.some((c) => c.path.startsWith("escape")));
    await root.dispose();
  });
});

describe("local folders: a staged copy when a root ignore file is present", () => {
  test("Betterleaks gets a copy without the ignore files or the skip list", async () => {
    await writeTree(project, { ".gitleaksignore": "abc:rule:1", "sub/.gitleaksignore": "nested" });
    const before = await snapshot(project);
    const root = await opened();
    assert.equal(root.path, await realpath(project));
    assert.notEqual(root.betterleaksPath, root.path);
    assert.ok(path.basename(root.betterleaksPath).startsWith("patchit-stage-"));
    assert.deepEqual(await listTree(root.betterleaksPath), [
      ".github",
      ".github/zizmor.yml",
      "package-lock.json",
      "pkg",
      "pkg/osv-scanner.toml",
      "src",
      "src/index.ts",
      "sub",
      "sub/.gitleaksignore",
      "web",
      "web/dist-notes",
      "web/dist-notes/dist",
    ]);
    const copied = await readFile(path.join(root.betterleaksPath, "src", "index.ts"), "utf8");
    assert.equal(copied, "export {};");
    assert.deepEqual(
      root.repoConfigs.map((c) => c.path),
      [".gitleaksignore", ".github/zizmor.yml", "pkg/osv-scanner.toml", "sub/.gitleaksignore"],
    );
    assert.deepEqual(
      root.skipped.map((s) => `${s.path}:${s.reason}`),
      ["node_modules:default_skip", "web/dist:default_skip"],
    );
    await root.dispose();
    await root.dispose();
    assert.deepEqual(await listTree(box.tmpRoot), []);
    assert.deepEqual(await snapshot(project), before);
  });

  test("an ignore file in any case is caught; a folder of that name isn't one", async () => {
    await mkdir(path.join(project, ".gitleaksignore"));
    const plain = await opened();
    assert.equal(plain.betterleaksPath, plain.path);
    await writeFile(path.join(project, ".BetterLeaksIgnore"), "x");
    const staged = await opened();
    assert.notEqual(staged.betterleaksPath, staged.path);
    await staged.dispose();
  });

  test("links are left out of the copy and listed", async () => {
    await writeTree(project, { ".gitleaksignore": "x" });
    assert.ok(await makeLink(outside, path.join(project, "escape"), "dir"));
    const fileLink = await makeLink(
      path.join(outside, "secret.txt"),
      path.join(project, "s.txt"),
      "file",
    );
    const root = await opened();
    const copy = await listTree(root.betterleaksPath);
    assert.ok(!copy.some((p) => p.startsWith("escape") || p === "s.txt"));
    const links = root.skipped.filter((s) => s.reason === "symlink").map((s) => s.path);
    assert.deepEqual(links, fileLink ? ["escape", "s.txt"] : ["escape"]);
    await root.dispose();
  });

  test("the copy keeps the upload caps", async () => {
    await writeTree(project, { ".gitleaksignore": "x", "big.bin": "y".repeat(50) });
    const capped = { ...UPLOAD_LIMITS, maxFileBytes: 40 };
    const root = await opened(null, capped);
    assert.ok(root.skipped.some((s) => s.path === "big.bin" && s.reason === "too_large"));
    await root.dispose();
    const failed = await open(null, { ...UPLOAD_LIMITS, maxTotalBytes: 30 });
    assert.deepEqual(
      failed.ok ? "ok" : [failed.error.code, (failed.error as { cap?: string }).cap],
      ["too_large", "total_bytes"],
    );
    assert.deepEqual(await listTree(box.tmpRoot), []);
  });

  test("names the upload rules refuse are left out of the copy, not fatal", {
    skip: process.platform === "win32",
  }, async () => {
    await writeTree(project, {
      ".gitleaksignore": "x",
      "odd\\name.txt": "1",
      "aux.c": "2",
      "ok.c": "3",
    });
    const root = await opened();
    const copy = await listTree(root.betterleaksPath);
    assert.ok(copy.includes("ok.c") && !copy.includes("aux.c") && !copy.includes("odd\\name.txt"));
    assert.deepEqual(
      root.skipped.filter((s) => s.reason === "reserved_name").map((s) => s.path),
      ["aux.c", "odd\\name.txt"],
    );
    await root.dispose();
  });
});
