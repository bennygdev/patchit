import assert from "node:assert/strict";
import { test } from "node:test";
import type { Target } from "@patchit/core/api/findings";
import { PROMPT_CAVEAT } from "../screens/ai/prompt-files.ts";
import { promptNote, SECRET_NOTE, seenText, WORKFLOW_NOTE } from "./sheet-text.ts";

test("seen twice gives both dates with times; seen once says so", () => {
  const first = "2026-11-21T12:00:00.000Z";
  const last = "2026-11-22T12:00:00.000Z";
  assert.match(
    seenText(first, last),
    /^First 21 Nov 2026, \d\d:\d\d, last 22 Nov 2026, \d\d:\d\d$/,
  );
  assert.match(seenText(last, last), /^Once, 22 Nov 2026, \d\d:\d\d$/);
  // Two scans a few seconds apart are still two sightings
  assert.match(seenText(last, "2026-11-22T12:00:20.000Z"), /^First 22 Nov 2026/);
});

test("the note under a prompt fits what the unit fixes", () => {
  const pin: Target = { kind: "pin", action: "actions/checkout", ref: "v4", sha: null };
  const rotate: Target = { kind: "rotate", ruleId: "github-pat" };
  assert.equal(promptNote({ kind: "package", targets: [] }, "package"), PROMPT_CAVEAT);
  assert.equal(promptNote({ kind: "file", targets: [rotate] }, "secret"), SECRET_NOTE);
  assert.equal(promptNote({ kind: "file", targets: [] }, "workflow"), WORKFLOW_NOTE);
  assert.equal(
    promptNote({ kind: "file", targets: [rotate, pin] }, "secret"),
    `${SECRET_NOTE} ${WORKFLOW_NOTE}`,
  );
});
