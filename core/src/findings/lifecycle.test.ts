import assert from "node:assert/strict";
import { test } from "node:test";
import {
  notObserved,
  pkg,
  SCANS,
  secret,
  stored,
  TIMES,
  workflow,
} from "../../test/fixtures/findings/builders.ts";
import { applyLifecycle, type LaneStates, mergeReported } from "./lifecycle.ts";
import { type StoredFinding, storedFinding } from "./schema.ts";
import { NO_THREAT, tierOf } from "./tier.ts";

const allDone: LaneStates = { osv: "done", betterleaks: "done", zizmor: "done" };
const scan = { scanId: SCANS.two, seenAt: TIMES.two };

function byFingerprint(findings: StoredFinding[], fp: string): StoredFinding {
  const found = findings.find((f) => f.fingerprint === fp);
  assert.ok(found, "finding missing");
  assert.equal(storedFinding.safeParse(found).success, true, "stored shape");
  return found;
}

test("first scan: everything is new, first and last seen now", () => {
  const a = pkg();
  const [out] = applyLifecycle({ scan, reported: [a], previous: null, lanes: allDone });
  assert.equal(out?.lifecycle, "new");
  assert.equal(out?.observed, true);
  assert.equal(out?.firstSeenScanId, SCANS.two);
  assert.equal(out?.lastSeenAt, TIMES.two);
});

test("seen in the previous scan: persisting, first seen kept", () => {
  const a = pkg();
  const out = applyLifecycle({ scan, reported: [a], previous: [stored(a)], lanes: allDone });
  const f = byFingerprint(out, a.fingerprint);
  assert.equal(f.lifecycle, "persisting");
  assert.equal(f.firstSeenScanId, SCANS.one);
  assert.equal(f.lastSeenScanId, SCANS.two);
});

test("carried in the previous scan counts as seen", () => {
  const a = pkg();
  const carried = stored(a, { observed: false, notChecked: true, lifecycle: "new" });
  const out = applyLifecycle({ scan, reported: [a], previous: [carried], lanes: allDone });
  assert.equal(byFingerprint(out, a.fingerprint).lifecycle, "persisting");
});

test("not observed before, seen again: reopened", () => {
  const a = pkg();
  const out = applyLifecycle({ scan, reported: [a], previous: [notObserved(a)], lanes: allDone });
  assert.equal(byFingerprint(out, a.fingerprint).lifecycle, "reopened");
  // A not-observed finding that was only carried is still not observed
  const carriedGone = notObserved(a, { notChecked: true });
  const again = applyLifecycle({ scan, reported: [a], previous: [carriedGone], lanes: allDone });
  assert.equal(byFingerprint(again, a.fingerprint).lifecycle, "reopened");
});

test("gone while every lane that reported it finished: not observed, kept", () => {
  const a = pkg();
  const out = applyLifecycle({ scan, reported: [], previous: [stored(a)], lanes: allDone });
  const f = byFingerprint(out, a.fingerprint);
  assert.equal(f.lifecycle, "not_observed");
  assert.equal(f.observed, false);
  assert.equal(f.notChecked, false);
  assert.equal(f.lastSeenScanId, SCANS.one);
  // And it stays in every later scan file
  const later = applyLifecycle({
    scan: { scanId: SCANS.three, seenAt: TIMES.three },
    reported: [],
    previous: out,
    lanes: allDone,
  });
  assert.equal(byFingerprint(later, a.fingerprint).lifecycle, "not_observed");
});

test("a failed or missing lane carries its findings forward, lifecycle unchanged", () => {
  const a = pkg();
  const s = secret({ lanes: ["betterleaks-history"], tracked: "history" });
  const w = workflow();
  const previous = [
    stored(a, { lifecycle: "new" }),
    stored(s),
    stored(w, { lifecycle: "reopened" }),
  ];
  // osv failed, history wasn't asked for this time, zizmor finished
  const lanes: LaneStates = { osv: "failed", betterleaks: "done", zizmor: "done" };
  const out = applyLifecycle({ scan, reported: [], previous, lanes });
  const fa = byFingerprint(out, a.fingerprint);
  assert.deepEqual([fa.lifecycle, fa.observed, fa.notChecked], ["new", false, true]);
  const fs = byFingerprint(out, s.fingerprint);
  assert.deepEqual([fs.lifecycle, fs.observed, fs.notChecked], ["persisting", false, true]);
  assert.equal(byFingerprint(out, w.fingerprint).lifecycle, "not_observed");
  for (const state of ["not_checked", "running", "queued"] as const) {
    const again = applyLifecycle({ scan, reported: [], previous, lanes: { ...lanes, osv: state } });
    assert.equal(byFingerprint(again, a.fingerprint).notChecked, true, state);
  }
});

test("a finding from two lanes needs both to finish before it's not observed", () => {
  const s = secret({ lanes: ["betterleaks", "betterleaks-history"] });
  const lanes: LaneStates = { ...allDone, "betterleaks-history": "not_checked" };
  const out = applyLifecycle({ scan, reported: [], previous: [stored(s)], lanes });
  assert.equal(byFingerprint(out, s.fingerprint).notChecked, true);
});

test("OSV adding a record to a group keeps the finding's history", () => {
  const before = pkg({ recordIds: ["GHSA-mmmm"], aliases: ["CVE-2026-0005"] });
  const after = pkg({ recordIds: ["GHSA-mmmm", "GHSA-aaaa"], aliases: ["CVE-2026-0005"] });
  const out = applyLifecycle({
    scan,
    reported: [after],
    previous: [stored(before)],
    lanes: allDone,
  });
  assert.equal(out.length, 1, "the old fingerprint isn't left behind as not observed");
  const f = byFingerprint(out, after.fingerprint);
  assert.equal(f.lifecycle, "persisting");
  assert.deepEqual(f.previousFingerprints, [before.fingerprint]);
  assert.equal(f.firstSeenScanId, SCANS.one);
});

test("two groups merging into one keep both histories and the earliest first-seen", () => {
  const g1 = pkg({ recordIds: ["GHSA-b"], aliases: ["CVE-2026-0001"] });
  const g2 = pkg({ recordIds: ["GHSA-c"], aliases: ["CVE-2026-0002"] });
  const merged = pkg({
    recordIds: ["GHSA-b", "GHSA-c"],
    aliases: ["CVE-2026-0001", "CVE-2026-0002"],
  });
  const previous = [
    stored(g1, { firstSeenAt: TIMES.one, firstSeenScanId: SCANS.one }),
    stored(g2, { firstSeenAt: "2026-10-01T00:00:00.000Z", firstSeenScanId: SCANS.four }),
  ];
  const out = applyLifecycle({ scan, reported: [merged], previous, lanes: allDone });
  assert.equal(out.length, 1);
  const f = byFingerprint(out, merged.fingerprint);
  assert.equal(f.firstSeenScanId, SCANS.four);
  assert.deepEqual(f.previousFingerprints, [g2.fingerprint]);
});

test("merges one secret from both Betterleaks lanes: tracked from the tree, commits from history", () => {
  const tree = secret({ lanes: ["betterleaks"], tracked: "tracked", line: 3 });
  const oldCommit = "1111111111111111111111111111111111111111";
  const newCommit = "2222222222222222222222222222222222222222";
  const h1 = secret({
    lanes: ["betterleaks-history"],
    tracked: "history",
    commits: [oldCommit],
    line: 9,
  });
  const h2 = secret({
    lanes: ["betterleaks-history"],
    tracked: "history",
    commits: [newCommit],
    line: 7,
  });
  const dates = new Map([
    [oldCommit, "2026-01-01T00:00:00Z"],
    [newCommit, "2026-06-01T00:00:00Z"],
  ]);
  const [both] = mergeReported([h1, tree, h2], dates);
  assert.deepEqual(both?.lanes, ["betterleaks", "betterleaks-history"]);
  assert.equal(both?.secret?.tracked, "tracked");
  assert.equal(both?.location.line, 3);
  assert.deepEqual(both?.secret?.commits, [oldCommit, newCommit]);
  // History only: the newest commit's location
  const [history] = mergeReported([h1, h2], dates);
  assert.equal(history?.location.line, 7);
  assert.deepEqual(history?.lanes, ["betterleaks-history"]);
});

test("an untracked file's secret that history found in a commit ranks as leaked", () => {
  const commit = "3333333333333333333333333333333333333333";
  const tree = secret({ lanes: ["betterleaks"], tracked: "untracked", path: ".env", line: 1 });
  const history = secret({
    lanes: ["betterleaks-history"],
    tracked: "history",
    commits: [commit],
    path: ".env",
    line: 1,
  });
  const [merged] = mergeReported([tree, history]);
  assert.equal(merged?.secret?.tracked, "untracked");
  assert.equal(merged?.severity.score, 7);
  assert.ok(merged !== undefined);
  if (merged === undefined) return;
  assert.equal(tierOf(merged, NO_THREAT), "leaked_secret");
  const [alone] = mergeReported([tree]);
  assert.ok(alone !== undefined);
  if (alone === undefined) return;
  assert.equal(alone.severity.score, 1);
  assert.equal(tierOf(alone, NO_THREAT), "other");
});
