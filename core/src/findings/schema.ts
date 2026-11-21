import { z } from "zod";
import {
  fingerprint,
  isoDate,
  isoTime,
  lane,
  repoPath,
  severityLabel,
  uuid,
} from "../api/common.ts";
import { TITLE_MAX } from "../api/findings.ts";

export const ADVISORY_ID_MAX = 100;
export const REDACTED = "REDACTED";

const advisoryId = z.string().min(1).max(ADVISORY_ID_MAX);
const version = z.string().min(1).max(100);
const line = z.int().positive();
const commit = z.string().regex(/^[0-9a-f]{40}$/);

export const severitySource = z.enum(["cvss", "advisory", "scanner", "patchit"]);
export type SeveritySource = z.infer<typeof severitySource>;

export const severity = z.strictObject({
  score: z.number().min(0).max(10).nullable(),
  label: severityLabel,
  source: severitySource,
});
export type Severity = z.infer<typeof severity>;

export const kevAtScan = z.strictObject({ dateAdded: isoDate, ransomware: z.boolean() });
export const epssAtScan = z.strictObject({
  probability: z.number().min(0).max(1),
  percentile: z.number().min(0).max(1),
  scoreDate: isoDate,
});

// DESIGN.md §3.1: the stored lifecycle; `resolved` exists only at read time
export const storedLifecycle = z.enum(["new", "persisting", "reopened", "not_observed"]);
export type StoredLifecycle = z.infer<typeof storedLifecycle>;

export const trackedStatus = z.enum(["tracked", "history", "untracked", "unknown"]);
export type TrackedStatus = z.infer<typeof trackedStatus>;

export const zizmorSeverity = z.enum(["unknown", "informational", "low", "medium", "high"]);
export type ZizmorSeverity = z.infer<typeof zizmorSeverity>;

export const zizmorConfidence = z.enum(["unknown", "low", "medium", "high"]);

export const packageDetail = z.strictObject({
  ecosystem: z.string().min(1).max(50),
  name: z.string().min(1).max(300),
  version,
  fixedVersions: z.array(version),
  malicious: z.boolean(),
});
export type PackageDetail = z.infer<typeof packageDetail>;

// The match is Betterleaks' own, already redacted (DESIGN.md §3.2, §5.6)
export const secretDetail = z.strictObject({
  ruleId: z.string().min(1).max(100),
  description: z.string().min(1).max(300),
  redactedMatch: z.string().min(1).max(1000).includes(REDACTED),
  tracked: trackedStatus,
  commits: z.array(commit),
});
export type SecretDetail = z.infer<typeof secretDetail>;

export const workflowDetail = z.strictObject({
  ruleId: z.string().min(1).max(100),
  severity: zizmorSeverity,
  confidence: zizmorConfidence,
  route: z.string().min(1).max(1000).nullable(),
  annotation: z.string().max(500),
});
export type WorkflowDetail = z.infer<typeof workflowDetail>;

// What a scanner reader hands over: every field of DESIGN.md §3.1 but the lifecycle ones
const reportedBase = {
  fingerprint,
  lanes: z.array(lane).min(1).max(4),
  scanner: z.strictObject({ name: z.string().min(1).max(50), version: z.string().min(1).max(50) }),
  primaryId: advisoryId,
  ids: z.array(advisoryId).min(1),
  title: z.string().min(1).max(TITLE_MAX),
  location: z.strictObject({ path: repoPath, line: line.nullable(), endLine: line.nullable() }),
  severity,
  threatAtScan: z.strictObject({ kev: kevAtScan.nullable(), epss: epssAtScan.nullable() }),
  suppressedInCode: z
    .strictObject({ marker: z.string().min(1).max(200), path: repoPath, line })
    .nullable(),
};

const packageVariant = {
  ...reportedBase,
  kind: z.literal("package"),
  package: packageDetail,
  secret: z.null(),
  workflow: z.null(),
};
const secretVariant = {
  ...reportedBase,
  kind: z.literal("secret"),
  package: z.null(),
  secret: secretDetail,
  workflow: z.null(),
};
const workflowVariant = {
  ...reportedBase,
  kind: z.literal("workflow"),
  package: z.null(),
  secret: z.null(),
  workflow: workflowDetail,
};

const reportedShape = z.discriminatedUnion("kind", [
  z.strictObject(packageVariant),
  z.strictObject(secretVariant),
  z.strictObject(workflowVariant),
]);

type Shape = { primaryId: string; ids: string[]; lanes: string[] };

function checkIds(value: Shape, ctx: z.RefinementCtx): void {
  if (value.ids[0] !== value.primaryId) {
    ctx.addIssue({ code: "custom", path: ["ids"], message: "ids must start with primaryId" });
  }
  if (new Set(value.ids).size !== value.ids.length) {
    ctx.addIssue({ code: "custom", path: ["ids"], message: "ids must not repeat" });
  }
  if (new Set(value.lanes).size !== value.lanes.length) {
    ctx.addIssue({ code: "custom", path: ["lanes"], message: "lanes must not repeat" });
  }
}

export const reportedFinding = reportedShape.superRefine(checkIds);
export type ReportedFinding = z.infer<typeof reportedShape>;

const lifecycleShape = {
  previousFingerprints: z.array(fingerprint),
  observed: z.boolean(),
  notChecked: z.boolean(),
  lifecycle: storedLifecycle,
  firstSeenAt: isoTime,
  firstSeenScanId: uuid,
  lastSeenAt: isoTime,
  lastSeenScanId: uuid,
};
const lifecycleFields = z.strictObject(lifecycleShape);
export type LifecycleFields = z.infer<typeof lifecycleFields>;

const storedShape = z.discriminatedUnion("kind", [
  z.strictObject({ ...packageVariant, ...lifecycleShape }),
  z.strictObject({ ...secretVariant, ...lifecycleShape }),
  z.strictObject({ ...workflowVariant, ...lifecycleShape }),
]);

// DESIGN.md §3.1 and §3.7: the finding as each scan file stores it
export const storedFinding = storedShape.superRefine((value, ctx) => {
  checkIds(value, ctx);
  if (value.previousFingerprints.includes(value.fingerprint)) {
    ctx.addIssue({
      code: "custom",
      path: ["previousFingerprints"],
      message: "previousFingerprints must not hold the current fingerprint",
    });
  }
  if (value.observed && (value.notChecked || value.lifecycle === "not_observed")) {
    ctx.addIssue({
      code: "custom",
      path: ["observed"],
      message: "an observed finding is neither carried nor not observed",
    });
  }
  if (!value.observed && !value.notChecked && value.lifecycle !== "not_observed") {
    ctx.addIssue({
      code: "custom",
      path: ["lifecycle"],
      message: "a finding that wasn't observed or carried is not_observed",
    });
  }
});
export type StoredFinding = z.infer<typeof storedShape>;
