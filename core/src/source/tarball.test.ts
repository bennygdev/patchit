import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, test } from "node:test";
import { makeSandbox, type Sandbox } from "../../test/fixtures/source/sandbox.ts";
import { githubTarball, type TarSpec, TOP, tarball } from "../../test/fixtures/source/tar.ts";
import type { SourceLimits } from "./caps.ts";
import type { SourceResult } from "./scan-root.ts";
import { extractGithubTarball, type TarballInput } from "./tarball.ts";

let box: Sandbox;
beforeEach(async () => {
  box = await makeSandbox();
});
afterEach(async () => {
  await box.remove();
});

const extract = (tarballInput: TarballInput, limits?: SourceLimits) =>
  extractGithubTarball({ tarball: tarballInput, tmpRoot: box.tmpRoot, limits });

async function extracted(specs: TarSpec[], limits?: SourceLimits) {
  const result = await extract(githubTarball(specs), limits);
  assert.ok(result.ok, `expected success, got ${JSON.stringify(result)}`);
  return result.root;
}

// Every failure leaves the sandbox exactly as it was: nothing escaped, nothing left in temp
async function assertRefused(result: SourceResult, code: string, detail?: string) {
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, code);
  if (detail !== undefined) {
    const error = result.error as { problem?: string; cap?: string };
    assert.equal(error.problem ?? error.cap, detail);
  }
  assert.deepEqual(await box.list(), ["a", "a/b", "a/b/tmp"]);
}

const rootPrefix = (root: { path: string }) =>
  path.relative(box.dir, root.path).split(path.sep).join("/");

async function inRoot(root: { path: string }) {
  const prefix = rootPrefix(root);
  const all = await box.list();
  return all.filter((p) => p.startsWith(`${prefix}/`)).map((p) => p.slice(prefix.length + 1));
}

// Nothing outside the copy: only the sandbox's own folders and the copy itself
async function assertOnlyIn(root: { path: string }) {
  const prefix = rootPrefix(root);
  const outside = (await box.list()).filter((p) => p !== prefix && !p.startsWith(`${prefix}/`));
  assert.deepEqual(outside, ["a", "a/b", "a/b/tmp"]);
}

describe("GitHub tarballs: the happy path", () => {
  test("strips GitHub's top folder and writes files and folders", async () => {
    const root = await extracted([
      { path: "src/", type: "5" },
      { path: "src/index.ts", body: "export {};\n" },
      { path: "package-lock.json", body: "{}" },
    ]);
    assert.equal(root.kind, "github");
    assert.equal(root.betterleaksPath, root.path);
    assert.deepEqual(await inRoot(root), ["package-lock.json", "src", "src/index.ts"]);
    assert.equal(await readFile(path.join(root.path, "src", "index.ts"), "utf8"), "export {};\n");
    assert.equal(root.skippedCount, 0);
    await root.dispose();
    await root.dispose();
    assert.deepEqual(await box.list(), ["a", "a/b", "a/b/tmp"]);
  });

  test("reads a stream as well as bytes, and long names from pax records", async () => {
    const long = `${"d".repeat(90)}/${"e".repeat(90)}/file.txt`;
    const bytes = githubTarball([{ path: "x", pax: { path: `${TOP}/${long}` }, body: "pax" }]);
    const chunks = Array.from({ length: Math.ceil(bytes.length / 7) }, (_, i) =>
      bytes.subarray(i * 7, i * 7 + 7),
    );
    const result = await extract(Readable.from(chunks));
    assert.ok(result.ok);
    assert.equal(await readFile(path.join(result.root.path, ...long.split("/")), "utf8"), "pax");
  });

  test("writes many entries with back-pressure intact", async () => {
    const specs = Array.from({ length: 400 }, (_, i) => ({
      path: `f/${i}.txt`,
      body: "x".repeat(i * 97),
    }));
    const root = await extracted(specs);
    assert.equal((await inRoot(root)).length, 401);
    assert.equal((await stat(path.join(root.path, "f", "399.txt"))).size, 399 * 97);
  });
});

describe("GitHub tarballs: a disk that fails", () => {
  test("a full disk fails the source and leaves nothing behind", async (t) => {
    const handle = await open(path.join(box.tmpRoot, "probe"), "w");
    const fileHandle = Object.getPrototypeOf(handle) as typeof handle;
    await handle.close();
    await rm(path.join(box.tmpRoot, "probe"));
    t.mock.method(fileHandle, "writeFile", async () => {
      throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
    });
    const result = await extract(githubTarball([{ path: "a", body: "1" }]));
    await assertRefused(result, "write_failed");
  });
});

describe("GitHub tarballs: unsafe paths abort", () => {
  const cases: [string, TarSpec, string][] = [
    ["a '..' segment", { path: `${TOP}/../evil`, body: "x" }, "dot_segment"],
    ["a '..' that climbs twice", { path: `${TOP}/a/../../b`, body: "x" }, "dot_segment"],
    ["'..' as the top folder", { path: "../evil", body: "x" }, "dot_segment"],
    ["an absolute path", { path: "/etc/passwd", body: "x" }, "absolute"],
    ["a drive letter", { path: "C:/Windows/evil", body: "x" }, "drive_letter"],
    ["a backslash", { path: `${TOP}\\..\\evil`, body: "x" }, "backslash"],
    ["a control character", { path: `${TOP}/a\u001bb`, body: "x" }, "control_char"],
    ["a backslash in a pax name", { path: "x", pax: { path: `${TOP}/a\\..\\b` } }, "backslash"],
    [
      "a control character in a pax name",
      { path: "x", pax: { path: `${TOP}/\u0085` } },
      "control_char",
    ],
    ["a '.' segment", { path: `${TOP}/./a`, body: "x" }, "dot_segment"],
    ["an empty segment", { path: `${TOP}//a`, body: "x" }, "empty_segment"],
    ["a second top folder", { path: "other-top/a", body: "x" }, "outside_top_folder"],
    ["a file beside the top folder", { path: "loose.txt", body: "x" }, "outside_top_folder"],
    ["a file named like the top folder", { path: TOP, body: "x" }, "outside_top_folder"],
  ];
  for (const [name, spec, problem] of cases) {
    test(name, async () => {
      const bytes = tarball([
        { path: `${TOP}/`, type: "5" },
        { path: `${TOP}/ok`, body: "1" },
        spec,
      ]);
      await assertRefused(await extract(bytes), "unsafe_archive", problem);
    });
  }

  test("a NUL in a pax name is cut there by node-tar, never read past", async () => {
    const root = await extracted([
      { path: "x", pax: { path: `${TOP}/a\u0000/../../../evil` }, body: "cut" },
    ]);
    assert.deepEqual(await inRoot(root), ["a"]);
    assert.equal(await readFile(path.join(root.path, "a"), "utf8"), "cut");
  });

  test("the download stops there", async () => {
    const noise = Array.from({ length: 40 }, () => ({ path: "n", body: randomBytes(64 * 1024) }));
    const bytes = githubTarball([{ path: "../evil", body: "x" }, ...noise]);
    let read = 0;
    async function* download() {
      for (let at = 0; at < bytes.length; at += 64 * 1024) {
        read += 1;
        yield bytes.subarray(at, at + 64 * 1024);
      }
    }
    await assertRefused(await extract(download()), "unsafe_archive", "dot_segment");
    assert.ok(read < 20, `read ${read} of 40 chunks`);
  });

  test("a pax name that disagrees with the header's prefix", async () => {
    const spec: TarSpec = { path: "b", prefix: TOP, pax: { path: `${TOP}/c` }, body: "x" };
    await assertRefused(
      await extract(tarball([{ path: `${TOP}/`, type: "5" }, spec])),
      "unsafe_archive",
      "name_mismatch",
    );
  });
});

describe("GitHub tarballs: links and devices are skipped, never extracted", () => {
  test("a symlink to / and a file written through it", async () => {
    const root = await extracted([
      { path: "link", type: "2", linkpath: "/" },
      { path: "link/etc/passwd", body: "inside" },
      { path: "up", type: "2", linkpath: "../../.." },
    ]);
    assert.deepEqual(await inRoot(root), ["link", "link/etc", "link/etc/passwd"]);
    assert.ok((await stat(path.join(root.path, "link"))).isDirectory());
    assert.deepEqual(root.skipped, [
      { path: "link", reason: "symlink" },
      { path: "up", reason: "symlink" },
    ]);
    await assertOnlyIn(root);
  });

  test("a hard link, devices and a FIFO", async () => {
    const root = await extracted([
      { path: "target.txt", body: "t" },
      { path: "hard", type: "1", linkpath: "/etc/passwd" },
      { path: "hard-inside", type: "1", linkpath: `${TOP}/target.txt` },
      { path: "char", type: "3" },
      { path: "block", type: "4" },
      { path: "fifo", type: "6" },
      { path: "odd", type: "Z" },
    ]);
    assert.deepEqual(await inRoot(root), ["target.txt"]);
    assert.deepEqual(
      root.skipped.map((s) => `${s.path}:${s.reason}`),
      [
        "hard:hardlink",
        "hard-inside:hardlink",
        "char:device",
        "block:device",
        "fifo:device",
        "odd:device",
      ],
    );
  });

  test("a sparse file, whose bytes in the archive aren't its content", async () => {
    const root = await extracted([
      { path: "gnu", type: "S", body: "x" },
      { path: "pax", pax: { "GNU.sparse.major": "1", "GNU.sparse.minor": "0" }, body: "x" },
      { path: "after", body: "1" },
    ]);
    assert.deepEqual(await inRoot(root), ["after"]);
    assert.deepEqual(root.skipped, [
      { path: "gnu", reason: "device" },
      { path: "pax", reason: "device" },
    ]);
  });

  test("a link with an unsafe name still aborts", async () => {
    const bytes = githubTarball([{ path: "../l", type: "2", linkpath: "/" }]);
    await assertRefused(await extract(bytes), "unsafe_archive", "dot_segment");
  });
});

// Archives two tar programs would read differently, which can hide a file from a scan
describe("GitHub tarballs: nothing is read two ways", () => {
  test("a newline in a pax value can't start a second record", async () => {
    const root = await extracted([
      { path: "real.txt", pax: { comment: `x\n40 path=${TOP}/forged.txt\n` }, body: "1" },
    ]);
    assert.deepEqual(await inRoot(root), ["real.txt"]);
  });

  const entry: TarSpec = { path: `${TOP}/a`, body: "1" };
  const record = (text: string) => `${text.length + 3} ${text}`;
  const cases: [string, TarSpec[]][] = [
    [
      "a global header that sets a path",
      [{ path: "g", type: "g", body: record(`path=${TOP}/b\n`) }, entry],
    ],
    ["a global header that sets a size", [{ path: "g", type: "g", body: "10 size=0\n" }, entry]],
    [
      "two pax headers for one entry",
      [
        { path: "x", type: "x", body: "13 comment=a\n" },
        { ...entry, pax: { comment: "b" } },
      ],
    ],
    ["a pax size that isn't a plain number", [{ ...entry, pax: { size: "0x1" } }]],
    [
      "a pax record with the wrong length",
      [{ path: "x", type: "x", body: "99 comment=a\n" }, entry],
    ],
    ["a link with a body", [{ path: `${TOP}/l`, type: "2", linkpath: "a", body: "1" }, entry]],
    ["a file named like a folder", [{ path: `${TOP}/d/`, body: "1" }, entry]],
  ];
  for (const [name, specs] of cases) {
    test(`${name} is damage`, async () => {
      const bytes = tarball([{ path: `${TOP}/`, type: "5" }, ...specs]);
      await assertRefused(await extract(bytes), "bad_archive");
    });
  }
});
