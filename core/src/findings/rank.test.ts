import assert from "node:assert/strict";
import { test } from "node:test";
import { lookupOf, pkg, secret, workflow } from "../../test/fixtures/findings/builders.ts";
import type { ThreatLookup } from "../threat/lookup.ts";
import { assignRanks, compareRank, type Rankable } from "./rank.ts";
import type { ReportedFinding } from "./schema.ts";
import { availabilityOf, readThreat, tierOf } from "./tier.ts";

function rankable(f: ReportedFinding, lookup: ThreatLookup): Rankable {
  const threat = readThreat(f.ids, lookup);
  return { ...f, threat, tier: tierOf(f, threat) };
}

function order(findings: ReportedFinding[], lookup: ThreatLookup): string[] {
  return findings
    .map((f) => rankable(f, lookup))
    .sort(compareRank)
    .map((r) => r.fingerprint);
}

const threats = lookupOf({
  kev: { "CVE-2026-0001": { dateAdded: "2026-03-20", ransomware: false } },
  epss: { "CVE-2026-0001": 0.3, "CVE-2026-0002": 0.06, "CVE-2026-0003": 0.04 },
});

test("tiers come first: malicious, KEV, leaked secret, likely exploited, other", () => {
  const malicious = pkg({ recordIds: ["MAL-2026-1"], name: "evil" });
  const kev = pkg({ recordIds: ["GHSA-k"], aliases: ["CVE-2026-0001"], cvss: 9.8 });
  const leaked = secret({ tracked: "history" });
  const likely = pkg({ recordIds: ["GHSA-l"], aliases: ["CVE-2026-0002"], cvss: 10 });
  const other = pkg({ recordIds: ["GHSA-o"], aliases: ["CVE-2026-0003"], cvss: 10 });
  const untracked = secret({ tracked: "untracked", path: "notes.txt" });
  const tiers = [untracked, other, likely, leaked, kev, malicious].map(
    (f) => rankable(f, threats).tier,
  );
  assert.deepEqual(tiers, [
    "other",
    "other",
    "likely_exploited",
    "leaked_secret",
    "kev",
    "malicious",
  ]);
  assert.deepEqual(order([untracked, other, likely, leaked, kev, malicious], threats), [
    malicious.fingerprint,
    kev.fingerprint,
    leaked.fingerprint,
    likely.fingerprint,
    other.fingerprint,
    untracked.fingerprint,
  ]);
});

test("the EPSS line is inclusive at 5%", () => {
  const at = pkg({ recordIds: ["GHSA-a"], aliases: ["CVE-2026-0009"] });
  const lookup = lookupOf({ epss: { "CVE-2026-0009": 0.05 } });
  assert.equal(rankable(at, lookup).tier, "likely_exploited");
});

test("tiers 1 to 4: EPSS first, then severity, with unknowns last", () => {
  const lookup = lookupOf({
    kev: {
      "CVE-2026-1001": { dateAdded: "2026-01-01", ransomware: false },
      "CVE-2026-1002": { dateAdded: "2026-01-01", ransomware: false },
      "CVE-2026-1003": { dateAdded: "2026-01-01", ransomware: false },
      "CVE-2026-1004": { dateAdded: "2026-01-01", ransomware: false },
    },
    epss: { "CVE-2026-1001": 0.1, "CVE-2026-1002": 0.5, "CVE-2026-1004": 0.5 },
  });
  const lowEpss = pkg({ recordIds: ["GHSA-1"], aliases: ["CVE-2026-1001"], cvss: 9.9 });
  const highEpss = pkg({ recordIds: ["GHSA-2"], aliases: ["CVE-2026-1002"], cvss: 2.0 });
  const noEpss = pkg({ recordIds: ["GHSA-3"], aliases: ["CVE-2026-1003"], cvss: 10 });
  const highEpssNoScore = pkg({ recordIds: ["GHSA-4"], aliases: ["CVE-2026-1004"], cvss: null });
  assert.deepEqual(order([noEpss, lowEpss, highEpssNoScore, highEpss], lookup), [
    highEpss.fingerprint,
    highEpssNoScore.fingerprint,
    lowEpss.fingerprint,
    noEpss.fingerprint,
  ]);
});

test("tier 5: severity first, then EPSS", () => {
  const lookup = lookupOf({
    epss: { "CVE-2026-1001": 0.01, "CVE-2026-1002": 0.04, "CVE-2026-1003": 0.02 },
  });
  const severe = pkg({ recordIds: ["GHSA-1"], aliases: ["CVE-2026-1001"], cvss: 9.0 });
  const likelier = pkg({ recordIds: ["GHSA-2"], aliases: ["CVE-2026-1002"], cvss: 5.0 });
  const tie = pkg({ recordIds: ["GHSA-3"], aliases: ["CVE-2026-1003"], cvss: 5.0 });
  const unknown = pkg({ recordIds: ["GHSA-4"], aliases: ["CVE-2026-1002"], cvss: null });
  assert.deepEqual(order([unknown, tie, likelier, severe], lookup), [
    severe.fingerprint,
    likelier.fingerprint,
    tie.fingerprint,
    unknown.fingerprint,
  ]);
});

test("then fix available, then kind, then fingerprint", () => {
  const none = lookupOf({});
  const noFix = pkg({ recordIds: ["GHSA-1"], cvss: 1.0 });
  const fixed = pkg({ recordIds: ["GHSA-2"], cvss: 1.0, fixedVersions: ["1.0.1"] });
  const untracked = secret({ tracked: "untracked" });
  const low = workflow({ severity: "low" });
  assert.deepEqual(order([low, noFix, untracked, fixed], none), [
    fixed.fingerprint,
    untracked.fingerprint,
    low.fingerprint,
    noFix.fingerprint,
  ]);
  const twins = [
    pkg({ name: "b", cvss: 3 }),
    pkg({ name: "a", cvss: 3 }),
    pkg({ name: "c", cvss: 3 }),
  ];
  const sorted = twins.map((t) => t.fingerprint).sort();
  assert.deepEqual(order(twins, none), sorted);
  assert.deepEqual(order([...twins].reverse(), none), sorted);
});

test("without threat data, KEV and EPSS tiers fall away and the other keys rank", () => {
  const offline = lookupOf(null);
  assert.deepEqual(availabilityOf(offline), { kev: false, epss: false });
  assert.deepEqual(availabilityOf(null), { kev: false, epss: false });
  const kev = pkg({ recordIds: ["GHSA-k"], aliases: ["CVE-2026-0001"], cvss: 5 });
  const severe = pkg({ recordIds: ["GHSA-s"], cvss: 9 });
  const leaked = secret();
  assert.equal(rankable(kev, offline).tier, "other");
  assert.equal(rankable(kev, threats).tier, "kev");
  assert.deepEqual(order([kev, severe, leaked], offline), [
    leaked.fingerprint,
    severe.fingerprint,
    kev.fingerprint,
  ]);
});

test("ranks are 1-based positions", () => {
  const a = rankable(pkg({ name: "a", cvss: 9 }), threats);
  const b = rankable(pkg({ name: "b", cvss: 3 }), threats);
  const ranks = assignRanks([b, a]);
  assert.equal(ranks.get(a.fingerprint), 1);
  assert.equal(ranks.get(b.fingerprint), 2);
});
