import { z } from "zod";
import {
  aiPassState,
  catalogVersion,
  commitId,
  findingCounts,
  isoDate,
  isoTime,
  lane,
  laneState,
  modelVersion,
  providerId,
  repoPath,
  scannerTool,
  scanStatus,
  skipReason,
  sourceKind,
  unitId,
  uuid,
} from "./common.ts";
import { apiErrorBody } from "./errors.ts";

// DESIGN.md §5.9 and §6.5: at most 200 listed, with the full count beside
export const MAX_SKIPPED_LISTED = 200;
export const MAX_CONFIGS_LISTED = 200;
export const MAX_EXTRA_UNITS = 1000;

export const scanTrigger = z.enum(["user", "verify", "daily"]);
export type ScanTrigger = z.infer<typeof scanTrigger>;

export const scanSummary = z.strictObject({
  id: uuid,
  repoId: uuid,
  status: scanStatus,
  trigger: scanTrigger,
  startedAt: isoTime,
  finishedAt: isoTime.nullable(),
  source: z.strictObject({
    kind: sourceKind,
    label: z.string().min(1).max(200),
    ref: z.string().min(1).max(255).nullable(),
    commit: commitId.nullable(),
    history: z.boolean(),
  }),
  counts: findingCounts.nullable(),
  error: apiErrorBody.nullable(),
});
export type ScanSummary = z.infer<typeof scanSummary>;

// DESIGN.md §5.8: the action a failed lane offers
export const laneAction = z.enum(["retry", "reinstall", "download_offline", "switch_online"]);
export type LaneAction = z.infer<typeof laneAction>;

export const laneStatus = z.strictObject({
  lane,
  scanner: scannerTool,
  version: z.string().min(1).max(50),
  state: laneState,
  findings: z.int().min(0).nullable(),
  partial: z.boolean(),
  reason: z.string().min(1).max(300).nullable(),
  error: z
    .strictObject({
      message: z.string().min(1).max(500),
      action: laneAction.nullable(),
    })
    .nullable(),
  notParsed: z.array(repoPath),
  // Files the scanner skipped without naming them (DESIGN.md §5.7)
  notParsedUnnamed: z.int().min(0),
  startedAt: isoTime.nullable(),
  finishedAt: isoTime.nullable(),
});
export type LaneStatus = z.infer<typeof laneStatus>;

export const aiPassStatus = z.strictObject({
  state: aiPassState,
  provider: providerId.nullable(),
  model: z.string().min(1).max(200).nullable(),
  done: z.int().min(0),
  total: z.int().min(0),
  declined: z.int().min(0),
  failed: z.int().min(0),
  pausedUntil: isoTime.nullable(),
  firstUnitId: unitId.nullable(),
  // Why a pass stopped or failed, and the units still to go
  error: apiErrorBody.nullable(),
  remaining: z.int().min(0),
});
export type AiPassStatus = z.infer<typeof aiPassStatus>;

export const scanData = z.strictObject({
  osv: z.strictObject({
    mode: z.enum(["online", "offline"]),
    databaseAt: isoTime.nullable(),
  }),
  kev: z
    .strictObject({
      catalogVersion,
      fetchedAt: isoTime,
    })
    .nullable(),
  epss: z
    .strictObject({
      scoreDate: isoDate,
      modelVersion,
      fetchedAt: isoTime,
    })
    .nullable(),
});
export type ScanData = z.infer<typeof scanData>;

export const repoConfig = z.strictObject({ path: repoPath, scanner: scannerTool });
export type RepoConfig = z.infer<typeof repoConfig>;

export const skippedPath = z.strictObject({ path: repoPath, reason: skipReason });
export type SkippedPath = z.infer<typeof skippedPath>;

export const scanDetail = scanSummary.extend({
  lanes: z.array(laneStatus).max(4),
  data: scanData,
  repoConfigs: z.array(repoConfig).max(MAX_CONFIGS_LISTED),
  repoConfigsCount: z.int().min(0),
  skipped: z.array(skippedPath).max(MAX_SKIPPED_LISTED),
  skippedCount: z.int().min(0),
  notes: z.array(z.string().min(1).max(500)),
  ai: aiPassStatus,
});
export type ScanDetail = z.infer<typeof scanDetail>;

// POST /api/repos/:repoId/scans
export const startScanRequest = z.strictObject({
  history: z.boolean(),
  trigger: z.enum(["user", "verify"]),
});
export type StartScanRequest = z.infer<typeof startScanRequest>;

export const startScanResponse = z.strictObject({ scanId: uuid });
export type StartScanResponse = z.infer<typeof startScanResponse>;

// GET /api/repos/:repoId/scans
export const scanListResponse = z.strictObject({ scans: z.array(scanSummary) });
export type ScanListResponse = z.infer<typeof scanListResponse>;

// GET /api/scans/:scanId
export const scanResponse = z.strictObject({ scan: scanDetail });
export type ScanResponse = z.infer<typeof scanResponse>;

// POST /api/scans/:scanId/ai/resume
export const aiResumeRequest = z.strictObject({
  extraUnits: z.int().min(0).max(MAX_EXTRA_UNITS),
});
export type AiResumeRequest = z.infer<typeof aiResumeRequest>;
