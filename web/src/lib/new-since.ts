import type { FindingCounts } from "@patchit/core/api/common";
import type { RepoSummary } from "@patchit/core/api/repos";
import type { ScanSummary } from "@patchit/core/api/scans";
import { plural } from "./format.ts";

type ScanRef = Pick<ScanSummary, "id" | "repoId" | "status" | "startedAt">;

// DESIGN.md §3.7: only finished scans count, so each repository's oldest finished one is its first
export function firstScanIds(scans: readonly ScanRef[]): Set<string> {
  const oldest = new Map<string, ScanRef>();
  for (const scan of scans) {
    if (scan.status !== "done") continue;
    const seen = oldest.get(scan.repoId);
    const time = Date.parse(scan.startedAt);
    const seenTime = seen ? Date.parse(seen.startedAt) : Number.POSITIVE_INFINITY;
    if (!seen || time < seenTime || (time === seenTime && scan.id < seen.id)) {
      oldest.set(scan.repoId, scan);
    }
  }
  return new Set([...oldest.values()].map((s) => s.id));
}

// Whether a repository's counts come from its first finished scan, with nothing to be new against
export function onFirstScan(
  repo: Pick<RepoSummary, "baseline" | "counts"> & {
    lastScan: Pick<ScanSummary, "id" | "status"> | null;
  },
): boolean {
  const { lastScan, baseline, counts } = repo;
  if (counts === null || baseline === null || !baseline.isFirstScan) return false;
  if (lastScan?.status === "done") return lastScan.id === baseline.scanId;
  // A newer scan is running or failed, so which finished scan counted is unknown: all new is first
  return counts.newSinceLast === counts.open;
}

export function scanCountText(
  scan: Pick<ScanSummary, "status" | "counts">,
  first: boolean,
): string {
  const counts = scan.counts;
  if (counts === null) return scan.status === "failed" ? "No results" : "—";
  if (first) return `${counts.open} open, first scan`;
  return counts.newSinceLast > 0
    ? `${counts.open} open, ${counts.newSinceLast} new`
    : `${counts.open} open`;
}

export function tallyText(
  open: number,
  newCount: number,
  first: boolean,
): { line: string; short: string } {
  const tally = plural(open, "open finding");
  if (first) return { line: `${tally}. First scan.`, short: `${open} open. First scan.` };
  if (newCount === 0) return { line: `${tally}.`, short: `${open} open.` };
  return {
    line: `${tally}, ${newCount} new since the last scan.`,
    short: `${open} open, ${newCount} new.`,
  };
}

export function repoNewText(
  counts: FindingCounts | null,
  trigger: ScanSummary["trigger"] | null,
  first: boolean,
): string | null {
  if (counts === null || first || counts.newSinceLast === 0) return null;
  return `${counts.newSinceLast} new since ${trigger === "daily" ? "yesterday" : "last scan"}`;
}

const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

// The Filter menu's baseline item: "New since 22 Nov", with the year only when it isn't this one
export function newSinceText(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const format = date.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear;
  return `New since ${format.format(date)}`;
}
