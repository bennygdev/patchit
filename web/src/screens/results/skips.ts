import type { ScanDetail, SkippedPath } from "@patchit/core/api/scans";

export type ShownSkips = { paths: SkippedPath[]; unlisted: number };

// Default skips (.git, node_modules…) are noise; paths past the listing limit are only counted
export function shownSkips(scan: Pick<ScanDetail, "skipped" | "skippedCount">): ShownSkips | null {
  const paths = scan.skipped.filter((s) => s.reason !== "default_skip");
  const unlisted = Math.max(0, scan.skippedCount - scan.skipped.length);
  return paths.length === 0 && unlisted === 0 ? null : { paths, unlisted };
}
