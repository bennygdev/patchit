import { z } from "zod";
import { explanation } from "./ai.ts";
import { advisoryId, httpsUrl, isoTime, lineNumber, repoPath, uuid } from "./common.ts";
import { findingView, unitView } from "./findings.ts";

// DESIGN.md §16.11 (defaults)
export const MAX_HISTORY_POINTS = 50;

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
          line: lineNumber.nullable(),
          endLine: lineNumber.nullable(),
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
      startLine: lineNumber,
      endLine: lineNumber,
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
