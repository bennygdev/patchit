import { z } from "zod";
import { type Baseline, isoTime, type ScanStatus, uuid } from "../api/common.ts";
import { presentIn } from "./lifecycle.ts";
import type { MatchIndex } from "./match.ts";
import type { Result } from "./result.ts";
import type { StoredFinding } from "./schema.ts";
import { compareTimes } from "./time.ts";

export const baselineFile = z.strictObject({ schema: z.literal(1), scanId: uuid, setAt: isoTime });
export type BaselineFile = z.infer<typeof baselineFile>;

export type ScanRef = {
  id: string;
  status: ScanStatus;
  startedAt: string;
  finishedAt: string | null;
};

// Failed and cancelled scans don't count (DESIGN.md §3.7), oldest first
export function finishedScans(scans: readonly ScanRef[]): ScanRef[] {
  return scans
    .filter((s) => s.status === "done")
    .sort((a, b) => compareTimes(a.startedAt, b.startedAt) || (a.id < b.id ? -1 : 1));
}

export function previousFinishedScan(scans: readonly ScanRef[], scanId: string): ScanRef | null {
  const current = scans.find((s) => s.id === scanId);
  if (current === undefined) return null;
  const earlier = finishedScans(scans).filter(
    (s) => compareTimes(s.startedAt, current.startedAt) < 0,
  );
  return earlier.at(-1) ?? null;
}

// DESIGN.md §3.8: the first finished scan, until the user sets another
export function resolveBaseline(
  scans: readonly ScanRef[],
  stored: BaselineFile | null,
): Baseline | null {
  const done = finishedScans(scans);
  const first = done[0];
  if (first === undefined) return null;
  if (stored !== null && done.some((s) => s.id === stored.scanId)) {
    return { scanId: stored.scanId, setAt: stored.setAt, isFirstScan: stored.scanId === first.id };
  }
  return { scanId: first.id, setAt: first.finishedAt ?? first.startedAt, isFirstScan: true };
}

export function setBaseline(
  scans: readonly ScanRef[],
  scanId: string,
  now: Date,
): Result<BaselineFile> {
  if (!finishedScans(scans).some((s) => s.id === scanId)) {
    return { ok: false, error: "Only a finished scan of this repository can be the baseline." };
  }
  return { ok: true, value: { schema: 1, scanId, setAt: now.toISOString() } };
}

// DESIGN.md §3.8: new or reopened in this scan; a carried finding wasn't checked, so it isn't new
export function isNewSinceLast(lifecycle: string, notChecked: boolean): boolean {
  return !notChecked && (lifecycle === "new" || lifecycle === "reopened");
}

// DESIGN.md §3.8: present now, and neither observed nor carried in the baseline scan
export function isNewSinceBaseline(
  f: StoredFinding,
  baseline: MatchIndex<StoredFinding> | null,
): boolean {
  if (baseline === null || !presentIn(f)) return false;
  return !baseline.matches(f).some(presentIn);
}
