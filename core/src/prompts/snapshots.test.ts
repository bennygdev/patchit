import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { secretParts, workflowParts } from "../../test/fixtures/prompts/file-scenarios.ts";
import { npmMovedParts } from "../../test/fixtures/prompts/npm-scenarios.ts";
import {
  cargoKevParts,
  inputOf,
  inputsOfParts,
  maliciousParts,
  mergeParts,
  type Parts,
  pnpmKevParts,
  pypiParts,
} from "../../test/fixtures/prompts/scenarios.ts";
import { promptResponse } from "../api/prompts.ts";
import { buildBatch } from "./batch.ts";
import { buildUnitPrompt } from "./prompt.ts";

const FIXTURES = new URL("../../test/fixtures/prompts/", import.meta.url);
const UPDATE = process.env.PATCHIT_UPDATE_SNAPSHOTS === "1";

// The committed file is the contract: any change to a prompt's bytes shows up in review
function matchesSnapshot(name: string, actual: string): void {
  const file = new URL(`${name}.txt`, FIXTURES);
  if (UPDATE) writeFileSync(file, actual);
  assert.equal(actual, readFileSync(file, "utf8"), `${name}.txt differs`);
}

const cases: [string, () => Promise<Parts>][] = [
  ["malicious-package", maliciousParts],
  ["kev-upgrade-pnpm", pnpmKevParts],
  ["kev-upgrade-cargo", cargoKevParts],
  ["secret-tracked-file", secretParts],
  ["workflow-three-findings", () => workflowParts(true)],
  ["pypi-no-single-target", pypiParts],
  ["npm-moved-target-odd-folder", npmMovedParts],
];

for (const [name, parts] of cases) {
  test(`snapshot: ${name}`, async () => {
    const prompt = buildUnitPrompt(inputOf(await parts()));
    assert.equal(promptResponse.safeParse(prompt).success, true);
    matchesSnapshot(name, prompt.markdown);
  });
}

test("snapshot: a batch of a malicious package, a secret and a PyPI package", async () => {
  const merged = mergeParts([await maliciousParts(), await secretParts(), await pypiParts()], {
    kind: "local",
    label: "harbour-api",
  });
  const prompts = inputsOfParts(merged).map((input) => {
    const built = buildUnitPrompt(input);
    const rank = Math.min(...input.findings.map((p) => p.rank ?? Infinity));
    return { unitId: built.unitId, rank, markdown: built.markdown };
  });
  const batch = buildBatch(prompts);
  assert.equal(batch.parts.length, 1);
  assert.equal(batch.unitCount, 3);
  matchesSnapshot("batch-three-units", batch.parts[0]?.markdown ?? "");
});

test("the same inputs always give the same bytes", async () => {
  for (const [, parts] of cases) {
    const a = buildUnitPrompt(inputOf(await parts())).markdown;
    const b = buildUnitPrompt(inputOf(await parts())).markdown;
    assert.equal(a, b);
  }
});
