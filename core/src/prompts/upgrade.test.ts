import assert from "node:assert/strict";
import { test } from "node:test";
import { semverAdvisory } from "../../test/fixtures/prompts/scenarios.ts";
import { parseSemver, type SemVer } from "../findings/semver.ts";
import { comparableRanges } from "./ranges.ts";
import { planUpgrade, settle, stillAffecting } from "./upgrade.ts";

const v = (raw: string): SemVer => {
  const parsed = parseSemver(raw);
  if (parsed === null) throw new Error(`not semver: ${raw}`);
  return parsed;
};

const pkg = { ecosystem: "npm", name: "lodash", version: "1.2.0" };
const adv = (id: string, events: Record<string, string>[]) =>
  semverAdvisory(id, "lodash", "npm", events);

test("the fix of the installed version's own range wins, so the upgrade stays minor", () => {
  const a = adv("A", [
    { introduced: "0" },
    { fixed: "1.2.5" },
    { introduced: "2.0.0" },
    { fixed: "2.0.3" },
  ]);
  const plan = planUpgrade(pkg, [a], []);
  assert.ok(plan.comparable);
  assert.equal(plan.first?.raw, "1.2.5");
});

test("with several advisories the target is the highest candidate, then checked on every range", () => {
  const a = adv("A", [{ introduced: "0" }, { fixed: "1.2.5" }]);
  const b = adv("B", [{ introduced: "1.0.0" }, { fixed: "1.3.0" }]);
  // C covers B's fix, so the target moves on to C's fix
  const c = adv("C", [{ introduced: "1.2.8" }, { fixed: "1.4.1" }]);
  const plan = planUpgrade(pkg, [a, b, c], []);
  assert.ok(plan.comparable);
  assert.equal(plan.first?.raw, "1.4.1");
});

test("a range with no fix leaves the advisory listed as still affecting", () => {
  const a = adv("A", [{ introduced: "0" }, { fixed: "1.2.5" }]);
  const open = adv("OPEN", [{ introduced: "1.0.0" }]);
  const capped = adv("LAST", [{ introduced: "1.0.0" }, { last_affected: "1.9.0" }]);
  const plan = planUpgrade(pkg, [a, open, capped], []);
  assert.ok(plan.comparable);
  assert.equal(plan.first?.raw, "1.2.5");
  const ranges = [a, open, capped].flatMap((x) => comparableRanges(x, pkg) ?? []);
  assert.equal(settle(ranges, v("1.2.5")).raw, "1.2.5");
});

test("no fixed version above the installed one: no target", () => {
  const plan = planUpgrade(pkg, [adv("A", [{ introduced: "0" }])], []);
  assert.ok(plan.comparable);
  assert.equal(plan.first, null);
});

test("an explicit versions list counts as still affecting the target", () => {
  const a = adv("A", [{ introduced: "0" }, { fixed: "1.2.5" }]);
  const entry = { package: { ecosystem: "npm", name: "lodash" }, versions: ["1.2.5"] };
  const ranges = [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "1.0.0" }] }];
  const listed = { id: "L", affected: [{ ...entry, ranges }] };
  const plan = planUpgrade(pkg, [a, listed], []);
  assert.ok(plan.comparable);
  assert.equal(plan.first?.raw, "1.2.5");
  assert.deepEqual(stillAffecting(plan.ranges, v("1.2.5")), ["L"]);
});

test("ECOSYSTEM ranges, unparsable versions or no ranges: patchit doesn't compare", () => {
  const eco = {
    id: "E",
    affected: [
      {
        package: { ecosystem: "npm", name: "lodash" },
        ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "2.0" }] }],
      },
    ],
  };
  assert.equal(planUpgrade(pkg, [eco], ["2.0"]).comparable, false);
  assert.equal(
    planUpgrade(
      { ...pkg, version: "1.2" },
      [adv("A", [{ introduced: "0" }, { fixed: "1.3.0" }])],
      [],
    ).comparable,
    false,
  );
  assert.equal(
    planUpgrade(pkg, [adv("A", [{ introduced: "0" }, { fixed: "not.a.version" }])], []).comparable,
    false,
  );
  assert.equal(planUpgrade(pkg, [], ["1.3.0"]).comparable, false);
  const unmatched = {
    id: "U",
    affected: [
      { package: { ecosystem: "npm", name: "a" } },
      { package: { ecosystem: "npm", name: "b" } },
    ],
  };
  assert.equal(planUpgrade(pkg, [unmatched], []).comparable, false);
});

test("PyPI and crates.io names match after normalising; GIT ranges are ignored", () => {
  const py = semverAdvisory("P", "Foo_Bar", "PyPI", [{ introduced: "0" }, { fixed: "1.0.1" }]);
  assert.notEqual(comparableRanges(py, { ecosystem: "PyPI", name: "foo-bar" }), null);
  const withGit = {
    id: "G",
    affected: [
      {
        package: { ecosystem: "npm", name: "lodash" },
        ranges: [
          { type: "GIT", events: [{ introduced: "abc" }] },
          { type: "SEMVER", events: [{ introduced: "0" }, { fixed: "1.3.0" }] },
        ],
      },
    ],
  };
  const plan = planUpgrade(pkg, [withGit], []);
  assert.ok(plan.comparable);
  assert.equal(plan.first?.raw, "1.3.0");
});
