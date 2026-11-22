import { z } from "zod";
import { fingerprint, isoTime, type Lane, type LaneState, type ScanStatus } from "../api/common.ts";
import type { DoneView } from "../api/findings.ts";
import { matchesRecord } from "./match.ts";
import { ADVISORY_ID_MAX, type StoredFinding } from "./schema.ts";
import type { Tab } from "./tabs.ts";
import { timeOf } from "./time.ts";

// DESIGN.md §12.3: a "Mark done" kept like a resolution, matched by the one rule in match.ts
export const doneMark = z.strictObject({
  fingerprint,
  ids: z.array(z.string().min(1).max(ADVISORY_ID_MAX)).min(1),
  markedAt: isoTime,
});
export type DoneMark = z.infer<typeof doneMark>;

export type ScanRun = {
  status: ScanStatus;
  startedAt: string;
  lanes: readonly { lane: Lane; state: LaneState }[];
};

// A finished scan of the repository, up to the one being read, with when it finished
export type PastScan = { finishedAt: string; findings: readonly StoredFinding[] };

function newestMark(f: StoredFinding, marks: readonly DoneMark[]): DoneMark | null {
  let newest: DoneMark | null = null;
  for (const m of marks) {
    if (!matchesRecord(f, m)) continue;
    if (newest === null || timeOf(m.markedAt) > timeOf(newest.markedAt)) newest = m;
  }
  return newest;
}

// Started after the mark, so it read the code as it is now, and one of its lanes finished
function checkedSince(f: StoredFinding, run: ScanRun | null, markedAt: string): boolean {
  if (run === null || run.status !== "done") return false;
  if (timeOf(run.startedAt) <= timeOf(markedAt)) return false;
  return f.lanes.some((lane) => run.lanes.some((l) => l.lane === lane && l.state === "done"));
}

// DESIGN.md §3.7: a finding that went to Fixed after the mark and came back starts fresh
function fixedSince(mark: DoneMark, past: readonly PastScan[]): boolean {
  const markedAt = timeOf(mark.markedAt);
  return past.some(
    (scan) =>
      timeOf(scan.finishedAt) > markedAt &&
      scan.findings.some((g) => g.lifecycle === "not_observed" && matchesRecord(g, mark)),
  );
}

// DESIGN.md §3.7: derived at read time; a scan that no longer finds it moves it to Fixed instead
export function doneOf(
  f: StoredFinding,
  tab: Tab,
  marks: readonly DoneMark[],
  run: ScanRun | null,
  past: readonly PastScan[] = [],
): DoneView | null {
  if (tab !== "open") return null;
  const mark = newestMark(f, marks);
  if (mark === null || fixedSince(mark, past)) return null;
  const found = f.observed && checkedSince(f, run, mark.markedAt);
  return { markedAt: mark.markedAt, state: found ? "still_found" : "waiting" };
}

export type MarkResult =
  | { ok: true; findings: StoredFinding[] }
  | { ok: false; notFound: string[]; notOpen: string[] };

export function markable(
  fingerprints: readonly string[],
  findings: ReadonlyMap<string, { finding: StoredFinding; tab: Tab }>,
): MarkResult {
  const notFound: string[] = [];
  const notOpen: string[] = [];
  const chosen: StoredFinding[] = [];
  for (const fp of new Set(fingerprints)) {
    const e = findings.get(fp);
    if (e === undefined) notFound.push(fp);
    else if (e.tab !== "open") notOpen.push(fp);
    else chosen.push(e.finding);
  }
  if (notFound.length > 0 || notOpen.length > 0) return { ok: false, notFound, notOpen };
  return { ok: true, findings: chosen };
}

// Marking again replaces the finding's older mark, so "still found" can be tried again
export function withDoneMarks(
  current: readonly DoneMark[],
  findings: readonly StoredFinding[],
  now: Date,
): DoneMark[] {
  const kept = current.filter((m) => !findings.some((f) => matchesRecord(f, m)));
  const made = findings.map((f) => ({
    fingerprint: f.fingerprint,
    ids: [...f.ids],
    markedAt: now.toISOString(),
  }));
  return [...kept, ...made];
}

// Returns null when no mark names the finding, so the route can answer 404
export function withoutDoneMark(
  current: readonly DoneMark[],
  fp: string,
  finding: StoredFinding | undefined,
): DoneMark[] | null {
  const kept = current.filter(
    (m) => m.fingerprint !== fp && (finding === undefined || !matchesRecord(finding, m)),
  );
  return kept.length === current.length ? null : kept;
}
