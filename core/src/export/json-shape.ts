import { z } from "zod";
import { explanation } from "../api/ai.ts";
import { fingerprint, isoTime, sourceKind, unitId, uuid } from "../api/common.ts";
import { findingView, TITLE_MAX } from "../api/findings.ts";
import { githubOwner, githubRepoName, gitRef, repoLabel } from "../api/repos.ts";
import { laneStatus, scanData, scanSummary } from "../api/scans.ts";

export const JSON_EXPORT_SCHEMA = "patchit-findings/1";

// No local folder path: an export is made to be shared (DESIGN.md §15.1)
export const exportRepo = z.strictObject({
  id: uuid,
  kind: sourceKind,
  label: repoLabel,
  github: z
    .strictObject({
      owner: githubOwner,
      name: githubRepoName,
      defaultBranch: gitRef,
      ref: gitRef.nullable(),
    })
    .nullable(),
});
export type ExportRepo = z.infer<typeof exportRepo>;

export const exportScan = scanSummary.extend({ lanes: z.array(laneStatus).max(4) });

export const exportData = scanData.extend({
  threatAvailable: z.strictObject({ kev: z.boolean(), epss: z.boolean() }),
});

// DESIGN.md §15.1: AI output is kept, marked as untrusted
export const exportAi = explanation.extend({ untrusted: z.literal(true) });

export const exportUnit = z.strictObject({
  unitId,
  key: z.string().min(1).max(1200),
  kind: z.enum(["package", "file"]),
  title: z.string().min(1).max(TITLE_MAX),
  rank: z.int().positive().nullable(),
  fingerprints: z.array(fingerprint).min(1),
  ai: exportAi.nullable(),
});
export type ExportUnit = z.infer<typeof exportUnit>;

export const findingsExport = z.strictObject({
  schema: z.literal(JSON_EXPORT_SCHEMA),
  generatedAt: isoTime,
  patchitVersion: z.string().min(1).max(50),
  repo: exportRepo,
  scan: exportScan,
  data: exportData,
  findings: z.array(findingView),
  units: z.array(exportUnit),
});
export type FindingsExport = z.infer<typeof findingsExport>;
