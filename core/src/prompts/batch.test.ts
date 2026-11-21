import assert from "node:assert/strict";
import { test } from "node:test";
import { batchPromptResponse } from "../api/prompts.ts";
import { buildBatch } from "./batch.ts";
import { PROMPT_CAVEAT } from "./caveat.ts";
import { BATCH_HEADER } from "./rules.ts";

const unit = (n: number, rank: number | null, size = 100) => ({
  unitId: n.toString(16).padStart(16, "0"),
  rank,
  markdown: `# patchit fix: unit ${n}\n${"x".repeat(size)}\n`,
});

test("units go in rank order, unranked last, each part headed and split by ---", () => {
  const batch = buildBatch([unit(3, 7), unit(1, null), unit(2, 2)]);
  assert.equal(batchPromptResponse.safeParse(batch).success, true);
  assert.equal(batch.unitCount, 3);
  const [part] = batch.parts;
  assert.ok(part !== undefined);
  assert.deepEqual(part.unitIds, [unit(2, 0).unitId, unit(3, 0).unitId, unit(1, 0).unitId]);
  assert.ok(part.markdown.startsWith(`${BATCH_HEADER}\n\n# patchit fix: unit 2\n`));
  assert.equal(part.markdown.split("\n---\n\n").length, 3);
});

test("a part holds at most 20 units or 120,000 characters", () => {
  const byCount = buildBatch(Array.from({ length: 45 }, (_, i) => unit(i, i + 1)));
  assert.deepEqual(
    byCount.parts.map((p) => p.unitIds.length),
    [20, 20, 5],
  );
  assert.deepEqual(
    byCount.parts.map((p) => p.index),
    [0, 1, 2],
  );
  const bySize = buildBatch(Array.from({ length: 5 }, (_, i) => unit(i, i + 1, 50_000)));
  assert.deepEqual(
    bySize.parts.map((p) => p.unitIds.length),
    [2, 2, 1],
  );
  assert.equal(batchPromptResponse.safeParse(bySize).success, true);
  assert.deepEqual(buildBatch([]), { parts: [], unitCount: 0 });
});

test("the caveat is for the UI, and never inside a prompt", () => {
  assert.ok(PROMPT_CAVEAT.startsWith("Review the change and run your tests."));
  const batch = buildBatch([unit(1, 1)]);
  assert.ok(!batch.parts[0]?.markdown.includes(PROMPT_CAVEAT));
});
