import assert from "node:assert/strict";
import { test } from "node:test";
import { UPLOAD_LIMITS } from "@patchit/core/api/uploads";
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

test("names the server would refuse are held back, so the upload can't be cancelled midway", () => {
  const plan = planFolder(
    [entry("shop/a\\b.js"), entry(`shop/bad${String.fromCodePoint(0x7)}.js`), entry("shop/ok.js")],
    UPLOAD_LIMITS,
  );
  assert.deepEqual(
    plan.refused.map((r) => r.refusal),
    ["backslash", "control_char"],
  );
  assert.equal(plan.refusedCount, 2);
  assert.deepEqual(
    plan.files.map((f) => f.path),
    ["ok.js"],
  );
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
