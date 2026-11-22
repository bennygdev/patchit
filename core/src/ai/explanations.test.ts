import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../test/fixtures/ai/betterleaks.ts";
import { anthropicMessage, fakeProvider, validReply } from "../../test/fixtures/ai/providers.ts";
import { harness } from "../../test/fixtures/ai/service.ts";
import { aiSettings, consentFor } from "../../test/fixtures/ai/units.ts";
import { secret, stored } from "../../test/fixtures/findings/builders.ts";
import { NOW, scanOf } from "../../test/fixtures/prompts/scenarios.ts";
import { type ReadInput, readFindings } from "../findings/evaluate.ts";
import { EMPTY_TRIAGE } from "../findings/triage.ts";
import { promptInputs } from "../prompts/inputs.ts";
import {
  explanationsFile,
  keepOrReplace,
  type StoredExplanation,
  toExplanation,
  unitExplanationOf,
} from "./explanations.ts";

let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

const findings = [
  stored(secret({ path: "src/a.ts", line: 3, occurrence: 0 })),
  stored(secret({ path: "src/a.ts", line: 9, occurrence: 1, redactedMatch: "key = REDACTED" })),
];
const base: ReadInput = {
  findings,
  previous: null,
  baseline: null,
  triage: EMPTY_TRIAGE,
  explanations: new Map(),
  lookup: null,
  now: NOW,
};

async function explained(): Promise<{ record: StoredExplanation; unitId: string; hash: string }> {
  const read = readFindings(base);
  const text = "x\n".repeat(11);
  const scan = scanOf({
    excerpts: Object.fromEntries(
      findings.map((f) => [f.fingerprint, { ranges: [{ startLine: 1, endLine: 12, text }] }]),
    ),
  });
  const input = [...promptInputs(read, scan, new Map(), "0.1.0").values()][0];
  assert.ok(input);
  const fake = fakeProvider([anthropicMessage(validReply(["f1", "f2"], ["f1"]))]);
  const settings = aiSettings({ consents: [consentFor("anthropic", "https://api.anthropic.com")] });
  const h = await harness({ fake, redact: scanner.redact, settings });
  const result = await h.service.explain(input, null, { regenerate: false });
  const hash = await h.service.inputHash(input);
  assert.ok(result.ok && hash.ok);
  return { record: result.value.record, unitId: input.unit.unitId, hash: hash.value };
}

describe("what an explanation changes", () => {
  test("a likely false positive gives only the AI suggestion label", async () => {
    const { record, unitId, hash } = await explained();
    const without = readFindings(base);
    const withAi = readFindings({
      ...base,
      explanations: new Map([[unitId, unitExplanationOf(record, hash)]]),
    });
    const strip = (r: ReturnType<typeof readFindings>) =>
      r.findings.map(({ aiSuggestion: _, ...rest }) => rest);
    assert.deepEqual(strip(withAi), strip(without));
    assert.deepEqual(withAi.units, without.units);
    const labelled = withAi.findings.filter((f) => f.aiSuggestion !== null);
    assert.equal(labelled.length, 1);
    assert.deepEqual(labelled[0]?.aiSuggestion, {
      kind: "false_positive",
      reason: "The flagged value is a documented placeholder.",
    });
    assert.equal(labelled[0]?.tab, "open");
  });

  test("a stale explanation gives no label, and reads as stale", async () => {
    const { record, unitId } = await explained();
    const other = "f".repeat(64);
    assert.equal(toExplanation(unitId, record, other).state, "stale");
    assert.equal(toExplanation(unitId, record, record.inputHash).state, "current");
    const read = readFindings({
      ...base,
      explanations: new Map([[unitId, unitExplanationOf(record, other)]]),
    });
    assert.equal(
      read.findings.some((f) => f.aiSuggestion !== null),
      false,
    );
  });

  test("a failed attempt never replaces a good explanation, even an out-of-date one", async () => {
    const { record } = await explained();
    const failed: StoredExplanation = { ...record, state: "failed", output: null };
    const invalid: StoredExplanation = { ...failed, state: "invalid_output" };
    assert.equal(keepOrReplace(record, failed), record);
    assert.equal(keepOrReplace(record, invalid), record);
    assert.equal(keepOrReplace(record, { ...failed, inputHash: "e".repeat(64) }), record);
    assert.equal(keepOrReplace(null, failed), failed);
    assert.equal(keepOrReplace(failed, invalid), invalid);
  });

  test("a good answer or a decline replaces what was there", async () => {
    const { record } = await explained();
    const newer: StoredExplanation = { ...record, inputHash: "e".repeat(64) };
    const declined: StoredExplanation = { ...record, state: "declined", output: null };
    assert.equal(keepOrReplace(record, newer), newer);
    assert.equal(keepOrReplace(record, declined), declined);
  });

  test("the stored record keeps the exact payload and fits explanations.json's schema", async () => {
    const { record, unitId } = await explained();
    assert.equal(
      explanationsFile.safeParse({ schema: 1, units: { [unitId]: record } }).success,
      true,
    );
    assert.equal(record.sentSystemPromptVersion, 1);
    assert.ok(record.sentPayload.startsWith("{"));
  });
});
