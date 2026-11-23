import { passState } from "@patchit/core/ai/pass/state";
import { fingerprint } from "@patchit/core/api/common";
import { advisoryRecord } from "@patchit/core/api/finding-detail";
import { target } from "@patchit/core/api/findings";
import { scanDetail } from "@patchit/core/api/scans";
import { storedFinding } from "@patchit/core/findings/schema";
import { storedExcerpt, UNIT_KEY_MAX } from "@patchit/core/scan/result";
import { z } from "zod";

// DESIGN.md §10.7: the AI pass's own state, backoff and error included, so it survives restarts
export const storedAiPass = passState;
export type StoredAiPass = z.infer<typeof storedAiPass>;

// DESIGN.md §12.3: one scan file; counts are derived when read, so they aren't stored
export const scanFile = scanDetail
  .omit({ counts: true, ai: true })
  .extend({
    schema: z.literal(1),
    findings: z.array(storedFinding),
    advisories: z.record(z.string().min(1).max(100), advisoryRecord),
    // DESIGN.md §12.3: keyed by finding fingerprint, as the pipeline writes them
    excerpts: z.record(fingerprint, storedExcerpt),
    targets: z.record(z.string().min(1).max(UNIT_KEY_MAX), z.array(target)),
    ai: storedAiPass,
  })
  .superRefine((scan, ctx) => {
    const seen = new Set<string>();
    scan.findings.forEach((f, index) => {
      if (seen.has(f.fingerprint)) {
        ctx.addIssue({
          code: "custom",
          path: ["findings", index],
          message: "repeats a fingerprint",
        });
      }
      seen.add(f.fingerprint);
    });
    for (const [id, record] of Object.entries(scan.advisories)) {
      if (record.id !== id) {
        ctx.addIssue({
          code: "custom",
          path: ["advisories", id],
          message: "id doesn't match its key",
        });
      }
    }
  });
export type ScanFile = z.infer<typeof scanFile>;
