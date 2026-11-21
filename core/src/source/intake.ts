import { LISTED_PATH_MAX, MAX_LISTED, type SourceLimits } from "./caps.ts";
import type { CapName } from "./errors.ts";
import { createPathClaims } from "./paths/claims.ts";
import { checkPath, type PathRefusal } from "./paths/rules.ts";
import { inSkippedFolder } from "./paths/skip-list.ts";
import { isRootIgnoreFile, repoConfigScanner } from "./repo-configs.ts";
import type { RepoConfig, SkipReason, SourceReport } from "./scan-root.ts";

export type EntryType = "file" | "dir" | "symlink" | "hardlink" | "device";

export type IntakeDecision =
  | { action: "write"; path: string; segments: string[] }
  | { action: "skip"; reason: SkipReason | null; path: string }
  | { action: "refuse"; refusal: PathRefusal }
  | { action: "over_cap"; cap: CapName; limit: number };

export type IntakeOptions = {
  limits: SourceLimits;
  // DESIGN.md §6.4: the skip list applies to uploads and local copies, never to tarballs
  skipList: boolean;
  // A local folder's odd names are left out of its copy rather than failing the scan
  refusals: "refuse" | "skip";
};

export type Intake = {
  consider(raw: string, type: EntryType, size: number): IntakeDecision;
  // The file system found a clash the folding missed; nothing was written (size null for a folder)
  recordClash(path: string, fileSize: number | null): void;
  readonly totals: { readonly files: number; readonly bytes: number };
  note(text: string): void;
  report(): SourceReport;
};

const LINK_REASONS: Partial<Record<EntryType, SkipReason>> = {
  symlink: "symlink",
  hardlink: "hardlink",
  device: "device",
};

export type ReportBuilder = {
  skip(path: string, reason: SkipReason): void;
  config(config: RepoConfig): void;
  note(text: string): void;
  report(): SourceReport;
};

// Cut at a whole character, marked with "…", so every listed path fits the API
export function listedPath(path: string): string {
  if (path.length <= LISTED_PATH_MAX) return path;
  let kept = "";
  for (const char of path) {
    if (kept.length + char.length > LISTED_PATH_MAX - 1) break;
    kept += char;
  }
  return `${kept}…`;
}

export function createReportBuilder(): ReportBuilder {
  const report: SourceReport = {
    repoConfigs: [],
    repoConfigsCount: 0,
    skipped: [],
    skippedCount: 0,
    notes: [],
  };
  return {
    skip(path, reason) {
      report.skippedCount += 1;
      if (report.skipped.length < MAX_LISTED)
        report.skipped.push({ path: listedPath(path), reason });
    },
    config(config) {
      report.repoConfigsCount += 1;
      if (report.repoConfigs.length >= MAX_LISTED) return;
      report.repoConfigs.push({ ...config, path: listedPath(config.path) });
    },
    note: (text) => report.notes.push(text),
    report: () => report,
  };
}

// The rules every copied path goes through, in order: DESIGN.md §6.1, §6.2, §6.4, §6.5
export function createIntake({ limits, skipList, refusals }: IntakeOptions): Intake {
  const claims = createPathClaims();
  const listing = createReportBuilder();
  const totals = { files: 0, bytes: 0 };
  let entries = 0;

  const skip = (path: string, reason: SkipReason): IntakeDecision => {
    listing.skip(path, reason);
    return { action: "skip", reason, path: listedPath(path) };
  };

  return {
    totals,
    note: listing.note,
    consider(raw, type, size) {
      entries += 1;
      if (entries > limits.maxEntries) {
        return { action: "over_cap", cap: "entries", limit: limits.maxEntries };
      }
      const check = checkPath(raw, limits);
      if (check.kind === "refuse") {
        if (refusals === "refuse") return { action: "refuse", refusal: check.refusal };
        return skip(raw.toWellFormed(), "reserved_name");
      }
      const { path, segments } = check;
      const scanner = type === "dir" ? null : repoConfigScanner(segments);
      if (scanner !== null) listing.config({ path, scanner });
      if (check.kind === "skip") return skip(path, check.reason);
      const linkReason = LINK_REASONS[type];
      if (linkReason !== undefined) return skip(path, linkReason);
      if (skipList && inSkippedFolder(segments, type === "dir")) return skip(path, "default_skip");
      // DESIGN.md §5.6: a root ignore file is listed above and never reaches the copy
      if (type === "file" && isRootIgnoreFile(segments))
        return { action: "skip", reason: null, path };
      if (size > limits.maxFileBytes) return skip(path, "too_large");
      if (!claims.claim(segments, type === "dir" ? "dir" : "file")) return skip(path, "case_clash");
      if (type === "file") {
        totals.bytes += size;
        if (totals.bytes > limits.maxTotalBytes) {
          return { action: "over_cap", cap: "total_bytes", limit: limits.maxTotalBytes };
        }
        totals.files += 1;
      }
      return { action: "write", path, segments };
    },
    recordClash(path, fileSize) {
      if (fileSize !== null) {
        totals.files -= 1;
        totals.bytes -= fileSize;
      }
      skip(path, "case_clash");
    },
    report: listing.report,
  };
}
