import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BATCH_UNITS } from "@patchit/core/api/prompts";
import {
  copiedText,
  copyAllNote,
  copyAllPlan,
  copyAllUnits,
  partFileName,
  partTitle,
  unitFileName,
} from "./prompt-files.ts";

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

test("copy all: one part is copied whole, several parts are shown, none is nothing", () => {
  assert.deepEqual(copyAllPlan({ parts: [{ ...part(0, 3), markdown: "all" }], unitCount: 3 }), {
    kind: "copy",
    text: "all",
    unitCount: 3,
  });
  assert.deepEqual(copyAllPlan({ parts: [part(0, 20), part(1, 20), part(2, 1)], unitCount: 41 }), {
    kind: "parts",
    count: 3,
  });
  assert.deepEqual(copyAllPlan({ parts: [], unitCount: 0 }), { kind: "none" });
  assert.deepEqual([copiedText(1), copiedText(12)], ["Copied 1 prompt", "Copied 12 prompts"]);
});

test("copy all takes open units in rank order and skips those all marked done and waiting", () => {
  const unit = (unitId: string, rank: number | null, fingerprints: string[]) => ({
    unitId,
    rank,
    fingerprints,
  });
  const done = (fingerprint: string, state: "waiting" | "still_found" | null) => ({
    fingerprint,
    done: state === null ? null : { markedAt: "2026-11-22T00:00:00.000Z", state },
  });
  const units = [
    unit("c", 3, ["c1"]),
    unit("a", 1, ["a1", "a2"]),
    unit("gone", null, []),
    unit("b", 2, ["b1"]),
    unit("d", 4, ["d1", "d2"]),
  ];
  const findings = [
    done("a1", "waiting"),
    done("a2", null),
    done("b1", "waiting"),
    done("c1", "still_found"),
    done("d1", "waiting"),
    done("d2", "waiting"),
  ];
  assert.deepEqual(copyAllUnits(units, findings), {
    unitIds: ["a", "c"],
    skipped: 2,
    overCap: 0,
  });
  assert.deepEqual(copyAllUnits(units, []), {
    unitIds: ["a", "b", "c", "d"],
    skipped: 0,
    overCap: 0,
  });
});

test("past the batch cap, copy all takes the top units and the note says how many it left", () => {
  const many = Array.from({ length: MAX_BATCH_UNITS + 3 }, (_, i) => ({
    unitId: `u${i}`,
    rank: i + 1,
    fingerprints: [`f${i}`],
  }));
  const waiting = [
    { fingerprint: "f0", done: { markedAt: "2026-11-22T00:00:00Z", state: "waiting" as const } },
  ];
  const capped = copyAllUnits(many, []);
  assert.deepEqual([capped.unitIds.length, capped.unitIds[0], capped.overCap], [1000, "u0", 3]);
  assert.equal(
    copyAllNote(capped),
    "Copy all prompts leaves out 3 units past the 1,000-unit limit: copy them after fixing these.",
  );
  const both = copyAllUnits(many, waiting);
  assert.deepEqual([both.unitIds[0], both.skipped, both.overCap], ["u1", 1, 2]);
  assert.equal(
    copyAllNote(both),
    "Copy all prompts leaves out 1 unit marked done and waiting for the next scan, and 2 units past the 1,000-unit limit: copy them after fixing these.",
  );
  assert.equal(
    copyAllNote({ unitIds: [], skipped: 2, overCap: 0 }),
    "Copy all prompts leaves out 2 units marked done and waiting for the next scan.",
  );
  assert.equal(copyAllNote({ unitIds: ["a"], skipped: 0, overCap: 0 }), null);
});
