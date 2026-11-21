import type { SourceError } from "./errors.ts";
import { removeTree } from "./temp.ts";

export type SourceKind = "github" | "upload" | "local";

// Mirrors ScanDetail.skipped and repoConfigs in DESIGN.md §16.4
export type SkipReason =
  | "symlink"
  | "hardlink"
  | "device"
  | "case_clash"
  | "reserved_name"
  | "too_long"
  | "default_skip"
  | "too_large";

export type SkippedPath = { path: string; reason: SkipReason };

export type ConfigScanner = "osv-scanner" | "betterleaks" | "zizmor";

export type RepoConfig = { path: string; scanner: ConfigScanner };

export type SourceReport = {
  repoConfigs: RepoConfig[];
  repoConfigCount: number;
  skipped: SkippedPath[];
  skippedCount: number;
  notes: string[];
};

export type ScanRoot = Readonly<SourceReport> & {
  readonly kind: SourceKind;
  readonly path: string;
  // DESIGN.md §5.6: the working-tree lane's target, a staged copy when the folder has ignore files
  readonly betterleaksPath: string;
  // Idempotent; removes only the temp folders this source made, never a local folder
  dispose(): Promise<void>;
};

export type SourceResult = { ok: true; root: ScanRoot } | { ok: false; error: SourceError };

export function createScanRoot(
  fields: { kind: SourceKind; path: string; betterleaksPath: string; report: SourceReport },
  temps: readonly string[],
): ScanRoot {
  let disposal: Promise<void> | null = null;
  return {
    kind: fields.kind,
    path: fields.path,
    betterleaksPath: fields.betterleaksPath,
    ...fields.report,
    dispose() {
      disposal ??= Promise.all(temps.map(removeTree)).then(() => undefined);
      return disposal;
    },
  };
}
