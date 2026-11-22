import { z } from "zod";
import { fingerprint, isoTime } from "../api/common.ts";
import { type DoneMark, doneMark } from "./done.ts";
import { storedIgnore } from "./ignores.ts";
import { type MatchFields, matchesRecord } from "./match.ts";
import { ADVISORY_ID_MAX, type StoredFinding } from "./schema.ts";
import { timeOf } from "./time.ts";

const ids = z.array(z.string().min(1).max(ADVISORY_ID_MAX)).min(1);

export const resolution = z.strictObject({ fingerprint, ids, resolvedAt: isoTime });
export type Resolution = z.infer<typeof resolution>;

export const dismissedSuggestion = z.strictObject({
  fingerprint,
  inputHash: z.string().regex(/^[0-9a-f]{64}$/),
  at: isoTime,
});
export type DismissedSuggestion = z.infer<typeof dismissedSuggestion>;

// DESIGN.md §12.3: triage.json; schema 2 added doneMarks, and schema 1 files read without them
export const TRIAGE_SCHEMA = 2 as const;

const triageV1 = z.strictObject({
  schema: z.literal(1),
  ignores: z.array(storedIgnore),
  resolutions: z.array(resolution),
  dismissedSuggestions: z.array(dismissedSuggestion),
});

const triageV2 = triageV1.extend({
  schema: z.literal(TRIAGE_SCHEMA),
  doneMarks: z.array(doneMark),
});

export const triageFile = z.union([
  triageV2,
  triageV1.transform((t) => ({ ...t, schema: TRIAGE_SCHEMA, doneMarks: [] as DoneMark[] })),
]);
export type TriageFile = z.output<typeof triageFile>;

export const EMPTY_TRIAGE: TriageFile = {
  schema: TRIAGE_SCHEMA,
  ignores: [],
  resolutions: [],
  dismissedSuggestions: [],
  doneMarks: [],
};

// DESIGN.md §3.7: not observed, and marked resolved after it was last seen
export function isResolved(f: StoredFinding, resolutions: readonly Resolution[]): boolean {
  if (f.lifecycle !== "not_observed") return false;
  const lastSeen = timeOf(f.lastSeenAt);
  return resolutions.some((r) => matchesRecord(f, r) && timeOf(r.resolvedAt) > lastSeen);
}

export type ResolveResult =
  | { ok: true; resolutions: Resolution[] }
  | { ok: false; notFound: string[]; notObserved: string[] };

// DESIGN.md §16.11: resolutions are only for not-observed findings
export function createResolutions(
  fingerprints: readonly string[],
  findings: ReadonlyMap<string, StoredFinding>,
  now: Date,
): ResolveResult {
  const notFound: string[] = [];
  const notObserved: string[] = [];
  const resolutions: Resolution[] = [];
  for (const fp of new Set(fingerprints)) {
    const f = findings.get(fp);
    if (f === undefined) notFound.push(fp);
    else if (f.lifecycle !== "not_observed") notObserved.push(fp);
    else resolutions.push({ fingerprint: fp, ids: [...f.ids], resolvedAt: now.toISOString() });
  }
  if (notFound.length > 0 || notObserved.length > 0) return { ok: false, notFound, notObserved };
  return { ok: true, resolutions };
}

// Ignores, resolutions and dismissals all name their finding by the one rule in match.ts
export function recordsFor<T extends { fingerprint: string; ids?: readonly string[] }>(
  f: MatchFields,
  records: readonly T[],
): T[] {
  return records.filter((r) => matchesRecord(f, { fingerprint: r.fingerprint, ids: r.ids ?? [] }));
}
