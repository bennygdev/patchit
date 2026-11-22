import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleDocsUrl, ruleFix, ZIZMOR_AUDITS } from "./workflow-rules.ts";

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

test("the docs link names the rule and encodes anything odd in it", () => {
  assert.equal(ruleDocsUrl("artipacked"), "https://docs.zizmor.sh/audits/#artipacked");
  assert.equal(ruleDocsUrl('x"><b> #y'), `${ZIZMOR_AUDITS}#x%22%3E%3Cb%3E%20%23y`);
});
