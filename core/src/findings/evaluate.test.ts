import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lookupOf,
  notObserved,
  pkg,
  secret,
  stored,
  TIMES,
  workflow,
} from "../../test/fixtures/findings/builders.ts";
import { findingView } from "../api/findings.ts";
import { type EvaluatedFinding, type ReadInput, readFindings } from "./evaluate.ts";
import type { StoredIgnore } from "./ignores.ts";
import type { StoredFinding } from "./schema.ts";
import { EMPTY_TRIAGE, type TriageFile } from "./triage.ts";
import { toFindingView } from "./view.ts";

const NOW = new Date("2026-11-21T08:00:00Z");
const IGNORE_ID = "6922167c-1684-4027-a04b-47208197df4d";
const HASH = "a".repeat(64);

function read(findings: StoredFinding[], o: Partial<ReadInput> = {}) {
  return readFindings({
    findings,
    previous: null,
    baseline: null,
    triage: EMPTY_TRIAGE,
    explanations: new Map(),
    lookup: lookupOf({}),
    now: NOW,
    ...o,
  });
}

function one(result: ReturnType<typeof read>, f: { fingerprint: string }): EvaluatedFinding {
  const found = result.findings.find((e) => e.finding.fingerprint === f.fingerprint);
  assert.ok(found, "finding missing");
  assert.equal(findingView.safeParse(toFindingView(found)).success, true, "API view");
  return found;
}

function ignoreOf(f: StoredFinding, o: Partial<StoredIgnore> = {}): StoredIgnore {
  return {
    id: IGNORE_ID,
    fingerprint: f.fingerprint,
    ids: f.ids,
    reason: "no_time",
    justification: null,
    comment: null,
    expiry: { kind: "none" },
    createdAt: "2026-11-01T00:00:00Z",
    fromAiSuggestion: false,
    tierAtIgnore: "other",
    ...o,
  };
}

const triage = (o: Partial<TriageFile>): TriageFile => ({ ...EMPTY_TRIAGE, ...o });

test("each reopen reason at read time", () => {
  const seen = stored(pkg({ name: "seen" }), { lifecycle: "reopened" });
  const dated = stored(pkg({ name: "dated" }));
  const fixed = stored(pkg({ name: "fixed", fixedVersions: ["2.0.0"] }));
  const rose = stored(pkg({ name: "rose", aliases: ["CVE-2026-3001"] }));
  const result = read([seen, dated, fixed, rose], {
    lookup: lookupOf({ kev: { "CVE-2026-3001": { dateAdded: "2026-11-19", ransomware: false } } }),
    triage: triage({
      ignores: [
        ignoreOf(dated, { expiry: { kind: "date", date: "2026-11-20" } }),
        ignoreOf(fixed, { expiry: { kind: "fix_available" } }),
        ignoreOf(rose, { tierAtIgnore: "other" }),
      ],
    }),
  });
  const reasons = [seen, dated, fixed, rose].map((f) => {
    const e = one(result, f);
    return [e.lifecycle, e.reopenReason, e.tab];
  });
  assert.deepEqual(reasons, [
    ["reopened", "seen_again", "open"],
    ["reopened", "ignore_expired", "open"],
    ["reopened", "fix_available", "open"],
    ["reopened", "tier_rose", "open"],
  ]);
  assert.equal(one(result, rose).ignore?.lapsedBecause, "tier_rose");
});

test("resolved: not observed and marked resolved after it was last seen", () => {
  const gone = notObserved(pkg({ name: "gone" }), { lastSeenAt: TIMES.two });
  const resolution = (at: string) => ({
    fingerprint: gone.fingerprint,
    ids: gone.ids,
    resolvedAt: at,
  });
  const after = read([gone], {
    triage: triage({ resolutions: [resolution("2026-11-03T00:00:00Z")] }),
  });
  assert.equal(one(after, gone).lifecycle, "resolved");
  assert.equal(one(after, gone).tab, "fixed");
  const before = read([gone], { triage: triage({ resolutions: [resolution(TIMES.one)] }) });
  assert.equal(one(before, gone).lifecycle, "not_observed");
});

test("tabs: Fixed, then Suppressed, then Ignored, then Open", () => {
  const goneIgnored = notObserved(pkg({ name: "gone" }));
  const goneSuppressed = notObserved(secret({ path: "a.ts" }), {});
  goneSuppressed.suppressedInCode = { marker: "gitleaks:allow", path: "a.ts", line: 3 };
  const suppressedIgnored = stored(workflow());
  suppressedIgnored.suppressedInCode = {
    marker: "zizmor: ignore[template-injection]",
    path: ".github/workflows/ci.yml",
    line: 10,
  };
  const ignored = stored(pkg({ name: "ignored" }));
  const open = stored(pkg({ name: "open" }));
  const result = read([open, ignored, suppressedIgnored, goneSuppressed, goneIgnored], {
    triage: triage({
      ignores: [ignoreOf(goneIgnored), ignoreOf(suppressedIgnored), ignoreOf(ignored)],
    }),
  });
  assert.deepEqual(
    [goneIgnored, goneSuppressed, suppressedIgnored, ignored, open].map((f) => one(result, f).tab),
    ["fixed", "fixed", "suppressed", "ignored", "open"],
  );
  assert.equal(one(result, suppressedIgnored).triage, "suppressed");
  assert.deepEqual(result.counts, {
    open: 1,
    ignored: 1,
    suppressed: 1,
    fixed: 2,
    provisionallyIgnored: 0,
  });
  assert.deepEqual(
    result.findings.map((e) => e.tab),
    ["open", "ignored", "suppressed", "fixed", "fixed"],
  );
});

test("ranks only open findings; units hold open findings and rank by their best", () => {
  const lock = stored(pkg({ name: "lib", path: "package-lock.json", cvss: 5 }));
  const nested = stored(pkg({ name: "lib", path: "web/package-lock.json", cvss: 9 }));
  const ignored = stored(pkg({ name: "lib", path: "api/package-lock.json", cvss: 10 }));
  const suppressed = stored(secret({ path: "src/a.ts" }));
  suppressed.suppressedInCode = { marker: "betterleaks:allow", path: "src/a.ts", line: 3 };
  const sameFile = stored(workflow({ path: "src/a.ts" }));
  const gone = notObserved(pkg({ name: "gone" }));
  const result = read([lock, nested, ignored, suppressed, sameFile, gone], {
    triage: triage({ ignores: [ignoreOf(ignored)] }),
  });
  assert.deepEqual(
    [nested, lock, sameFile, ignored, suppressed, gone].map((f) => one(result, f).rank),
    [1, 3, 2, null, null, null],
  );
  assert.deepEqual(
    result.units.map((u) => [u.key, u.rank, u.fingerprints]),
    [
      ["package:npm:lib@1.0.0", 1, [nested.fingerprint, lock.fingerprint]],
      ["file:src/a.ts", 2, [sameFile.fingerprint]],
    ],
  );
  assert.equal(result.units[0]?.title, "Upgrade lib 1.0.0 in npm");
  assert.equal(
    one(result, ignored).unitId,
    result.units[0]?.unitId,
    "every finding names its unit",
  );
});

test("since last scan and since baseline", () => {
  const fresh = stored(pkg({ name: "fresh" }), { lifecycle: "new" });
  const back = stored(pkg({ name: "back" }), { lifecycle: "reopened" });
  const old = stored(pkg({ name: "old" }));
  const carried = stored(pkg({ name: "carried" }), {
    lifecycle: "new",
    observed: false,
    notChecked: true,
  });
  const result = read([fresh, back, old, carried], { baseline: [old, notObserved(back)] });
  const flags = [fresh, back, old, carried].map((f) => {
    const e = one(result, f);
    return [e.newSinceLast, e.newSinceBaseline];
  });
  assert.deepEqual(flags, [
    [true, true],
    [true, true],
    [false, false],
    [false, true],
  ]);
  assert.equal(result.summary.newSinceLast, 2);
});

test("rank-change notes compare with the previous scan, else with this one", () => {
  const cve = "CVE-2026-4001";
  const f = pkg({ aliases: [cve] });
  const atScan = {
    kev: null,
    epss: { probability: 0.02, percentile: 0.5, scoreDate: "2026-11-19" },
  };
  const now = lookupOf({ epss: { [cve]: 0.41 } });
  const current = stored({ ...f, threatAtScan: { kev: null, epss: null } });
  const prev = stored({ ...f, threatAtScan: atScan });
  const withPrev = read([current], { lookup: now, previous: [prev] });
  assert.equal(one(withPrev, current).rankChange?.text, "Rank changed: EPSS 2% → 41%");
  const onlyScan = read([stored({ ...f, threatAtScan: atScan })], { lookup: now });
  assert.equal(one(onlyScan, current).rankChange?.text, "Rank changed: EPSS 2% → 41%");
  assert.equal(one(read([current], { lookup: lookupOf(null) }), current).rankChange, null);
  assert.deepEqual(read([current], { lookup: null }).threatAvailable, { kev: false, epss: false });
});

test("an AI false-positive call is a label on an open finding until dismissed", () => {
  const f = stored(pkg());
  const unit = one(read([f]), f).unitId;
  const explanation = {
    state: "current" as const,
    inputHash: HASH,
    findings: [
      { fingerprint: f.fingerprint, likelyFalsePositive: true, reason: "Test fixture only" },
    ],
  };
  const explanations = new Map([[unit, explanation]]);
  const labelled = read([f], { explanations });
  assert.deepEqual(one(labelled, f).aiSuggestion, {
    kind: "false_positive",
    reason: "Test fixture only",
  });
  assert.equal(one(labelled, f).tab, "open");
  assert.equal(one(labelled, f).rank, 1);
  assert.equal(labelled.counts.provisionallyIgnored, 1);
  const dismissed = triage({
    dismissedSuggestions: [{ fingerprint: f.fingerprint, inputHash: HASH, at: TIMES.two }],
  });
  assert.equal(one(read([f], { explanations, triage: dismissed }), f).aiSuggestion, null);
  const regenerated = new Map([[unit, { ...explanation, inputHash: "b".repeat(64) }]]);
  assert.notEqual(
    one(read([f], { explanations: regenerated, triage: dismissed }), f).aiSuggestion,
    null,
  );
  const stale = new Map([[unit, { ...explanation, state: "stale" as const }]]);
  assert.equal(one(read([f], { explanations: stale }), f).aiSuggestion, null);
  const ignoredNow = read([f], { explanations, triage: triage({ ignores: [ignoreOf(f)] }) });
  assert.equal(one(ignoredNow, f).aiSuggestion, null);
});

test("summary counts cover open findings only, per tier as they rank now", () => {
  const mal = stored(pkg({ recordIds: ["MAL-2026-1"], name: "evil" }));
  const kev = stored(pkg({ aliases: ["CVE-2026-5001"], name: "kev" }));
  const kevIgnored = stored(pkg({ aliases: ["CVE-2026-5001"], name: "kev2" }));
  const likely = stored(pkg({ aliases: ["CVE-2026-5002"], name: "likely" }));
  const leak = stored(secret({ path: "src/a.ts" }));
  const plain = stored(workflow({}));
  const result = read([mal, kev, kevIgnored, likely, leak, plain], {
    lookup: lookupOf({
      kev: { "CVE-2026-5001": { dateAdded: "2026-11-01", ransomware: false } },
      epss: { "CVE-2026-5002": 0.41 },
    }),
    triage: triage({ ignores: [ignoreOf(kevIgnored, { tierAtIgnore: "kev" })] }),
  });
  assert.deepEqual(result.summary, {
    open: 5,
    newSinceLast: 0,
    malicious: 1,
    kev: 1,
    tiers: { malicious: 1, kev: 1, leaked_secret: 1, likely_exploited: 1, other: 1 },
  });
});
