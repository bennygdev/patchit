import { z } from "zod";
import { AI_REASON_MAX, explanation, explanationState, modelId } from "./ai.ts";
import {
  baseline,
  commitId,
  fingerprint,
  httpsUrl,
  isoDate,
  isoTime,
  kind,
  lane,
  lifecycle,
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

// DESIGN.md §3.1, §3.9, §16.11 (defaults)
export const TITLE_MAX = 200;
export const IGNORE_COMMENT_MAX = 2000;
export const MAX_BULK_FINGERPRINTS = 1000;
export const MAX_HISTORY_POINTS = 50;

const count = z.int().min(0);
const line = z.int().positive();
const advisoryId = z.string().min(1).max(100);
const version = z.string().min(1).max(100);

export const rankReason = z.strictObject({
  signal: z.enum(["tier", "epss", "severity", "fix"]),
  text: z.string().min(1).max(300),
});
export type RankReason = z.infer<typeof rankReason>;

export const ignoreReason = z.enum([
  "not_affected",
  "false_positive",
  "tolerable_risk",
  "fix_started",
  "no_time",
]);
export type IgnoreReason = z.infer<typeof ignoreReason>;

// OpenVEX's justifications for not_affected (DESIGN.md §3.9)
export const vexJustification = z.enum([
  "component_not_present",
  "vulnerable_code_not_present",
  "vulnerable_code_not_in_execute_path",
  "vulnerable_code_cannot_be_controlled_by_adversary",
  "inline_mitigations_already_exist",
]);
export type VexJustification = z.infer<typeof vexJustification>;

export const ignoreExpiry = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("date"), date: isoDate }),
  z.strictObject({ kind: z.literal("fix_available") }),
]);
export type IgnoreExpiry = z.infer<typeof ignoreExpiry>;

export const ignoreComment = z.string().trim().min(1).max(IGNORE_COMMENT_MAX);

export const ignore = z.strictObject({
  id: uuid,
  fingerprint,
  reason: ignoreReason,
  justification: vexJustification.nullable(),
  comment: ignoreComment.nullable(),
  expiry: ignoreExpiry,
  createdAt: isoTime,
  fromAiSuggestion: z.boolean(),
  tierAtIgnore: tier,
  active: z.boolean(),
  lapsedBecause: z.enum(["ignore_expired", "fix_available", "tier_rose"]).nullable(),
});
export type Ignore = z.infer<typeof ignore>;

// DESIGN.md §3.7: a "Mark done" on an open finding, settled by the next scan that checks it
export const doneState = z.enum(["waiting", "still_found"]);
export type DoneState = z.infer<typeof doneState>;
export const doneView = z.strictObject({ markedAt: isoTime, state: doneState });
export type DoneView = z.infer<typeof doneView>;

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
  location: z.strictObject({ path: repoPath, line: line.nullable(), endLine: line.nullable() }),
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
    .strictObject({ marker: z.string().min(1).max(200), path: repoPath, line })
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

export const advisoryRecord = z.strictObject({
  id: advisoryId,
  aliases: z.array(advisoryId),
  summary: z.string().max(1000),
  details: z.string().max(20_000),
  published: isoTime.nullable(),
  modified: isoTime.nullable(),
  // Shown as links only when https (DESIGN.md §13.6), so any URL text is kept here
  references: z.array(
    z.strictObject({ type: z.string().min(1).max(50), url: z.string().min(1).max(2048) }),
  ),
  severity: z.array(
    z.strictObject({ type: z.string().min(1).max(50), score: z.string().min(1).max(200) }),
  ),
});
export type AdvisoryRecord = z.infer<typeof advisoryRecord>;

export const findingEvidence = z.union([
  z.strictObject({ lockfiles: z.array(repoPath).min(1) }),
  z.strictObject({ redactedMatch: z.string().min(1).max(1000) }),
  z.strictObject({
    locations: z
      .array(
        z.strictObject({
          path: repoPath,
          line: line.nullable(),
          endLine: line.nullable(),
          annotation: z.string().max(500),
        }),
      )
      .min(1),
    docsUrl: httpsUrl,
  }),
]);
export type FindingEvidence = z.infer<typeof findingEvidence>;

export const findingDetail = findingView.extend({
  advisories: z.array(advisoryRecord),
  evidence: findingEvidence,
  excerpt: z
    .strictObject({
      path: repoPath,
      startLine: line,
      endLine: line,
      text: z.string().max(100_000),
    })
    .nullable(),
  history: z
    .array(z.strictObject({ scanId: uuid, at: isoTime, observed: z.boolean() }))
    .max(MAX_HISTORY_POINTS),
  unit: unitView,
  explanation: explanation.nullable(),
});
export type FindingDetail = z.infer<typeof findingDetail>;

// GET /api/repos/:repoId/findings/:fingerprint
export const findingResponse = z.strictObject({ finding: findingDetail });
export type FindingResponse = z.infer<typeof findingResponse>;

const bulkFingerprints = z.array(fingerprint).min(1).max(MAX_BULK_FINGERPRINTS);

// POST /api/repos/:repoId/ignores: the rules in DESIGN.md §16.11, each failure naming its field
export const createIgnoresRequest = z
  .strictObject({
    fingerprints: bulkFingerprints,
    reason: ignoreReason,
    justification: vexJustification.nullable(),
    comment: ignoreComment.nullable(),
    expiry: ignoreExpiry,
    fromAiSuggestion: z.boolean(),
  })
  .superRefine((body, ctx) => {
    const needsComment = body.reason === "not_affected" || body.reason === "false_positive";
    if (needsComment && body.comment === null) {
      ctx.addIssue({ code: "custom", path: ["comment"], message: "A comment is required" });
    }
    if (body.reason === "not_affected" && body.justification === null) {
      ctx.addIssue({
        code: "custom",
        path: ["justification"],
        message: "Not affected needs a justification",
      });
    }
    if (body.reason !== "not_affected" && body.justification !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["justification"],
        message: "A justification is only for Not affected",
      });
    }
  });
export type CreateIgnoresRequest = z.infer<typeof createIgnoresRequest>;

export const createIgnoresResponse = z.strictObject({ ignores: z.array(ignore) });
export type CreateIgnoresResponse = z.infer<typeof createIgnoresResponse>;

// POST /api/repos/:repoId/resolutions
export const resolutionsRequest = z.strictObject({ fingerprints: bulkFingerprints });
export type ResolutionsRequest = z.infer<typeof resolutionsRequest>;

export const resolutionsResponse = z.strictObject({ resolved: z.array(fingerprint) });
export type ResolutionsResponse = z.infer<typeof resolutionsResponse>;

// POST /api/repos/:repoId/done
export const doneRequest = z.strictObject({ fingerprints: bulkFingerprints });
export type DoneRequest = z.infer<typeof doneRequest>;

export const doneResponse = z.strictObject({ marked: z.array(fingerprint) });
export type DoneResponse = z.infer<typeof doneResponse>;

// PUT /api/repos/:repoId/baseline
export const baselineRequest = z.strictObject({ scanId: uuid });
export type BaselineRequest = z.infer<typeof baselineRequest>;

export const baselineResponse = z.strictObject({ baseline });
export type BaselineResponse = z.infer<typeof baselineResponse>;
