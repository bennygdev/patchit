import assert from "node:assert/strict";
import { test } from "node:test";
import { lookupOf, pkg, secret, workflow } from "../../test/fixtures/findings/builders.ts";
import type { ThreatLookup } from "../threat/lookup.ts";
import { bareVersion, clip, ordinal, percent } from "./format.ts";
import { type RankSide, rankChangeNote } from "./rank-change.ts";
import type { ReportedFinding } from "./schema.ts";
import { secretSeverity } from "./severity.ts";
import { readThreat, tierOf } from "./tier.ts";
import { whyThisRank } from "./why.ts";

function why(f: ReportedFinding, lookup: ThreatLookup) {
  const threat = readThreat(f.ids, lookup);
  return whyThisRank({ ...f, threat, tier: tierOf(f, threat) });
}

const lookup = lookupOf({
  kev: { "CVE-2026-2001": { dateAdded: "2026-03-20", ransomware: true } },
  epss: { "CVE-2026-2001": 0.412, "CVE-2026-2002": 0.004 },
});

test("one reason per signal, in key order", () => {
  const kev = pkg({ aliases: ["CVE-2026-2001"], cvss: 9.8, fixedVersions: ["4.17.21"] });
  assert.deepEqual(why(kev, lookup), [
    {
      signal: "tier",
      text: "Known exploited: in CISA KEV since 2026-03-20, used in ransomware campaigns",
    },
    { signal: "epss", text: "EPSS 41% (91st percentile), scores of 2026-11-20" },
    { signal: "severity", text: "CVSS 9.8 (Critical)" },
    { signal: "fix", text: "Fixed in 4.17.21" },
  ]);
});

test("tier 5 lists severity before EPSS and has no tier reason", () => {
  const other = pkg({ aliases: ["CVE-2026-2002"], cvss: 5.3 });
  assert.deepEqual(
    why(other, lookup).map((r) => r.signal),
    ["severity", "epss", "fix"],
  );
  assert.equal(why(other, lookup)[1]?.text, "EPSS 0.4% (50th percentile), scores of 2026-11-20");
  assert.equal(why(other, lookup)[2]?.text, "No fixed version yet");
});

test("malicious packages, secrets and workflows say where their numbers come from", () => {
  const mal = why(pkg({ recordIds: ["MAL-2026-1873"] }), lookup);
  assert.deepEqual(mal, [
    { signal: "tier", text: "Malicious package: OSV record MAL-2026-1873" },
    {
      signal: "severity",
      text: "Severity 10.0 (Critical), set by patchit for malicious packages",
    },
    { signal: "fix", text: "Fix: remove the package" },
  ]);
  assert.deepEqual(why(secret(), lookup), [
    { signal: "tier", text: "Leaked secret in a tracked file" },
    { signal: "severity", text: "Severity 9.0 (Critical), set by patchit for tracked secrets" },
    { signal: "fix", text: "Fix: rotate, then remove" },
  ]);
  const committed = secret({ tracked: "untracked", commits: ["a".repeat(40)] });
  const withSeverity: ReportedFinding = { ...committed, severity: secretSeverity("history") };
  assert.deepEqual(
    why(withSeverity, lookup).map((r) => r.text),
    [
      "Leaked secret in git history",
      "Severity 7.0 (High), set by patchit for secrets in git history",
      "Fix: rotate, then remove",
    ],
  );
  assert.equal(
    why(workflow({ severity: "medium" }), lookup)[0]?.text,
    "zizmor severity Medium (4.0)",
  );
  assert.equal(
    why(workflow({ severity: "informational" }), lookup)[0]?.text,
    "zizmor severity Informational (0.0)",
  );
});

test("formats percentages and ordinals", () => {
  assert.deepEqual([0.412, 0.09, 0.004, 0.0002, 0].map(percent), [
    "41%",
    "9%",
    "0.4%",
    "<0.1%",
    "0%",
  ]);
  // Rounded down: a score under the 5% line never reads as 5%, and float error never costs a point
  assert.deepEqual([0.04581, 0.05, 0.29, 0.0099, 0.0287].map(percent), [
    "4%",
    "5%",
    "29%",
    "0.9%",
    "2%",
  ]);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 92, 97, 100].map(ordinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "92nd",
    "97th",
    "100th",
  ]);
});

const both = { kev: true, epss: true };
const side = (tier: RankSide["tier"], epss: number | null, kevDate?: string): RankSide => ({
  tier,
  threat: {
    kev: kevDate === undefined ? null : { dateAdded: kevDate, ransomware: false },
    epss: epss === null ? null : { probability: epss, percentile: 0.5, scoreDate: "2026-11-20" },
  },
});

test("rank-change notes: a tier move or an EPSS move of 5 points or more", () => {
  assert.equal(rankChangeNote(side("other", 0.02), side("other", 0.06), both), null);
  assert.equal(
    rankChangeNote(side("other", 0.01), side("other", 0.06), both)?.text,
    "Rank changed: EPSS 1% → 6%",
  );
  assert.equal(
    rankChangeNote(side("likely_exploited", 0.38), side("kev", 0.41, "2026-11-19"), both)?.text,
    "Rank changed: added to KEV on 2026-11-19",
  );
  const rose = rankChangeNote(side("other", 0.02), side("likely_exploited", 0.41), both);
  assert.equal(rose?.text, "Rank changed: EPSS 2% → 41%");
  assert.deepEqual(rose?.from, { tier: "other", epss: 0.02 });
  assert.deepEqual(rose?.to, { tier: "likely_exploited", epss: 0.41 });
  assert.equal(
    rankChangeNote(side("other", 0.03), side("likely_exploited", 0.05), both)?.text,
    "Rank changed: EPSS 3% → 5%",
  );
  assert.equal(
    rankChangeNote(side("kev", 0.1, "2026-01-01"), side("other", null), both)?.text,
    "Rank changed: removed from KEV; EPSS 10% → none",
  );
});

test("no rank-change notes without current threat data", () => {
  const moved = [side("other", 0.01), side("kev", 0.9, "2026-11-19")] as const;
  assert.equal(rankChangeNote(...moved, { kev: false, epss: false }), null);
  assert.equal(rankChangeNote(...moved, { kev: true, epss: false }), null);
});

test("clip fits zod's UTF-16 count and never splits a character", () => {
  assert.equal(clip("short", 10), "short");
  const emoji = String.fromCodePoint(0x1f600).repeat(150);
  const cut = clip(emoji, 200);
  assert.ok(cut.length <= 200 && cut.endsWith("…"));
  assert.ok(cut.slice(0, -1).isWellFormed());
  assert.equal(clip("abcdef", 4), "abc…");
});

test("a scanner version drops the release tag's v and nothing else", () => {
  assert.deepEqual(["v2.7.1", "2.7.1", "v1.32.0", "vendor-1", "v"].map(bareVersion), [
    "2.7.1",
    "2.7.1",
    "1.32.0",
    "vendor-1",
    "v",
  ]);
});
