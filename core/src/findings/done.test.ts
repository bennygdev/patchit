import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lookupOf,
  notObserved,
  pkg,
  secret,
  stored,
  TIMES,
} from "../../test/fixtures/findings/builders.ts";
import type { Lane, LaneState } from "../api/common.ts";
import { findingView } from "../api/findings.ts";
import {
  type DoneMark,
  markable,
  type PastScan,
  type ScanRun,
  withDoneMarks,
  withoutDoneMark,
} from "./done.ts";
import { readFindings } from "./evaluate.ts";
import type { StoredFinding } from "./schema.ts";
import { EMPTY_TRIAGE, triageFile } from "./triage.ts";
import { toFindingView } from "./view.ts";

const MARKED = "2026-11-02T12:00:00Z";
const LATER = TIMES.three;

const markOf = (f: StoredFinding, at = MARKED): DoneMark => ({
  fingerprint: f.fingerprint,
  ids: [...f.ids],
  markedAt: at,
});

const run = (startedAt: string, lanes: Partial<Record<Lane, LaneState>>): ScanRun => ({
  status: "done",
  startedAt,
  lanes: Object.entries(lanes).map(([lane, state]) => ({ lane: lane as Lane, state })),
});

function doneOn(f: StoredFinding, marks: DoneMark[], scan: ScanRun | null, past: PastScan[] = []) {
  const result = readFindings({
    past,
    findings: [f],
    previous: null,
    baseline: null,
    triage: { ...EMPTY_TRIAGE, doneMarks: marks },
    explanations: new Map(),
    lookup: lookupOf({}),
    now: new Date("2026-11-21T08:00:00Z"),
    run: scan,
  });
  const e = result.findings[0];
  assert.ok(e);
  assert.equal(findingView.safeParse(toFindingView(e)).success, true, "API view");
  return { done: e.done, tab: e.tab };
}

test("a mark waits until a scan started after it has checked the finding", () => {
  const f = stored(pkg(), { lastSeenAt: TIMES.two });
  assert.deepEqual(doneOn(f, [], run(LATER, { osv: "done" })).done, null);
  const waiting = { markedAt: MARKED, state: "waiting" };
  assert.deepEqual(doneOn(f, [markOf(f)], null).done, waiting);
  // The scan that was running when the user marked it read the code before the fix
  assert.deepEqual(doneOn(f, [markOf(f)], run(TIMES.two, { osv: "done" })).done, waiting);
  const failedScan = { ...run(LATER, { osv: "done" }), status: "failed" } as const;
  assert.deepEqual(doneOn(f, [markOf(f)], failedScan).done, waiting);
});

test("still found once a later scan's lane completed and reported it again", () => {
  const f = stored(pkg(), { lastSeenAt: LATER });
  const after = doneOn(f, [markOf(f)], run(LATER, { osv: "done", zizmor: "failed" }));
  assert.deepEqual(after, { done: { markedAt: MARKED, state: "still_found" }, tab: "open" });
});

test("a Not checked or Failed lane keeps the mark waiting, since it never looked", () => {
  const carried = stored(pkg(), { observed: false, notChecked: true, lastSeenAt: TIMES.two });
  for (const state of ["failed", "not_checked"] as const) {
    assert.equal(
      doneOn(carried, [markOf(carried)], run(LATER, { osv: state })).done?.state,
      "waiting",
    );
  }
  // Another scanner's lane finishing says nothing about this finding
  const s = stored(secret(), { lastSeenAt: LATER });
  assert.equal(doneOn(s, [markOf(s)], run(LATER, { zizmor: "done" })).done?.state, "waiting");
  assert.equal(
    doneOn(s, [markOf(s)], run(LATER, { betterleaks: "done" })).done?.state,
    "still_found",
  );
});

test("gone in a later scan: Fixed as before, the mark kept but not shown", () => {
  const gone = notObserved(pkg(), { lastSeenAt: TIMES.two });
  assert.deepEqual(doneOn(gone, [markOf(gone)], run(LATER, { osv: "done" })), {
    done: null,
    tab: "fixed",
  });
});

test("back after a Fixed period: the old mark no longer counts until it's marked again", () => {
  const back = stored(pkg(), { lifecycle: "reopened", lastSeenAt: LATER });
  const gone = notObserved(pkg(), { lastSeenAt: TIMES.two });
  const fixedScan: PastScan = { finishedAt: "2026-11-02T13:00:00Z", findings: [gone] };
  const thisScan: PastScan = { finishedAt: LATER, findings: [back] };
  const scan = run(LATER, { osv: "done" });
  assert.deepEqual(doneOn(back, [markOf(back)], scan, [thisScan, fixedScan]), {
    done: null,
    tab: "open",
  });
  // Marked again after it came back: a new mark, judged as usual
  const again = markOf(back, "2026-11-03T01:00:00Z");
  const past = [thisScan, fixedScan];
  assert.equal(doneOn(back, [markOf(back), again], null, past).done?.state, "waiting");
  // Gone in a scan that finished before the mark doesn't count: the mark came after it returned
  const early: PastScan = { finishedAt: TIMES.one, findings: [gone] };
  assert.equal(doneOn(back, [markOf(back)], scan, [early]).done?.state, "still_found");
});

test("only gone counts: carried or still found in later scans keeps the mark", () => {
  const f = stored(pkg(), { lastSeenAt: LATER });
  const carried = stored(pkg(), { observed: false, notChecked: true, lastSeenAt: TIMES.two });
  const later = (finding: StoredFinding): PastScan => ({ finishedAt: LATER, findings: [finding] });
  const scan = run(LATER, { osv: "done" });
  const past = [later(f), later(carried)];
  assert.equal(doneOn(f, [markOf(f)], scan, past).done?.state, "still_found");
  assert.equal(doneOn(f, [markOf(f)], null, past).done?.state, "waiting");
  // Another finding going to Fixed says nothing about this one
  const other = notObserved(pkg({ name: "other", recordIds: ["GHSA-oooo-oooo-oooo"] }));
  assert.equal(doneOn(f, [markOf(f)], scan, [later(other)]).done?.state, "still_found");
});

test("only open findings show a mark; ignored ones don't", () => {
  const f = stored(pkg());
  const ignored = readFindings({
    findings: [f],
    previous: null,
    baseline: null,
    triage: {
      ...EMPTY_TRIAGE,
      doneMarks: [markOf(f)],
      ignores: [
        {
          id: "6922167c-1684-4027-a04b-47208197df4d",
          fingerprint: f.fingerprint,
          ids: f.ids,
          reason: "no_time",
          justification: null,
          comment: null,
          expiry: { kind: "none" },
          createdAt: TIMES.one,
          fromAiSuggestion: false,
          tierAtIgnore: "other",
        },
      ],
    },
    explanations: new Map(),
    lookup: lookupOf({}),
    now: new Date("2026-11-21T08:00:00Z"),
  });
  assert.equal(ignored.findings[0]?.done, null);
});

test("a mark follows its finding when OSV merges a new record into its group (§3.3)", () => {
  const before = stored(pkg({ recordIds: ["GHSA-mmmm-mmmm-mmmm"], aliases: ["CVE-2026-1001"] }));
  const merged = pkg({ recordIds: ["GHSA-aaaa-aaaa-aaaa", "GHSA-mmmm-mmmm-mmmm"] });
  // No previousFingerprints, so only the rebuilt package fingerprint can match
  const after = stored(merged, { lastSeenAt: LATER });
  assert.notEqual(after.fingerprint, before.fingerprint);
  const shown = doneOn(after, [markOf(before)], run(LATER, { osv: "done" }));
  assert.equal(shown.done?.state, "still_found");
  const other = stored(pkg({ name: "other", recordIds: ["GHSA-mmmm-mmmm-mmmm"] }));
  assert.equal(doneOn(other, [markOf(before)], null).done, null);
});

test("the newest matching mark is shown", () => {
  const f = stored(pkg(), { lastSeenAt: TIMES.two });
  const marks = [markOf(f, TIMES.one), markOf(f, MARKED)];
  assert.equal(doneOn(f, marks, run(TIMES.two, { osv: "done" })).done?.markedAt, MARKED);
});

test("marking: open findings only, again replaces, unmarking matches by §3.3", () => {
  const open = stored(pkg());
  const gone = notObserved(pkg({ name: "gone" }));
  const table = new Map([
    [open.fingerprint, { finding: open, tab: "open" as const }],
    [gone.fingerprint, { finding: gone, tab: "fixed" as const }],
  ]);
  assert.deepEqual(markable([gone.fingerprint], table), {
    ok: false,
    notFound: [],
    notOpen: [gone.fingerprint],
  });
  assert.deepEqual(markable(["f".repeat(64)], table), {
    ok: false,
    notFound: ["f".repeat(64)],
    notOpen: [],
  });
  const ok = markable([open.fingerprint, open.fingerprint], table);
  assert.ok(ok.ok);
  assert.equal(ok.findings.length, 1);
  const now = new Date(LATER);
  const marks = withDoneMarks([markOf(open), markOf(gone)], ok.findings, now);
  assert.deepEqual(
    marks.map((m) => [m.fingerprint, m.markedAt]),
    [
      [gone.fingerprint, MARKED],
      [open.fingerprint, now.toISOString()],
    ],
  );
  assert.equal(withoutDoneMark(marks, "e".repeat(64), undefined), null);
  assert.deepEqual(withoutDoneMark(marks, open.fingerprint, open), [markOf(gone)]);
});

test("triage.json: schema 1 files read with no marks, schema 2 keeps them", () => {
  const v1 = { schema: 1, ignores: [], resolutions: [], dismissedSuggestions: [] };
  assert.deepEqual(triageFile.parse(v1), { ...v1, schema: 2, doneMarks: [] });
  const f = stored(pkg());
  const v2 = { ...EMPTY_TRIAGE, doneMarks: [markOf(f)] };
  assert.deepEqual(triageFile.parse(v2), v2);
  assert.equal(triageFile.safeParse({ ...v1, doneMarks: [] }).success, false);
  assert.equal(
    triageFile.safeParse({ ...v2, doneMarks: [{ ...markOf(f), ids: [] }] }).success,
    false,
  );
});
