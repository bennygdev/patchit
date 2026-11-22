import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindingView } from "@patchit/core/api/findings";
import type { LaneStatus } from "@patchit/core/api/scans";
import { activeFilterCount, inTab, noFilters } from "../../lib/findings.ts";
import {
  canWaitForFix,
  expiryDateProblem,
  lapseText,
  tomorrowUtc,
  withoutProblems,
} from "./ignore-rules.ts";
import { failureNoteShown, laneText, shownLanes, unnamedText } from "./lanes.ts";
import { shownSkips } from "./skips.ts";

const status = (patch: Partial<LaneStatus>): LaneStatus => ({
  lane: "osv",
  scanner: "osv-scanner",
  version: "2.7.1",
  state: "done",
  findings: 0,
  partial: false,
  reason: null,
  error: null,
  notParsed: [],
  notParsedUnnamed: 0,
  startedAt: null,
  finishedAt: null,
  ...patch,
});

const source = (history: boolean) => ({
  kind: "local" as const,
  label: "repo",
  ref: null,
  commit: null,
  history,
});

test("a queued scan shows a Queued row for every lane it will run", () => {
  const rows = shownLanes({ status: "queued", lanes: [], source: source(false) });
  assert.deepEqual(
    rows.map((r) => [r.lane, r.status]),
    [
      ["osv", null],
      ["betterleaks", null],
      ["zizmor", null],
    ],
  );
  assert.equal(shownLanes({ status: "running", lanes: [], source: source(true) }).length, 4);
  assert.equal(laneText(null), "Queued");
});

test("history appears only when asked for; a scan that never ran its scanners has no rows", () => {
  const lanes = [
    status({ lane: "osv" }),
    status({ lane: "betterleaks-history", state: "not_checked", reason: "history not asked for" }),
  ];
  const done = shownLanes({ status: "done", lanes, source: source(false) });
  assert.deepEqual(
    done.map((r) => r.lane),
    ["osv"],
  );
  assert.deepEqual(shownLanes({ status: "failed", lanes: [], source: source(false) }), []);
});

test("a failed lane never reads as 0 findings", () => {
  const failed = status({
    state: "failed",
    findings: 0,
    error: { message: "timed out", action: "retry" },
  });
  const text = laneText(failed);
  assert.equal(text, "Failed: timed out");
  assert.doesNotMatch(text, /0 findings/);
  assert.equal(laneText(status({ findings: 0 })), "Done: 0 findings");
  assert.equal(
    laneText(status({ state: "not_checked", reason: "no lockfiles" })),
    "Not checked: no lockfiles",
  );
});

test("the failure note shows only beside a failed or unchecked lane, not a hidden one", () => {
  const rows = (lanes: LaneStatus[], history = false) =>
    shownLanes({ status: "done", lanes, source: source(history) });
  const hiddenHistory = status({ lane: "betterleaks-history", state: "not_checked" });
  assert.equal(failureNoteShown(rows([status({}), hiddenHistory])), false);
  assert.equal(failureNoteShown(rows([status({ state: "not_checked" })])), true);
  assert.equal(failureNoteShown(rows([status({ state: "failed" })])), true);
  assert.equal(
    failureNoteShown(shownLanes({ status: "running", lanes: [], source: source(false) })),
    false,
  );
});

test("default skips are never listed; others are, and unlisted ones are counted", () => {
  const git = { path: ".git", reason: "default_skip" as const };
  const link = { path: "docs/link", reason: "symlink" as const };
  assert.equal(shownSkips({ skipped: [git], skippedCount: 1 }), null);
  assert.deepEqual(shownSkips({ skipped: [git, link], skippedCount: 2 }), {
    paths: [link],
    unlisted: 0,
  });
  assert.deepEqual(shownSkips({ skipped: [git], skippedCount: 5 }), { paths: [], unlisted: 4 });
});

test("a partial lane says what it couldn't read", () => {
  assert.equal(
    laneText(status({ findings: 3, partial: true, notParsed: ["a/pnpm-lock.yaml"] })),
    "Partial: 3 findings. 1 file couldn't be read",
  );
  assert.equal(
    laneText(status({ findings: 1, partial: true })),
    "Partial: 1 finding. Some results may be missing",
  );
  const unnamed = status({ lane: "zizmor", findings: 2, partial: true, notParsedUnnamed: 2 });
  assert.equal(laneText(unnamed), "Partial: 2 findings. 2 files couldn't be read");
  assert.equal(
    unnamedText(2, "zizmor"),
    "2 more files couldn't be parsed; zizmor didn't say which.",
  );
});

test("an expiry date must be after today in UTC", () => {
  const now = new Date("2026-11-21T23:30:00.000Z");
  assert.equal(tomorrowUtc(now), "2026-11-22");
  assert.equal(expiryDateProblem("2026-11-22", now), null);
  assert.equal(expiryDateProblem("2026-11-21", now), "Pick a date after today.");
  assert.equal(expiryDateProblem("2025-01-01", now), "Pick a date after today.");
  assert.equal(expiryDateProblem("", now), "Pick a date.");
});

test("a changed field's error goes, and the others stay until their own field changes", () => {
  const problems = { expiry: "Pick a date.", comment: "Say why, in a sentence or two." };
  assert.deepEqual(withoutProblems(problems, ["expiry"]), { comment: problems.comment });
  assert.deepEqual(withoutProblems(problems, ["comment", "justification"]), {
    expiry: problems.expiry,
  });
  assert.equal(withoutProblems(problems, ["justification"]), problems);
});

test("until a fix is available: only packages with no fixed version", () => {
  const pkg = (fixAvailable: boolean) => ({
    package: {
      ecosystem: "npm",
      name: "a",
      version: "1.0.0",
      fixedVersions: [],
      fixAvailable,
      malicious: false,
    },
  });
  assert.equal(canWaitForFix([pkg(false), pkg(false)]), true);
  assert.equal(canWaitForFix([pkg(false), pkg(true)]), false);
  assert.equal(canWaitForFix([pkg(false), { package: null }]), false);
  assert.equal(canWaitForFix([]), false);
});

test("lapsed ignores say why", () => {
  assert.match(
    lapseText({ lapsedBecause: "ignore_expired", expiry: { kind: "date", date: "2026-11-20" } }) ??
      "",
    /^Ignore expired on 20 Nov 2026$/,
  );
  assert.equal(lapseText({ lapsedBecause: null, expiry: { kind: "none" } }), null);
});

test("the triage line's tier is one more filter, on the Open tab's rank order", () => {
  const open = (fingerprint: string, rank: number, tier: FindingView["tier"]) =>
    ({ fingerprint, rank, tier, lifecycle: "persisting", triage: "open" }) as FindingView;
  const findings = [open("b", 2, "other"), open("a", 1, "kev"), open("c", 3, "kev")];
  const kev = { ...noFilters, tier: "kev" as const };
  assert.deepEqual(
    inTab(findings, "open", kev).map((f) => f.fingerprint),
    ["a", "c"],
  );
  assert.equal(inTab(findings, "open", noFilters).length, 3);
  assert.deepEqual([activeFilterCount(kev), activeFilterCount(noFilters)], [1, 0]);
});
