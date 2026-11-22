import type { StatsResponse } from "@patchit/core/api/stats";
import { finishedScans } from "@patchit/core/findings/baseline";
import { ignoreState } from "@patchit/core/findings/ignores";
import { createMatchIndex, type MatchIndex } from "@patchit/core/findings/match";
import type { StoredFinding } from "@patchit/core/findings/schema";
import { readLifecycle, tabOf } from "@patchit/core/findings/tabs";
import { tierOf } from "@patchit/core/findings/tier";
import { timeOf } from "@patchit/core/findings/time";
import { isResolved, recordsFor, type TriageFile } from "@patchit/core/findings/triage";
import type { ScanFile } from "./scan-file.ts";

const DAY_MS = 86_400_000;

type Point = StatsResponse["points"][number];

const scanTime = (scan: ScanFile): string => scan.finishedAt ?? scan.startedAt;

// Triage as it stood when the scan finished: later ignores don't rewrite the past
function triageAt(triage: TriageFile, at: number): TriageFile {
  return {
    ...triage,
    ignores: triage.ignores.filter((i) => timeOf(i.createdAt) <= at),
    resolutions: triage.resolutions.filter((r) => timeOf(r.resolvedAt) <= at),
  };
}

// The Open tab of DESIGN.md §3.13, with the threat data stored with the scan
function openByTier(scan: ScanFile, triage: TriageFile): Point["open"] {
  const at = new Date(scanTime(scan));
  const then = triageAt(triage, at.getTime());
  const open = { total: 0, malicious: 0, kev: 0, leaked_secret: 0, likely_exploited: 0, other: 0 };
  for (const f of scan.findings) {
    const tier = tierOf(f, f.threatAtScan);
    const ignore = ignoreState(recordsFor(f, then.ignores), f, tier, at);
    const read = readLifecycle(f.lifecycle, isResolved(f, then.resolutions), ignore.lapse);
    const tab = tabOf({
      lifecycle: read.lifecycle,
      suppressed: f.suppressedInCode !== null,
      activeIgnore: ignore.active,
    });
    if (tab !== "open") continue;
    open.total++;
    open[tier]++;
  }
  return open;
}

// When patchit first found it gone: the first finished scan after it was last seen
function goneAt(
  f: StoredFinding,
  scans: readonly ScanFile[],
  index: (scan: ScanFile) => MatchIndex<StoredFinding>,
): number | null {
  const lastSeen = timeOf(f.lastSeenAt);
  for (const scan of scans) {
    if (timeOf(scan.startedAt) <= lastSeen) continue;
    if (index(scan).best(f)?.lifecycle === "not_observed") return timeOf(scanTime(scan));
  }
  return null;
}

function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid];
  if (upper === undefined) return null;
  const lower = sorted.length % 2 === 0 ? (sorted[mid - 1] ?? upper) : upper;
  return Math.round(((lower + upper) / 2) * 10) / 10;
}

// DESIGN.md §12.7: derived from scan history, never stored and never sent anywhere
export function repoStats(scans: readonly ScanFile[], triage: TriageFile): StatsResponse {
  const done = finishedScans(scans)
    .map((ref) => scans.find((s) => s.id === ref.id))
    .filter((s): s is ScanFile => s !== undefined);
  const points = done.map((scan) => ({
    scanId: scan.id,
    at: scanTime(scan),
    open: openByTier(scan, triage),
  }));
  const indexes = new Map<string, MatchIndex<StoredFinding>>();
  const index = (scan: ScanFile): MatchIndex<StoredFinding> => {
    const known = indexes.get(scan.id);
    if (known !== undefined) return known;
    const made = createMatchIndex(scan.findings);
    indexes.set(scan.id, made);
    return made;
  };
  const days: number[] = [];
  for (const f of done.at(-1)?.findings ?? []) {
    if (f.lifecycle !== "not_observed") continue;
    const gone = goneAt(f, done, index);
    // A resolution, or a "Mark done" that no later scan contradicted, is when the user fixed it
    const resolvedAt = [
      ...recordsFor(f, triage.resolutions).map((r) => r.resolvedAt),
      ...recordsFor(f, triage.doneMarks).map((m) => m.markedAt),
    ]
      .map(timeOf)
      .filter((t) => t > timeOf(f.lastSeenAt));
    const fixedAt = Math.min(...[gone, ...resolvedAt].filter((t): t is number => t !== null));
    if (Number.isFinite(fixedAt)) days.push(Math.max(0, fixedAt - timeOf(f.firstSeenAt)) / DAY_MS);
  }
  return { points, timeToFix: { medianDays: median(days), count: days.length } };
}
