import type { Lane } from "@patchit/core/api/common";
import type { LaneStatus, ScanDetail } from "@patchit/core/api/scans";
import { plural } from "../../lib/format.ts";

const ORDER: readonly Lane[] = ["osv", "betterleaks", "betterleaks-history", "zizmor"];

// A lane the scan will run but hasn't reported yet has no status: it shows as Queued
export type LaneRowData = { lane: Lane; status: LaneStatus | null };

// The history lane is shown only when history was asked for; lanes come in a fixed order
export function shownLanes(scan: Pick<ScanDetail, "status" | "lanes" | "source">): LaneRowData[] {
  const wanted = ORDER.filter((l) => l !== "betterleaks-history" || scan.source.history);
  const active = scan.status === "queued" || scan.status === "running";
  if (!active && scan.lanes.length === 0) return [];
  return wanted.flatMap((lane) => {
    const status = scan.lanes.find((l) => l.lane === lane) ?? null;
    return status === null && !active ? [] : [{ lane, status }];
  });
}

// The "never 0 findings" note shows only beside a lane that failed or wasn't checked
export function failureNoteShown(rows: readonly LaneRowData[]): boolean {
  return rows.some((r) => r.status?.state === "failed" || r.status?.state === "not_checked");
}

// DESIGN.md §5.7: files a scanner skipped without saying which
export function unnamedText(count: number, scanner: string): string {
  const files = count === 1 ? "1 more file" : `${count} more files`;
  return `${files} couldn't be parsed; ${scanner} didn't say which.`;
}

// DESIGN.md §5.8: a failed lane shows no count, so it can never read as "0 findings"
export function laneText(status: LaneStatus | null): string {
  if (status === null) return "Queued";
  switch (status.state) {
    case "queued":
      return "Queued";
    case "running":
      return "Running…";
    case "done": {
      const count = plural(status.findings ?? 0, "finding");
      if (!status.partial) return `Done: ${count}`;
      const unread = status.notParsed.length + status.notParsedUnnamed;
      return unread > 0
        ? `Partial: ${count}. ${plural(unread, "file")} couldn't be read`
        : `Partial: ${count}. Some results may be missing`;
    }
    case "failed":
      return `Failed: ${status.error?.message ?? "the scanner stopped"}`;
    case "not_checked":
      return `Not checked: ${status.reason ?? "it didn't run"}`;
  }
}
