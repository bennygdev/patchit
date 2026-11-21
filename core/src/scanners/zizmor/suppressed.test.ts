import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ranCapture, repoDir } from "../../../test/fixtures/zizmor/captures.ts";
import type { ZizmorHit } from "./findings.ts";
import { readZizmorRun } from "./read.ts";
import { zizmorLinesToCheck, zizmorSuppression } from "./suppressed.ts";

async function badHits(): Promise<ZizmorHit[]> {
  const lane = await readZizmorRun(ranCapture("linux", "bad"), {
    scanRoot: "/scan/bad",
    platform: "linux",
    version: "v1.32.0",
  });
  if (lane.state !== "done") throw new Error(lane.state);
  return lane.hits;
}

const fileLines = readFileSync(join(repoDir("bad"), ".github/workflows/bad.yml"), "utf8").split(
  "\n",
);
const read = (line: number): string | null => fileLines[line - 1] ?? null;

test("the ignore comment marks only the finding it names, with no line text kept", async () => {
  const marked = (await badHits()).map((hit) => [
    hit.finding.workflow.route,
    zizmorSuppression(hit, read),
  ]);
  assert.deepEqual(marked, [
    ["jobs/build/steps/0", null],
    [null, null],
    ["jobs/build/permissions", null],
    ["on/pull_request_target", null],
    ["jobs/build/steps/1/run", null],
    ["jobs/build/steps/0/uses", null],
    [
      "jobs/build/steps/2/uses",
      { marker: "zizmor: ignore[unpinned-uses]", path: ".github/workflows/bad.yml", line: 15 },
    ],
    ["jobs/build", null],
    ["on", null],
  ]);
  assert.ok(!JSON.stringify(marked).includes("trivy"));
});

test("the lines to read cover every location of the finding", async () => {
  const injection = (await badHits()).find(
    (h) => h.finding.workflow.ruleId === "template-injection",
  );
  assert.ok(injection !== undefined);
  assert.deepEqual(zizmorLinesToCheck(injection), [13, 14]);
  const onHidden = zizmorSuppression(injection, (line) =>
    line === 13 ? "      - name: Greet # zizmor: ignore[template-injection]" : read(line),
  );
  assert.deepEqual(onHidden, {
    marker: "zizmor: ignore[template-injection]",
    path: ".github/workflows/bad.yml",
    line: 13,
  });
});
