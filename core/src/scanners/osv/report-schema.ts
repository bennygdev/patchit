import { z } from "zod";

// DESIGN.md §5.5: only the fields patchit reads from `--format=json`; zod drops the rest.
// Advisory extras fall back to nothing when odd, so one strange record can't fail the lane.
const text = z.string();
const optionalText = text.optional().catch(undefined);

const rangeEvent = z.object({
  introduced: optionalText,
  fixed: optionalText,
  last_affected: optionalText,
  limit: optionalText,
});

const range = z.object({ type: text, events: z.array(rangeEvent) });

const affected = z.object({
  package: z.object({ ecosystem: text, name: text }).optional().catch(undefined),
  ranges: z.array(range).optional().catch(undefined),
});

const reference = z.object({ type: text, url: text });
const severityEntry = z.object({ type: text, score: text });

const vulnerability = z.object({
  id: text,
  summary: optionalText,
  details: optionalText,
  aliases: z.array(text).optional().catch(undefined),
  published: optionalText,
  modified: optionalText,
  references: z.array(reference).optional().catch(undefined),
  severity: z.array(severityEntry).optional().catch(undefined),
  affected: z.array(affected).optional().catch(undefined),
  // GitHub's own label, such as "MODERATE"
  database_specific: z.object({ severity: optionalText }).optional().catch(undefined),
});

const group = z.object({
  ids: z.array(text),
  aliases: z.array(text).optional(),
  max_severity: optionalText,
});

const packageEntry = z.object({
  package: z.object({
    name: text,
    version: optionalText,
    ecosystem: optionalText,
    commit: optionalText,
  }),
  groups: z.array(group).optional(),
  vulnerabilities: z.array(vulnerability).optional(),
});

const result = z.object({
  source: z.object({ path: text, type: optionalText }),
  packages: z.array(packageEntry).optional(),
});

export const osvReport = z.object({ results: z.array(result).nullable() });

export type OsvReport = z.infer<typeof osvReport>;
export type OsvResult = z.infer<typeof result>;
export type OsvPackageEntry = z.infer<typeof packageEntry>;
export type OsvGroup = z.infer<typeof group>;
export type OsvVulnerability = z.infer<typeof vulnerability>;
export type OsvRange = z.infer<typeof range>;
