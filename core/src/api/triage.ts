import { z } from "zod";
import { baseline, fingerprint, isoDate, isoTime, tier, uuid } from "./common.ts";

// DESIGN.md §3.9, §16.11 (defaults)
export const IGNORE_COMMENT_MAX = 2000;
export const MAX_BULK_FINGERPRINTS = 1000;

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
