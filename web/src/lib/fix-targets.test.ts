import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindingView, Target } from "@patchit/core/api/findings";
import { fixTargetOf, upgradeTargets } from "./fix-targets.ts";

const upgrade = (name: string, to: string | null): Target => ({
  kind: "upgrade",
  ecosystem: "npm",
  name,
  from: "1.0.0",
  to,
  major: false,
  malCheck: "passed",
  stillAffectedBy: [],
  fixedVersions: [],
  note: null,
});

const pkg = (name: string): FindingView["package"] => ({
  ecosystem: "npm",
  name,
  version: "1.0.0",
  fixedVersions: [],
  fixAvailable: true,
  malicious: false,
});

test("upgrade targets are keyed by unit and package, with a version to go to", () => {
  const targets = upgradeTargets([
    { unitId: "u1", targets: [upgrade("lodash", "4.17.21"), upgrade("minimist", null)] },
    { unitId: "u2", targets: [{ kind: "remove", ecosystem: "npm", name: "left-pad" }] },
  ]);
  assert.deepEqual([...targets], [["u1:lodash", "4.17.21"]]);
});

test("a finding's fix target is its own unit's upgrade, or none", () => {
  const targets = upgradeTargets([{ unitId: "u1", targets: [upgrade("lodash", "4.17.21")] }]);
  assert.equal(fixTargetOf(targets, { unitId: "u1", package: pkg("lodash") }), "4.17.21");
  assert.equal(fixTargetOf(targets, { unitId: "u2", package: pkg("lodash") }), null);
  assert.equal(fixTargetOf(targets, { unitId: "u1", package: null }), null);
});
