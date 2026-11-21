import type {
  SkipReason as ApiSkipReason,
  SourceKind as ApiSourceKind,
  ScannerTool,
} from "../api/common.ts";
import type { SourceError, StageTooLarge } from "./errors.ts";
import { removeTree } from "./temp.ts";

// The API's own types, so a report goes into ScanDetail as it is (DESIGN.md §16.4)
export type SourceKind = ApiSourceKind;
export type SkipReason = ApiSkipReason;
export type SkippedPath = { path: string; reason: SkipReason };
export type ConfigScanner = ScannerTool;
export type RepoConfig = { path: string; scanner: ConfigScanner };

export type SourceReport = {
  repoConfigs: RepoConfig[];
  repoConfigsCount: number;
  skipped: SkippedPath[];
  skippedCount: number;
  notes: string[];
};

export type ScanRoot = Readonly<SourceReport> & {
  readonly kind: SourceKind;
  readonly path: string;
  // DESIGN.md §5.6: the working-tree lane's target, a staged copy when the folder has ignore files
  readonly betterleaksPath: string | null;
  // Why betterleaksPath is null: the staged copy was too large, so only that lane fails (§6.3)
  readonly betterleaksProblem: StageTooLarge | null;
  // Idempotent; removes only the temp folders this source made, never a local folder
  dispose(): Promise<void>;
};

export type SourceResult = { ok: true; root: ScanRoot } | { ok: false; error: SourceError };

type RootFields = { kind: SourceKind; path: string; report: SourceReport } & (
  | { betterleaksPath: string; betterleaksProblem?: null }
  | { betterleaksPath: null; betterleaksProblem: StageTooLarge }
);

export function createScanRoot(fields: RootFields, temps: readonly string[]): ScanRoot {
  let disposal: Promise<void> | null = null;
  return {
    kind: fields.kind,
    path: fields.path,
    betterleaksPath: fields.betterleaksPath,
    betterleaksProblem: fields.betterleaksProblem ?? null,
    ...fields.report,
    dispose() {
      disposal ??= Promise.all(temps.map(removeTree)).then(() => undefined);
      return disposal;
    },
  };
}
