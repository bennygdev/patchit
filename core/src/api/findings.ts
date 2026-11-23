import { z } from "zod";
import { AI_REASON_MAX, explanationState, modelId } from "./ai.ts";
import {
  advisoryId,
  baseline,
  commitId,
  fingerprint,
  isoDate,
  isoTime,
  kind,
  lane,
  lifecycle,
  lineNumber,
  providerId,
  reopenReason,
  repoPath,
  severityLabel,
  tier,
  triage,
  unitId,
  uuid,
} from "./common.ts";
import { scanSummary } from "./scans.ts";
import { doneView, ignore } from "./triage.ts";

// DESIGN.md §3.1
export const TITLE_MAX = 200;

const count = z.int().min(0);
const version = z.string().min(1).max(100);

export const rankReason = z.strictObject({
  signal: z.enum(["tier", "epss", "severity", "fix"]),
  text: z.string().min(1).max(300),
});
export type RankReason = z.infer<typeof rankReason>;

const threatPoint = z.strictObject({ tier, epss: z.number().min(0).max(1).nullable() });

export const findingView = z.strictObject({
  fingerprint,
  unitId,
  kind,
  lanes: z.array(lane).min(1).max(4),
  title: z.string().min(1).max(TITLE_MAX),
  ids: z.array(advisoryId).min(1),
  rank: z.int().positive().nullable(),
  tier,
  why: z.array(rankReason).max(4),
  rankChange: z
    .strictObject({ text: z.string().min(1).max(300), from: threatPoint, to: threatPoint })
    .nullable(),
  severity: z.strictObject({
    score: z.number().min(0).max(10).nullable(),
    label: severityLabel,
    source: z.enum(["cvss", "advisory", "scanner", "patchit"]),
  }),
  epss: z
    .strictObject({
      probability: z.number().min(0).max(1),
      percentile: z.number().min(0).max(1),
      scoreDate: isoDate,
    })
    .nullable(),
  kev: z.strictObject({ dateAdded: isoDate, ransomware: z.boolean() }).nullable(),
  location: z.strictObject({
    path: repoPath,
    line: lineNumber.nullable(),
    endLine: lineNumber.nullable(),
  }),
  package: z
    .strictObject({
      ecosystem: z.string().min(1).max(50),
      name: z.string().min(1).max(300),
      version,
      fixedVersions: z.array(version),
      fixAvailable: z.boolean(),
      malicious: z.boolean(),
    })
    .nullable(),
  secret: z
    .strictObject({
      ruleId: z.string().min(1).max(100),
      description: z.string().min(1).max(300),
      tracked: z.enum(["tracked", "history", "untracked", "unknown"]),
      commits: z.array(commitId),
    })
    .nullable(),
  workflow: z
    .strictObject({
      ruleId: z.string().min(1).max(100),
      confidence: z.enum(["low", "medium", "high", "unknown"]),
    })
    .nullable(),
  lifecycle,
  reopenReason: reopenReason.nullable(),
  triage,
  ignore: ignore.nullable(),
  done: doneView.nullable(),
  suppressedInCode: z
    .strictObject({ marker: z.string().min(1).max(200), path: repoPath, line: lineNumber })
    .nullable(),
  aiSuggestion: z
    .strictObject({
      kind: z.literal("false_positive"),
      reason: z.string().min(1).max(AI_REASON_MAX),
    })
    .nullable(),
  newSinceLast: z.boolean(),
  newSinceBaseline: z.boolean(),
  notCheckedInLatest: z.boolean(),
  firstSeenAt: isoTime,
  lastSeenAt: isoTime,
  scanner: z.strictObject({ name: z.string().min(1).max(50), version: z.string().min(1).max(50) }),
});
export type FindingView = z.infer<typeof findingView>;

// DESIGN.md §9.5: the fix target patchit works out
export const target = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("upgrade"),
    ecosystem: z.string().min(1).max(50),
    name: z.string().min(1).max(300),
    from: version,
    to: version.nullable(),
    major: z.boolean(),
    malCheck: z.enum(["passed", "skipped_offline", "failed"]),
    stillAffectedBy: z.array(advisoryId),
    fixedVersions: z.array(version),
    note: z.string().min(1).max(500).nullable(),
  }),
  z.strictObject({
    kind: z.literal("remove"),
    ecosystem: z.string().min(1).max(50),
    name: z.string().min(1).max(300),
  }),
  z.strictObject({
    kind: z.literal("pin"),
    action: z.string().min(1).max(300),
    ref: z.string().min(1).max(255),
    sha: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .nullable(),
  }),
  z.strictObject({ kind: z.literal("rotate"), ruleId: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal("manual"), note: z.string().min(1).max(500) }),
]);
export type Target = z.infer<typeof target>;

export const unitView = z.strictObject({
  unitId,
  key: z.string().min(1).max(1200),
  kind: z.enum(["package", "file"]),
  title: z.string().min(1).max(TITLE_MAX),
  rank: z.int().positive().nullable(),
  // Empty for the unit of a finding outside the Open tab (FindingDetail.unit, DESIGN.md §16.11)
  fingerprints: z.array(fingerprint),
  targets: z.array(target),
  explanation: z.strictObject({
    state: z.union([z.literal("none"), explanationState]),
    provider: providerId.nullable(),
    model: modelId.nullable(),
    createdAt: isoTime.nullable(),
  }),
});
export type UnitView = z.infer<typeof unitView>;

// GET /api/repos/:repoId/findings?scan=latest|<scanId>
export const findingsQuery = z.strictObject({ scan: z.union([z.literal("latest"), uuid]) });
export type FindingsQuery = z.infer<typeof findingsQuery>;

// DESIGN.md §3.5: without KEV or EPSS data, tiers 2 and 4 can't be worked out
export const threatAvailable = z.strictObject({ kev: z.boolean(), epss: z.boolean() });

export const findingsResponse = z.strictObject({
  scan: scanSummary,
  previousScanId: uuid.nullable(),
  baseline: baseline.nullable(),
  counts: z.strictObject({
    open: count,
    ignored: count,
    suppressed: count,
    fixed: count,
    provisionallyIgnored: count,
  }),
  threatAvailable,
  findings: z.array(findingView),
  units: z.array(unitView),
});
export type FindingsResponse = z.infer<typeof findingsResponse>;
