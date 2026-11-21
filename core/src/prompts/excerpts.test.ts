import assert from "node:assert/strict";
import { test } from "node:test";
import { secret, stored } from "../../test/fixtures/findings/builders.ts";
import { inputOf, scanOf } from "../../test/fixtures/prompts/scenarios.ts";
import { blockBody } from "../../test/fixtures/prompts/sealed.ts";
import type { StoredExcerpt } from "./inputs.ts";
import { buildUnitPrompt } from "./prompt.ts";

const PATH = "src/settings.ts";
const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `const line${from + i} = ${from + i};`);
const range = (from: number, to: number) => ({
  startLine: from,
  endLine: to,
  text: lines(from, to).join("\n"),
});

const early = stored(secret({ path: PATH, line: 22, occurrence: 0 }));
const late = stored(secret({ path: PATH, line: 90, occurrence: 1 }));

function prompt(excerpts: Record<string, StoredExcerpt>, findings = [early, late]) {
  return buildUnitPrompt(inputOf({ findings, scan: scanOf({ excerpts }) })).markdown;
}

test("a file unit shows the ranges stored under each of its findings' fingerprints", () => {
  const markdown = prompt({
    [early.fingerprint]: { ranges: [range(2, 42)] },
    [late.fingerprint]: { ranges: [range(70, 110)] },
  });
  const blocks = markdown.split("<untrusted-file ").slice(1);
  assert.equal(blocks.length, 2);
  assert.ok(markdown.includes(`path="${PATH}" lines="2-42"`));
  assert.ok(markdown.includes("const line110 = 110;"));
  assert.ok(markdown.includes("[REDACTED:generic-api-key]"));
  assert.ok(!markdown.includes("const line22 = 22;"));
});

test("a path-keyed excerpt, or one stored under another finding, is never read", () => {
  const other = stored(secret({ path: PATH, line: 50, occurrence: 2 }));
  const markdown = prompt({
    [PATH]: { ranges: [range(1, 120)] },
    [other.fingerprint]: { ranges: [range(30, 70)] },
  });
  assert.ok(!markdown.includes("<untrusted-file"));
  assert.ok(!markdown.includes("const line"));
});

test("an error stands only when no finding of the file has ranges; redaction failures win", () => {
  const mixed = prompt({
    [early.fingerprint]: { error: "unreadable" },
    [late.fingerprint]: { ranges: [range(70, 110)] },
  });
  assert.ok(blockBody(mixed, "untrusted-file").includes("const line70 = 70;"));
  assert.ok(!mixed.includes("No excerpt of"));
  const failed = prompt({
    [early.fingerprint]: { error: "unreadable" },
    [late.fingerprint]: { error: "redaction_failed" },
  });
  assert.ok(failed.includes("No excerpt of `src/settings.ts`: redaction failed"));
  assert.ok(!failed.includes("<untrusted-file"));
});
