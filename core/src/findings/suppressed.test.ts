import assert from "node:assert/strict";
import { test } from "node:test";
import { linesToCheck, type SuppressionTarget, suppressionFor } from "./suppressed.ts";

const lines = (text: string) => {
  const all = text.split("\n");
  return (line: number) => all[line - 1] ?? null;
};

const secretAt = (line: number, lanes: SuppressionTarget["lanes"] = ["betterleaks"]) => ({
  kind: "secret" as const,
  lanes,
  location: { path: "src/a.ts", line, endLine: line },
  ruleId: "generic-api-key",
});

const workflowAt = (line: number, endLine: number, ruleId = "template-injection") => ({
  kind: "workflow" as const,
  lanes: ["zizmor" as const],
  location: { path: ".github/workflows/ci.yml", line, endLine },
  ruleId,
});

test("Betterleaks: an allow comment on the finding's start line", () => {
  const file = lines('a\nconst key = "REDACTED"; // gitleaks:allow\nb // betterleaks:allow');
  assert.deepEqual(suppressionFor(secretAt(2), file), {
    marker: "gitleaks:allow",
    path: "src/a.ts",
    line: 2,
  });
  assert.equal(suppressionFor(secretAt(3), file)?.marker, "betterleaks:allow");
  assert.equal(suppressionFor(secretAt(1), file), null);
  // History-only secrets aren't in the working tree, so its lines say nothing about them
  assert.deepEqual(linesToCheck(secretAt(2, ["betterleaks-history"])), []);
});

test("zizmor: an ignore comment naming the rule on any line of the span", () => {
  const file = lines(
    [
      "jobs:",
      "  build:",
      "    steps:",
      `      - run: echo \${{ github.event.issue.title }} # zizmor: ignore[unpinned-uses, template-injection]`,
      "      - run: echo hi #zizmor:ignore[artipacked]",
    ].join("\n"),
  );
  assert.deepEqual(suppressionFor(workflowAt(2, 5), file), {
    marker: "zizmor: ignore[template-injection]",
    path: ".github/workflows/ci.yml",
    line: 4,
  });
  assert.equal(suppressionFor(workflowAt(5, 5, "artipacked"), file)?.line, 5);
  assert.equal(suppressionFor(workflowAt(1, 3), file), null, "outside the span");
  assert.equal(suppressionFor(workflowAt(2, 5, "excessive-permissions"), file), null);
});

test("never asks for more than the span cap, nor for packages", () => {
  assert.equal(linesToCheck(workflowAt(1, 1_000_000)).length, 500);
  assert.deepEqual(linesToCheck(workflowAt(7, 3)), [7]);
  const pkgTarget = { ...secretAt(1), kind: "package" as const };
  assert.deepEqual(linesToCheck(pkgTarget), []);
});
