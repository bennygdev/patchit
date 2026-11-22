import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleDocsUrl, ruleFix, sheetFix, ZIZMOR_AUDITS } from "./workflow-rules.ts";

test("a rule with its own fix gets that text", () => {
  assert.equal(
    ruleFix("excessive-permissions"),
    "add `permissions: {}` at the top, and grant each job only what it needs.",
  );
  assert.match(ruleFix("template-injection") ?? "", /^move each `\$\{\{ … \}\}` used in `run:`/);
});

test("rules without a fix, unpinned-uses and inherited object keys get none", () => {
  for (const id of ["unpinned-uses", "concurrency-limits", "constructor", "__proto__", ""]) {
    assert.equal(ruleFix(id), null, id);
  }
});

test("the sheet says a fix to a person, falling back to the prompt's text", () => {
  assert.match(sheetFix("dangerous-triggers") ?? "", /^this trigger can run/);
  assert.doesNotMatch(sheetFix("artipacked") ?? "", /tell the user/);
  assert.equal(sheetFix("excessive-permissions"), ruleFix("excessive-permissions"));
  for (const id of ["unpinned-uses", "constructor", "__proto__", ""]) {
    assert.equal(sheetFix(id), null, id);
  }
});

test("the docs link names the rule and encodes anything odd in it", () => {
  assert.equal(ruleDocsUrl("artipacked"), "https://docs.zizmor.sh/audits/#artipacked");
  assert.equal(ruleDocsUrl('x"><b> #y'), `${ZIZMOR_AUDITS}#x%22%3E%3Cb%3E%20%23y`);
});
