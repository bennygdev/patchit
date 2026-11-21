import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { makeSandbox, type Sandbox } from "../../test/fixtures/source/sandbox.ts";
import { githubTarball, type TarSpec, TOP, tarball } from "../../test/fixtures/source/tar.ts";
import { skippedPath } from "../api/scans.ts";
import { type SourceLimits, TARBALL_LIMITS } from "./caps.ts";
import type { SourceResult } from "./scan-root.ts";
import { extractGithubTarball, type TarballInput } from "./tarball.ts";

let box: Sandbox;
beforeEach(async () => {
  box = await makeSandbox();
});
afterEach(async () => {
  await box.remove();
});

const small = (overrides: Partial<SourceLimits>): SourceLimits => ({
  ...TARBALL_LIMITS,
  ...overrides,
});

const extract = (input: TarballInput, limits?: SourceLimits) =>
  extractGithubTarball({ tarball: input, tmpRoot: box.tmpRoot, limits });

async function extracted(specs: TarSpec[], limits?: SourceLimits) {
  const result = await extract(githubTarball(specs), limits);
  assert.ok(result.ok, `expected success, got ${JSON.stringify(result)}`);
  return result.root;
}

async function assertFailed(result: SourceResult, code: string, cap?: string) {
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, code);
  if (cap !== undefined) assert.equal((result.error as { cap?: string }).cap, cap);
  assert.deepEqual(await box.list(), ["a", "a/b", "a/b/tmp"]);
}

const files = (count: number): TarSpec[] =>
  Array.from({ length: count }, (_, i) => ({ path: `f${i}`, body: "x" }));

describe("GitHub tarballs: caps", () => {
  test("a bomb by entry count aborts", async () => {
    // GitHub's top folder itself is never counted; 10 files fit a cap of 10
    await (await extracted(files(10), small({ maxEntries: 10 }))).dispose();
    await assertFailed(
      await extract(githubTarball(files(11)), small({ maxEntries: 10 })),
      "too_large",
      "entries",
    );
  });

  test("a bomb by declared size aborts at the header, before any data", async () => {
    const huge: TarSpec = { path: "big.bin", size: 3 * 1024 ** 3, body: "only a little" };
    const bytes = githubTarball([huge], { end: false });
    await assertFailed(await extract(bytes), "too_large", "total_bytes");
  });

  test("a bomb by total size across files aborts", async () => {
    const specs = [
      { path: "a.bin", body: Buffer.alloc(6000) },
      { path: "b.bin", body: Buffer.alloc(6000) },
    ];
    await (await extracted(specs.slice(0, 1), small({ maxTotalBytes: 10_000 }))).dispose();
    await assertFailed(
      await extract(githubTarball(specs), small({ maxTotalBytes: 10_000 })),
      "too_large",
      "total_bytes",
    );
  });

  test("uncompressed bytes are capped too, headers and padding included", async () => {
    // Big pax headers carry no file bytes, so only the stream count can stop them
    const pax = { comment: "z".repeat(60_000) };
    const specs: TarSpec[] = Array.from({ length: 4 }, (_, i) => ({
      path: `p${i}`,
      pax,
      body: "1",
    }));
    await assertFailed(
      await extract(githubTarball(specs), small({ maxTotalBytes: 100_000 })),
      "too_large",
      "total_bytes",
    );
  });

  test("bytes after the end of the archive are counted, never parsed", async () => {
    const tail = Buffer.alloc(300_000, 7);
    const ok = await extract(githubTarball(files(1), { trailing: tail.subarray(0, 1000) }));
    assert.ok(ok.ok);
    await ok.root.dispose();
    const bytes = githubTarball(files(1), { trailing: tail });
    await assertFailed(
      await extract(bytes, small({ maxTotalBytes: 200_000 })),
      "too_large",
      "total_bytes",
    );
  });

  test("a path deeper than the cap is skipped and listed", async () => {
    const deep = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`).join("/");
    const root = await extracted(
      [
        { path: deep(8), body: "ok" },
        { path: deep(9), body: "deep" },
      ],
      small({ maxDepth: 8 }),
    );
    assert.deepEqual(root.skipped, [{ path: deep(9), reason: "too_long" }]);
    assert.equal(await readFile(path.join(root.path, ...deep(8).split("/")), "utf8"), "ok");
  });

  test("a path longer than the cap, or a name over 255 bytes, is skipped", async () => {
    const at = `${[..."abcd"].map((c) => c.repeat(200)).join("/")}/${"e".repeat(220)}`;
    assert.equal(Buffer.byteLength(at), 1024);
    const over = `${at}x`;
    const name = "n".repeat(256);
    const root = await extracted([
      { path: "x", pax: { path: `${TOP}/${at}` }, body: "fits" },
      { path: "y", pax: { path: `${TOP}/${over}` }, body: "too long" },
      { path: "z", pax: { path: `${TOP}/${name}` }, body: "too long" },
    ]);
    assert.deepEqual(
      root.skipped.map((s) => s.reason),
      ["too_long", "too_long"],
    );
    assert.equal(await readFile(path.join(root.path, ...at.split("/")), "utf8"), "fits");
  });

  test("a skipped path too long for the API is listed cut short, so ScanDetail still parses", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `${i}`.repeat(200)).join("/");
    const root = await extracted([{ path: "x", pax: { path: `${TOP}/${long}` }, body: "x" }]);
    const listed = root.skipped[0];
    assert.equal(listed?.reason, "too_long");
    assert.ok(listed !== undefined && listed.path.length <= 1024 && listed.path.endsWith("…"));
    assert.ok(listed !== undefined && long.startsWith(listed.path.slice(0, -1)));
    assert.ok(skippedPath.safeParse(listed).success);
  });
});

describe("GitHub tarballs: clashes and names Windows can't create", () => {
  test("case clashes keep the first and list the rest", async () => {
    const root = await extracted([
      { path: "README.md", body: "first" },
      { path: "readme.md", body: "second" },
      { path: "Src/a.ts", body: "1" },
      { path: "src/b.ts", body: "2" },
      { path: "file", body: "f" },
      { path: "file/inside", body: "3" },
      { path: "README.md", body: "duplicate" },
    ]);
    assert.equal(await readFile(path.join(root.path, "README.md"), "utf8"), "first");
    assert.deepEqual(
      root.skipped.map((s) => s.path),
      ["readme.md", "src/b.ts", "file/inside", "README.md"],
    );
    assert.ok(root.skipped.every((s) => s.reason === "case_clash"));
  });

  test("NFD names are written as NFC, and an NFC/NFD pair clashes", async () => {
    const nfc = "café.txt";
    const nfd = "café.txt";
    const root = await extracted([
      { path: nfd, body: "nfd first" },
      { path: nfc, body: "nfc second" },
    ]);
    assert.equal(await readFile(path.join(root.path, nfc), "utf8"), "nfd first");
    assert.deepEqual(root.skipped, [{ path: nfc, reason: "case_clash" }]);
  });

  test("reserved names, trailing dots and spaces, and Windows' forbidden characters", async () => {
    const names = [
      "CON",
      "nul.txt",
      "Com1.log",
      "LPT¹",
      "aux .c",
      "a.",
      "b ",
      "x:y",
      "q?",
      "p|",
      "<t>",
      'd"q',
    ];
    const root = await extracted([
      ...names.map((n) => ({ path: `w/${n}`, body: "x" })),
      { path: "w/ok", body: "ok" },
    ]);
    assert.deepEqual(
      root.skipped.map((s) => s.path),
      names.map((n) => `w/${n}`),
    );
    assert.ok(root.skipped.every((s) => s.reason === "reserved_name"));
    assert.equal(await readFile(path.join(root.path, "w", "ok"), "utf8"), "ok");
  });
});

describe("GitHub tarballs: the repository's own scanner configs", () => {
  test("root ignore files are listed and never written; nested ones stay", async () => {
    const root = await extracted([
      { path: ".gitleaksignore", body: "fingerprint" },
      { path: ".BetterLeaksIgnore", body: "fingerprint" },
      { path: "sub/.gitleaksignore", body: "nested" },
      { path: ".gitleaks.toml", body: "[allowlist]" },
      { path: "pkg/osv-scanner.toml", body: "[[IgnoredVulns]]" },
      { path: "zizmor.yml", body: "rules: {}" },
      { path: ".github/zizmor.yaml", body: "rules: {}" },
      { path: "docs/zizmor.yml", body: "not a config" },
    ]);
    const written = await readFile(path.join(root.path, "sub", ".gitleaksignore"), "utf8");
    assert.equal(written, "nested");
    await assert.rejects(readFile(path.join(root.path, ".gitleaksignore")));
    await assert.rejects(readFile(path.join(root.path, ".BetterLeaksIgnore")));
    assert.deepEqual(root.repoConfigs, [
      { path: ".gitleaksignore", scanner: "betterleaks" },
      { path: ".BetterLeaksIgnore", scanner: "betterleaks" },
      { path: "sub/.gitleaksignore", scanner: "betterleaks" },
      { path: ".gitleaks.toml", scanner: "betterleaks" },
      { path: "pkg/osv-scanner.toml", scanner: "osv-scanner" },
      { path: "zizmor.yml", scanner: "zizmor" },
      { path: ".github/zizmor.yaml", scanner: "zizmor" },
    ]);
    assert.equal(root.skippedCount, 0);
  });
});

describe("GitHub tarballs: damaged input", () => {
  const top: TarSpec = { path: `${TOP}/`, type: "5" };
  const cases: [string, () => TarballInput][] = [
    ["not gzip", () => tarball([top], { gzip: false })],
    ["a corrupt gzip stream", () => Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3])],
    ["a truncated gzip stream", () => githubTarball(files(3)).subarray(0, 60)],
    [
      "a bad header checksum",
      () => tarball([top, { path: `${TOP}/x`, body: "1", badChecksum: true }]),
    ],
    [
      "a truncated file body",
      () =>
        gzipSync(
          tarball([top, { path: `${TOP}/x`, body: "y".repeat(2000) }], { gzip: false }).subarray(
            0,
            1536,
          ),
        ),
    ],
    [
      "a pax header over node-tar's 1 MB limit",
      // node-tar drops it silently, so the next entry would lose its pax name
      () =>
        githubTarball([
          { path: "p", type: "x", body: Buffer.alloc(2 * 1024 * 1024, 0x20) },
          { path: "after", body: "1" },
        ]),
    ],
    ["an empty archive", () => gzipSync(Buffer.alloc(1024))],
  ];
  for (const [name, input] of cases) {
    test(name, async () => {
      await assertFailed(await extract(input()), "bad_archive");
    });
  }

  test("a stream that fails part-way", async () => {
    const bytes = githubTarball(files(50));
    async function* broken() {
      yield bytes.subarray(0, 100);
      throw new Error("connection reset");
    }
    await assertFailed(await extract(broken()), "read_failed");
  });
});
