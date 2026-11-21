import type { ScanEvent } from "../api/events.ts";
import type { ScanTrigger } from "../api/scans.ts";
import type { StoredFinding } from "../findings/schema.ts";
import type { TokenSource } from "../github/auth.ts";
import type { GithubClient } from "../github/client.ts";
import type { runBetterleaksHistory } from "../scanners/betterleaks/history.ts";
import type { runBetterleaksWorkingTree } from "../scanners/betterleaks/lane.ts";
import type { redactWithBetterleaks } from "../scanners/betterleaks/redact.ts";
import type { Pins, PlatformName } from "../scanners/install/pins.ts";
import type { runOsvLane } from "../scanners/osv/lane.ts";
import type { GitBinary } from "../scanners/run/git.ts";
import type { RunnerDeps } from "../scanners/run/launch.ts";
import type { runZizmor } from "../scanners/zizmor/run.ts";
import type { SourceLimits } from "../source/caps.ts";
import type { UploadFinish } from "../source/upload.ts";
import type { ThreatData } from "../threat/threat-data.ts";

// The server's finished upload: the pipeline takes it over and removes it when the scan ends
export type UploadHandle = {
  finish(): Promise<UploadFinish>;
  cancel(): Promise<void>;
};

export type ScanSource =
  | { kind: "github"; label: string; owner: string; name: string; ref: string | null }
  | { kind: "local"; label: string; path: string }
  | { kind: "upload"; label: string; staging: UploadHandle };

export type OsvSettings = { mode: "online" | "offline"; lastDownloadAt: string | null };

export type ScanRequest = {
  scanId: string;
  repoId: string;
  trigger: ScanTrigger;
  history: boolean;
  source: ScanSource;
  // The findings of the repository's previous finished scan (status done), or null for its first
  previous: readonly StoredFinding[] | null;
  osv: OsvSettings;
};

// The events the pipeline sends; snapshot, scan.done and stream.end are the server's (§16.10)
export type PipelineEvent = Extract<
  ScanEvent,
  { event: "scan.status" | "source.progress" | "lane.status" }
>;

export type GithubPort = Pick<GithubClient, "resolveCommit" | "openTarball"> &
  Pick<TokenSource, "accessToken">;

export type ThreatPort = Pick<ThreatData, "refreshForScan" | "lookup" | "scanData">;

export type ScanScanners = {
  osv: typeof runOsvLane;
  betterleaksTree: typeof runBetterleaksWorkingTree;
  betterleaksHistory: typeof runBetterleaksHistory;
  zizmor: typeof runZizmor;
  redact: typeof redactWithBetterleaks;
};

export type ScanDeps = {
  pins: Pins;
  platform: PlatformName | null;
  scannersDir: string;
  osvCacheDir: string;
  tmpRoot: string;
  dataDir: string;
  localRoots: readonly string[] | null;
  git: GitBinary | null;
  threat: ThreatPort;
  github: GithubPort | null;
  // Bound to the osv-query and github-api purposes, for fix targets (DESIGN.md §9.5, §17.2)
  osvFetch: typeof fetch;
  githubFetch: typeof fetch;
  now: () => number;
  emit: (event: PipelineEvent) => void;
  signal?: AbortSignal;
  runner?: RunnerDeps;
  hostPlatform?: NodeJS.Platform;
  threatWaitMs?: number;
  localLimits?: SourceLimits;
  scanners?: Partial<ScanScanners>;
};
