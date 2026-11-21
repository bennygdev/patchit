import assert from "node:assert/strict";
import { test } from "node:test";
import { labelOf, packageSeverity, secretSeverity, workflowSeverity } from "./severity.ts";

test("labels follow the score bands", () => {
  const cases: [number | null, string][] = [
    [10, "critical"],
    [9.0, "critical"],
    [8.9, "high"],
    [7.0, "high"],
    [6.9, "medium"],
    [4.0, "medium"],
    [3.9, "low"],
    [0.1, "low"],
    [0.0, "none"],
    [null, "unknown"],
  ];
  for (const [score, label] of cases) assert.equal(labelOf(score), label, String(score));
});

test("packages: CVSS, else the advisory's label, else unknown; malicious is 10.0", () => {
  const base = { malicious: false, maxSeverity: null, advisoryLabels: [] };
  assert.deepEqual(packageSeverity({ ...base, maxSeverity: 9.8 }), {
    score: 9.8,
    label: "critical",
    source: "cvss",
  });
  assert.deepEqual(packageSeverity({ ...base, advisoryLabels: ["MODERATE", "low"] }), {
    score: 4.0,
    label: "medium",
    source: "advisory",
  });
  assert.equal(packageSeverity({ ...base, advisoryLabels: ["Low"] }).score, 0.1);
  assert.equal(packageSeverity({ ...base, advisoryLabels: ["weird"] }).score, null);
  // Advisory text is untrusted, so Object.prototype names are just unknown labels
  for (const label of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.deepEqual(
      packageSeverity({ ...base, advisoryLabels: [label, "high"] }).score,
      7.0,
      label,
    );
    assert.equal(packageSeverity({ ...base, advisoryLabels: [label] }).score, null, label);
  }
  assert.equal(packageSeverity({ ...base, maxSeverity: Number.NaN }).label, "unknown");
  assert.deepEqual(packageSeverity({ ...base, malicious: true, maxSeverity: 2 }), {
    score: 10,
    label: "critical",
    source: "patchit",
  });
});

test("secrets and workflows use patchit's and zizmor's numbers", () => {
  assert.equal(secretSeverity("tracked").score, 9.0);
  assert.equal(secretSeverity("history").score, 7.0);
  assert.equal(secretSeverity("untracked").score, 1.0);
  assert.equal(secretSeverity("unknown").score, 9.0);
  assert.deepEqual(workflowSeverity("medium"), { score: 4, label: "medium", source: "scanner" });
  assert.deepEqual(workflowSeverity("informational"), {
    score: 0,
    label: "none",
    source: "scanner",
  });
  assert.equal(workflowSeverity("low").score, 1.0);
  assert.equal(workflowSeverity("unknown").label, "unknown");
});
