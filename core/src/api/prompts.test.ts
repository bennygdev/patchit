import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "../../test/fixtures/api.ts";
import {
  BATCH_UNITS_PER_PART,
  batchPromptRequest,
  batchPromptResponse,
  PROMPT_MAX_CHARS,
  promptResponse,
} from "./prompts.ts";

const prompt = { unitId: ids.unit, markdown: "# patchit fix: x", findingCount: 1, cut: [] };

test("a prompt parses, and refuses unknown fields", () => {
  assert.equal(promptResponse.safeParse(prompt).success, true);
  assert.equal(promptResponse.safeParse({ ...prompt, html: "" }).success, false);
});

test("a prompt is at most 60,000 characters", () => {
  const long = { ...prompt, markdown: "x".repeat(PROMPT_MAX_CHARS + 1) };
  assert.equal(promptResponse.safeParse(long).success, false);
});

test("a batch names units or asks for all", () => {
  assert.equal(batchPromptRequest.safeParse({ unitIds: [ids.unit] }).success, true);
  assert.equal(batchPromptRequest.safeParse({ all: true }).success, true);
  assert.equal(batchPromptRequest.safeParse({ all: false }).success, false);
  assert.equal(batchPromptRequest.safeParse({ unitIds: [] }).success, false);
  assert.equal(batchPromptRequest.safeParse({ unitIds: [ids.unit], all: true }).success, false);
});

test("a batch part holds at most 20 units", () => {
  const unitIds = Array.from({ length: BATCH_UNITS_PER_PART + 1 }, () => ids.unit);
  const body = { parts: [{ index: 0, unitIds, markdown: "x" }], unitCount: unitIds.length };
  assert.equal(batchPromptResponse.safeParse(body).success, false);
});
