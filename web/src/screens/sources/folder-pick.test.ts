import assert from "node:assert/strict";
import { test } from "node:test";
import { UPLOAD_LIMITS } from "@patchit/core/api/uploads";
import { checkPath } from "@patchit/core/source/paths/rules";
import { MAX_LISTED, type PickedEntry, planFolder } from "./folder-pick.ts";

const entry = (relativePath: string, size = 10): PickedEntry<string> => ({
  relativePath,
  size,
  source: relativePath,
});

test("drops the picked folder's name and keeps it as the label", () => {
  const plan = planFolder([entry("shop/src/a.ts"), entry("shop/README.md", 5)], UPLOAD_LIMITS);
  assert.equal(plan.label, "shop");
  assert.deepEqual(
    plan.files.map((f) => f.path),
    ["src/a.ts", "README.md"],
  );
  assert.equal(plan.totalBytes, 15);
});

test("skip-list folders at any depth are counted, never planned for reading", () => {
  const plan = planFolder(
    [
      entry("shop/node_modules/a/index.js"),
      entry("shop/node_modules/a/node_modules/b.js"),
      entry("shop/.git/HEAD"),
      entry("shop/packages/ui/dist/x.js"),
      entry("shop/src/build.ts"),
      entry("shop/Vendor/kept.go"),
    ],
    UPLOAD_LIMITS,
  );
  assert.deepEqual(plan.skippedFolders, [
    { path: "node_modules", files: 2 },
    { path: ".git", files: 1 },
    { path: "packages/ui/dist", files: 1 },
  ]);
  // A file named like a skipped folder, and a folder in another case, are kept
  assert.deepEqual(
    plan.files.map((f) => f.path),
    ["src/build.ts", "Vendor/kept.go"],
  );
});

test("files over the per-file cap are skipped and listed", () => {
  const big = UPLOAD_LIMITS.maxFileBytes + 1;
  const plan = planFolder(
    [entry("shop/big.bin", big), entry("shop/ok.bin", UPLOAD_LIMITS.maxFileBytes)],
    UPLOAD_LIMITS,
  );
  assert.deepEqual(plan.skipped, [{ path: "big.bin", reason: "too_large" }]);
  assert.deepEqual(
    plan.files.map((f) => f.path),
    ["ok.bin"],
  );
});

test("reserved, too-long and case-clashing names are skipped with the server's reasons", () => {
  const plan = planFolder(
    [
      entry("shop/CON.txt"),
      entry("shop/notes./a.md"),
      entry(`shop/${"x".repeat(256)}`),
      entry("shop/README.md"),
      entry("shop/readme.md"),
    ],
    UPLOAD_LIMITS,
  );
  assert.deepEqual(
    plan.skipped.map((s) => s.reason),
    ["reserved_name", "reserved_name", "too_long", "case_clash"],
  );
  assert.deepEqual(
    plan.files.map((f) => f.path),
    ["README.md"],
  );
});

test("names the server would refuse are left out and listed; the rest is still sent", () => {
  const ch = (code: number) => String.fromCodePoint(code);
  const hostile: [string, string][] = [
    ["a\\b.js", "backslash"],
    [`bell${ch(0x7)}.js`, "control_char"],
    [`nul${ch(0)}.js`, "control_char"],
    [`line${ch(0xa)}break.js`, "control_char"],
    [`del${ch(0x7f)}.js`, "control_char"],
    [`c1${ch(0x85)}.js`, "control_char"],
    [`csi${ch(0x9b)}/inner.js`, "control_char"],
    [`half${String.fromCharCode(0xd800)}.js`, "invalid_unicode"],
    ["C:evil.js", "drive_letter"],
  ];
  const plan = planFolder(
    [...hostile.map(([name]) => entry(`shop/${name}`)), entry("shop/ok.js"), entry("shop/A\\b.JS")],
    UPLOAD_LIMITS,
  );
  assert.deepEqual(
    plan.refused.map((r) => r.refusal),
    [...hostile.map(([, refusal]) => refusal), "backslash"],
  );
  assert.equal(plan.refusedCount, hostile.length + 1);
  assert.deepEqual(
    plan.files.map((f) => f.path),
    ["ok.js"],
  );
  assert.equal(plan.totalBytes, 10);
  for (const f of plan.files) assert.equal(checkPath(f.path).kind, "ok", "the server takes it");
  // Listed names never carry a control character or a lone surrogate into the page
  for (const r of plan.refused) {
    assert.equal(/\p{Cc}/u.test(r.path), false, r.path);
    assert.equal(r.path.isWellFormed(), true);
  }
  assert.equal(plan.refused[1]?.path, `bell${ch(0xfffd)}.js`);
});

test("refused names don't block the folder, take a case slot or escape the list cap", () => {
  const ok = planFolder([entry("s/a\\b"), entry("s/a"), entry("s/A")], UPLOAD_LIMITS);
  assert.deepEqual(
    [ok.files.map((f) => f.path), ok.skipped.map((s) => s.reason), ok.overCap],
    [["a"], ["case_clash"], null],
  );
  const many = Array.from({ length: MAX_LISTED + 3 }, (_, i) => entry(`s/x${i}\\y`));
  const plan = planFolder([...many, entry("s/kept.ts")], UPLOAD_LIMITS);
  assert.equal(plan.refused.length, MAX_LISTED);
  assert.equal(plan.refusedCount, MAX_LISTED + 3);
  assert.equal(plan.files.length, 1);
});

test("names are checked after NFC, as the server writes them", () => {
  const accent = String.fromCodePoint(0x301);
  const plan = planFolder([entry(`shop/cafe${accent}.txt`)], UPLOAD_LIMITS);
  assert.equal(plan.files[0]?.path, `caf${String.fromCodePoint(0xe9)}.txt`);
});

test("the total caps are reported before anything is sent", () => {
  const limits = { ...UPLOAD_LIMITS, maxFiles: 2, maxTotalBytes: 25 };
  assert.equal(planFolder([entry("s/a"), entry("s/b")], limits).overCap, null);
  assert.equal(planFolder([entry("s/a"), entry("s/b"), entry("s/c")], limits).overCap, "files");
  assert.equal(planFolder([entry("s/a", 20), entry("s/b", 20)], limits).overCap, "bytes");
});

test("lists stop at 200 paths, the count goes on", () => {
  const entries = Array.from({ length: MAX_LISTED + 5 }, (_, i) => entry(`s/CON${i}/CON`));
  const plan = planFolder(entries, UPLOAD_LIMITS);
  assert.equal(plan.skipped.length, MAX_LISTED);
  assert.equal(plan.skippedCount, MAX_LISTED + 5);
});
