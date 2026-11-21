import { z } from "zod";
import { isoTime, uuid } from "./common.ts";

const count = z.int().min(0);

// GET /api/repos/:repoId/export?format=json|sarif&scan=latest|<scanId> (DESIGN.md §15)
export const exportQuery = z.strictObject({
  format: z.enum(["json", "sarif"]),
  scan: z.union([z.literal("latest"), uuid]),
});
export type ExportQuery = z.infer<typeof exportQuery>;

// GET /api/repos/:repoId/stats: derived from scan history, never sent anywhere (DESIGN.md §12.7)
export const statsResponse = z.strictObject({
  points: z.array(
    z.strictObject({
      scanId: uuid,
      at: isoTime,
      open: z.strictObject({
        total: count,
        malicious: count,
        kev: count,
        leaked_secret: count,
        likely_exploited: count,
        other: count,
      }),
    }),
  ),
  timeToFix: z.strictObject({
    medianDays: z.number().min(0).nullable(),
    count,
  }),
});
export type StatsResponse = z.infer<typeof statsResponse>;
