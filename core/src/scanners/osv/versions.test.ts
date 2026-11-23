import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareOsvVersions,
  fixedVersionsOf,
  keepRanges,
  MAX_EVENTS,
  type VersionRange,
} from "./versions.ts";

test("compareOsvVersions orders cores, pre-releases and missing parts", () => {
  const ascending = [
    "0.6.14",
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-beta",
    "1.0.0",
    "1.6.1",
    "1.10",
  ];
  for (let i = 1; i < ascending.length; i++) {
    const [lower, higher] = [ascending[i - 1] ?? "", ascending[i] ?? ""];
    assert.equal(compareOsvVersions(lower, higher), -1, `${lower} < ${higher}`);
    assert.equal(compareOsvVersions(higher, lower), 1);
  }
  assert.equal(compareOsvVersions("1.2", "1.2.0"), 0);
  assert.equal(compareOsvVersions("v1.2.3", "1.2.3+build"), 0);
  assert.equal(compareOsvVersions("1.2.3.4", "1.0.0"), null);
  assert.equal(compareOsvVersions("2:1.0-1", "1.0.0"), null);
});

const semver = (...events: VersionRange["events"]): VersionRange => ({ type: "SEMVER", events });

test("only fixed versions above the installed one, sorted, from SEMVER ranges", () => {
  // smallvec 1.6.0 has two ranges; the 0.6 branch's fix is below it
  const ranges = [
    semver(
      { introduced: "0.6.3" },
      { fixed: "0.6.14" },
      { introduced: "1.0.0" },
      { fixed: "1.6.1" },
    ),
    semver({ introduced: "0" }, { fixed: "1.6.1" }),
    semver({ introduced: "0" }, { fixed: "1.6.0" }),
  ];
  assert.deepEqual(fixedVersionsOf("1.6.0", ranges), ["1.6.1"]);
  assert.deepEqual(
    fixedVersionsOf("4.17.20", [semver({ fixed: "4.18.0" }), semver({ fixed: "4.17.21" })]),
    ["4.17.21", "4.18.0"],
  );
  assert.deepEqual(fixedVersionsOf("1.0.0", [semver({ introduced: "0" })]), []);
});

test("ECOSYSTEM and unparseable versions are listed, not compared", () => {
  const ranges: VersionRange[] = [
    { type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "2.0.post1" }, { fixed: "0.1" }] },
    semver({ fixed: "not-a-version" }),
    semver({ fixed: "3.0.0" }),
  ];
  assert.deepEqual(fixedVersionsOf("1.0", ranges), ["3.0.0", "2.0.post1", "0.1", "not-a-version"]);
});

test("keepRanges drops GIT ranges, empty or oversized values, and caps events", () => {
  const many = Array.from({ length: MAX_EVENTS + 5 }, (_, i) => ({ fixed: `1.0.${i}` }));
  const kept = keepRanges([
    { type: "GIT", events: [{ fixed: "a".repeat(40) }] },
    { type: "SEMVER", events: [{ introduced: "0", fixed: "", limit: "9".repeat(101) }] },
    { type: "ECOSYSTEM", events: many },
  ]);
  assert.deepEqual(kept[0], { type: "SEMVER", events: [{ introduced: "0" }] });
  assert.equal(kept[1]?.events.length, MAX_EVENTS);
  assert.equal(kept.length, 2);
});

test("numbers past the safe-integer range compare by their digits", () => {
  const huge = "9007199254740993.0.0";
  assert.equal(compareOsvVersions(huge, "9007199254740992.0.0"), 1);
  assert.equal(compareOsvVersions("1.0.0-99999999999999999999", "1.0.0-99999999999999999998"), 1);
  const higher = "9007199254740994.0.0";
  assert.deepEqual(fixedVersionsOf("1.0.0", [semver({ fixed: higher }, { fixed: huge })]), [
    huge,
    higher,
  ]);
  assert.deepEqual(fixedVersionsOf(huge, [semver({ fixed: "1.0.0" })]), []);
});
