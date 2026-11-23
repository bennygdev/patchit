import assert from "node:assert/strict";
import { test } from "node:test";
import { compareSemver, isMajorUpgrade, parseSemver, type SemVer } from "./semver.ts";

const v = (raw: string, options: { loose?: boolean } = {}): SemVer => {
  const parsed = parseSemver(raw, options);
  if (parsed === null) throw new Error(`not semver: ${raw}`);
  return parsed;
};

test("SemVer precedence, prerelease rules and huge numbers", () => {
  const ordered = [
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta.2",
    "1.0.0-beta.11",
    "1.0.0-rc.1",
    "1.0.0",
    "1.0.1",
    "1.10.0",
    "99999999999999999999.0.0",
  ];
  for (let i = 1; i < ordered.length; i++) {
    assert.ok(compareSemver(v(ordered[i - 1] ?? ""), v(ordered[i] ?? "")) < 0, ordered[i]);
  }
  assert.equal(compareSemver(v("1.0.0+build.1"), v("1.0.0")), 0);
  assert.equal(compareSemver(v("v1.2.3"), v("1.2.3")), 0);
  for (const bad of ["1.2", "x", "1.2.3.4", "1.2.3-", ""])
    assert.equal(parseSemver(bad), null, bad);
  assert.equal(isMajorUpgrade(v("1.2.3"), v("2.0.0")), true);
  assert.equal(isMajorUpgrade(v("0.6.10"), v("0.7.0")), true);
  assert.equal(isMajorUpgrade(v("1.2.3"), v("1.9.0")), false);
});

test("the loose reading fills a missing minor or patch and allows empty pre-release parts", () => {
  assert.deepEqual(v("1", { loose: true }).core, ["1", "0", "0"]);
  assert.deepEqual(v("v01.2-beta", { loose: true }), {
    raw: "v01.2-beta",
    core: ["1", "2", "0"],
    pre: ["beta"],
  });
  assert.deepEqual(v("1.0.0-a..b", { loose: true }).pre, ["a", "", "b"]);
  assert.ok(compareSemver(v("1.0.0-a..b", { loose: true }), v("1.0.0-a.b")) < 0);
  for (const bad of ["1.2", "1", "1.0.0-a..b"]) assert.equal(parseSemver(bad), null, bad);
  for (const bad of ["1.2.3.4", "2:1.0-1", "x", "", "1.0.0-", "9".repeat(101)])
    assert.equal(parseSemver(bad, { loose: true }), null, bad);
});
