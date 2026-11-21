import type { ApiErrorBody } from "@patchit/core/api/errors";
import type { ThreatData } from "@patchit/core/threat/threat-data";
import type { Store } from "../store/store.ts";

// The scan manager's side: it queues one scan and says whether any scan is queued or running
export type EnqueueRefusal =
  | "scan_in_progress"
  | "reupload_required"
  | "github_not_connected"
  | "not_found"
  | "invalid_state";

export type EnqueueResult = { ok: true; scanId: string } | { ok: false; reason: EnqueueRefusal };

export type ScanQueue = {
  enqueueScan(
    repoId: string,
    options: { trigger: "daily"; history: false },
  ): Promise<EnqueueResult>;
  isBusy(): boolean;
};

export type DailyStore = Pick<
  Store,
  "daily" | "repos" | "scans" | "baselines" | "triage" | "settings" | "osvDownload"
>;

export type DailyThreat = Pick<ThreatData, "refresh" | "lookup">;

// One pending callback; the returned function cancels it
export type Timers = { set(run: () => void, ms: number): () => void };

export type OsvRefresh = (
  signal: AbortSignal,
) => Promise<{ ok: true; downloadedAt: string } | { ok: false }>;

// New findings in a finished re-scan; KEV and malicious count among the new-since-baseline ones
export type NewCounts = {
  newSinceBaseline: number;
  newSinceLast: number;
  newKev: number;
  newMalicious: number;
};

export type DailyRepoResult =
  | { repoId: string; outcome: "scanned"; scanId: string; counts: NewCounts | null }
  | { repoId: string; outcome: "skipped"; scanId: null; error: ApiErrorBody }
  | { repoId: string; outcome: "failed"; scanId: string | null; error: ApiErrorBody };

export type DailySummary = {
  startedAt: string;
  finishedAt: string;
  // Stopped part-way (the server shut down): nothing was written to daily.json
  stopped: boolean;
  threat: "refreshed" | "failed";
  osvOffline: "refreshed" | "failed" | "not_used";
  results: DailyRepoResult[];
};

export type DailyDeps = {
  store: DailyStore;
  threat: DailyThreat;
  queue: ScanQueue;
  githubConnected: () => Promise<boolean>;
  now: () => Date;
  timers?: Timers;
  refreshOsvOffline?: OsvRefresh;
  // A seam for a later outgoing notification hook; nothing calls out in v0.1
  onRunFinished?: (summary: DailySummary) => void | Promise<void>;
  pollMs?: number;
  maxScanWaitMs?: number;
};
