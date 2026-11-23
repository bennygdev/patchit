import { z } from "zod";
import { fingerprint } from "../api/common.ts";
import { advisoryRecord } from "../api/finding-detail.ts";
import { target } from "../api/findings.ts";
import { scanDetail } from "../api/scans.ts";
import { storedFinding } from "../findings/schema.ts";

export const EXCERPT_TEXT_MAX = 100_000;
export const UNIT_KEY_MAX = 1200;

const line = z.int().positive();

export const excerptError = z.enum(["redaction_failed", "unreadable"]);
export type ExcerptError = z.infer<typeof excerptError>;

export const storedExcerpt = z.union([
  z.strictObject({
    ranges: z
      .array(
        z.strictObject({ startLine: line, endLine: line, text: z.string().max(EXCERPT_TEXT_MAX) }),
      )
      .min(1),
  }),
  z.strictObject({ error: excerptError }),
]);
export type StoredExcerpt = z.infer<typeof storedExcerpt>;

const unitKey = z
  .string()
  .min(1)
  .max(UNIT_KEY_MAX)
  .regex(/^(package|file):/);

// DESIGN.md §12.3: the scan file minus `schema` and `ai`, which the server adds. Maps are keyed
// by fingerprint, advisory ID and unit key, never by a raw repository path
export const scanResult = scanDetail
  .omit({ counts: true, ai: true })
  .extend({
    findings: z.array(storedFinding),
    advisories: z.record(z.string().min(1).max(100), advisoryRecord),
    excerpts: z.record(fingerprint, storedExcerpt),
    targets: z.record(unitKey, z.array(target)),
  })
  .superRefine((scan, ctx) => {
    const fingerprints = new Set(scan.findings.map((f) => f.fingerprint));
    if (fingerprints.size !== scan.findings.length) {
      ctx.addIssue({ code: "custom", path: ["findings"], message: "repeats a fingerprint" });
    }
    for (const key of Object.keys(scan.excerpts)) {
      if (!fingerprints.has(key)) {
        ctx.addIssue({ code: "custom", path: ["excerpts"], message: "excerpt of no finding" });
      }
    }
    for (const [id, record] of Object.entries(scan.advisories)) {
      if (record.id !== id) {
        ctx.addIssue({ code: "custom", path: ["advisories"], message: "id doesn't match its key" });
      }
    }
    if (scan.status !== "done" && scan.findings.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["findings"],
        message: "only a done scan has findings",
      });
    }
  });
export type ScanResult = z.infer<typeof scanResult>;

export type ScanOutput = { scan: ScanResult; osvDownloadedAt: string | null };
