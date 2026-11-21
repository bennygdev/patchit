import { z } from "zod";
import { fingerprint, isoTime, type Tier, tier, uuid } from "../api/common.ts";
import {
  IGNORE_COMMENT_MAX,
  type Ignore,
  type IgnoreExpiry,
  type IgnoreReason,
  ignoreExpiry,
  ignoreReason,
  type VexJustification,
  vexJustification,
} from "../api/findings.ts";
import type { Issue } from "./result.ts";
import { ADVISORY_ID_MAX } from "./schema.ts";
import { tierIndex } from "./tier.ts";

export type LapseReason = "ignore_expired" | "fix_available" | "tier_rose";

export type IgnoreInput = {
  reason: IgnoreReason;
  justification: VexJustification | null;
  comment: string | null;
  expiry: IgnoreExpiry;
  fromAiSuggestion: boolean;
};

// What the ignore rules need to know about the finding
export type IgnoreTarget = { kind: string; package: { fixedVersions: readonly string[] } | null };

const NEEDS_COMMENT: readonly IgnoreReason[] = ["not_affected", "false_positive"];

export function hasFix(target: IgnoreTarget): boolean {
  return target.package !== null && target.package.fixedVersions.length > 0;
}

// DESIGN.md §3.9 and §16.11: comments, justifications and which expiries a finding may use
export function ignoreIssues(input: IgnoreInput, target: IgnoreTarget | null): Issue[] {
  const issues: Issue[] = [];
  const comment = input.comment?.trim() ?? null;
  if (comment !== null && (comment.length === 0 || comment.length > IGNORE_COMMENT_MAX)) {
    issues.push({ path: "comment", problem: `must be 1 to ${IGNORE_COMMENT_MAX} characters` });
  } else if (comment === null && NEEDS_COMMENT.includes(input.reason)) {
    issues.push({ path: "comment", problem: "is required for this reason" });
  }
  if (input.reason === "not_affected" && input.justification === null) {
    issues.push({ path: "justification", problem: "is required for Not affected" });
  }
  if (input.reason !== "not_affected" && input.justification !== null) {
    issues.push({ path: "justification", problem: "is only for Not affected" });
  }
  if (input.expiry.kind === "fix_available" && target !== null) {
    if (target.kind !== "package" || hasFix(target)) {
      issues.push({ path: "expiry", problem: "is only for packages with no fixed version" });
    }
  }
  return issues;
}

// DESIGN.md §12.3: one record in triage.json's ignores
export const storedIgnore = z
  .strictObject({
    id: uuid,
    fingerprint,
    ids: z.array(z.string().min(1).max(ADVISORY_ID_MAX)).min(1),
    reason: ignoreReason,
    justification: vexJustification.nullable(),
    comment: z.string().min(1).max(IGNORE_COMMENT_MAX).nullable(),
    expiry: ignoreExpiry,
    createdAt: isoTime,
    fromAiSuggestion: z.boolean(),
    tierAtIgnore: tier,
  })
  .superRefine((value, ctx) => {
    for (const issue of ignoreIssues(value, null)) {
      ctx.addIssue({ code: "custom", path: [issue.path], message: issue.problem });
    }
  });
export type StoredIgnore = z.infer<typeof storedIgnore>;

export type IgnoreFinding = IgnoreTarget & { fingerprint: string; ids: readonly string[] };

export type CreateResult = { ok: true; ignores: StoredIgnore[] } | { ok: false; issues: Issue[] };

// One ignore per finding, even in bulk (DESIGN.md §3.9); the tier is the one shown right now
export function createIgnores(
  input: IgnoreInput & { fingerprints: readonly string[] },
  findings: ReadonlyMap<string, { finding: IgnoreFinding; tier: Tier }>,
  now: Date,
  newId: () => string,
): CreateResult {
  const issues: Issue[] = [];
  const ignores: StoredIgnore[] = [];
  const comment = input.comment?.trim() ?? null;
  // An ignore that would lapse the moment it's made is refused
  if (input.expiry.kind === "date" && expiryStart(input.expiry.date) <= now.getTime()) {
    issues.push({ path: "expiry", problem: "must be a date after today (UTC)" });
  }
  input.fingerprints.forEach((fp, index) => {
    const found = findings.get(fp);
    if (found === undefined) {
      issues.push({ path: `fingerprints.${index}`, problem: "isn't a finding in this scan" });
      return;
    }
    for (const issue of ignoreIssues(input, found.finding)) {
      if (!issues.some((i) => i.path === issue.path)) issues.push(issue);
    }
    ignores.push({
      id: newId(),
      fingerprint: found.finding.fingerprint,
      ids: [...found.finding.ids],
      reason: input.reason,
      justification: input.justification,
      comment,
      expiry: input.expiry,
      createdAt: now.toISOString(),
      fromAiSuggestion: input.fromAiSuggestion,
      tierAtIgnore: found.tier,
    });
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, ignores };
}

// A date expiry lapses at the start of that day, UTC (DESIGN.md §3.9)
export function expiryStart(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

const ROSE_TO: readonly Tier[] = ["malicious", "kev"];

// DESIGN.md §3.9: why an ignore no longer holds, checked in the order DESIGN lists them
export function lapseOf(
  ignore: Pick<StoredIgnore, "expiry" | "tierAtIgnore">,
  target: IgnoreTarget,
  tierNow: Tier,
  now: Date,
): LapseReason | null {
  if (ignore.expiry.kind === "date" && now.getTime() >= expiryStart(ignore.expiry.date)) {
    return "ignore_expired";
  }
  if (ignore.expiry.kind === "fix_available" && hasFix(target)) return "fix_available";
  if (ROSE_TO.includes(tierNow) && tierIndex(tierNow) < tierIndex(ignore.tierAtIgnore)) {
    return "tier_rose";
  }
  return null;
}

export function ignoreView(ignore: StoredIgnore, lapse: LapseReason | null): Ignore {
  return {
    id: ignore.id,
    fingerprint: ignore.fingerprint,
    reason: ignore.reason,
    justification: ignore.justification,
    comment: ignore.comment,
    expiry: ignore.expiry,
    createdAt: ignore.createdAt,
    fromAiSuggestion: ignore.fromAiSuggestion,
    tierAtIgnore: ignore.tierAtIgnore,
    active: lapse === null,
    lapsedBecause: lapse,
  };
}

export type IgnoreState = { shown: Ignore | null; active: boolean; lapse: LapseReason | null };

const newestFirst = (a: StoredIgnore, b: StoredIgnore): number =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1;

// The newest active ignore wins; else the newest lapsed one, kept so the detail can say why
export function ignoreState(
  matching: readonly StoredIgnore[],
  target: IgnoreTarget,
  tierNow: Tier,
  now: Date,
): IgnoreState {
  const judged = [...matching]
    .sort(newestFirst)
    .map((ignore) => ({ ignore, lapse: lapseOf(ignore, target, tierNow, now) }));
  const pick = judged.find((j) => j.lapse === null) ?? judged[0];
  if (pick === undefined) return { shown: null, active: false, lapse: null };
  return {
    shown: ignoreView(pick.ignore, pick.lapse),
    active: pick.lapse === null,
    lapse: pick.lapse,
  };
}
