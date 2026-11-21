import assert from "node:assert/strict";
import { test } from "node:test";
import { partFileName, partTitle, unitFileName } from "./prompt-files.ts";

const part = (index: number, n: number) => ({
  index,
  unitIds: Array.from({ length: n }, (_, i) => `${i}`.padStart(16, "0")),
  markdown: "x",
});

test("a single unit's file is named by its unit ID", () => {
  assert.equal(unitFileName("0123456789abcdef"), "patchit-fix-0123456789abcdef.md");
});

test("batch files and titles number their parts only when there are several", () => {
  assert.equal(partFileName(part(0, 3), 1), "patchit-fix-prompts.md");
  assert.equal(partFileName(part(1, 20), 3), "patchit-fix-prompts-2-of-3.md");
  assert.equal(partTitle(part(0, 1), 1), "One prompt for 1 unit");
  assert.equal(partTitle(part(2, 4), 3), "Part 3 of 3: 4 units");
});
