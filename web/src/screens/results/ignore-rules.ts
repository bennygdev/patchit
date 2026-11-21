import type { FindingView, Ignore } from "@patchit/core/api/findings";
import { formatDate } from "../../lib/format.ts";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const utcDay = (at: Date) => at.toISOString().slice(0, 10);

// DESIGN.md §3.9: an expiry date lapses at the start of its UTC day, so it must be after today
export function tomorrowUtc(now: Date): string {
  return utcDay(new Date(now.getTime() + 24 * 60 * 60 * 1000));
}

export function expiryDateProblem(date: string, now: Date): string | null {
  if (!DATE.test(date)) return "Pick a date.";
  return date > utcDay(now) ? null : "Pick a date after today.";
}

// A field's error goes as soon as it changes, so no message outlives what it was about
export function withoutProblems(
  problems: Readonly<Record<string, string>>,
  fields: readonly string[],
): Readonly<Record<string, string>> {
  if (!fields.some((field) => field in problems)) return problems;
  return Object.fromEntries(Object.entries(problems).filter(([field]) => !fields.includes(field)));
}

// "Until a fix is available" only when no finding in scope has a fixed version yet
export function canWaitForFix(findings: readonly Pick<FindingView, "package">[]): boolean {
  return (
    findings.length > 0 && findings.every((f) => f.package !== null && !f.package.fixAvailable)
  );
}

export function lapseText(ignore: Pick<Ignore, "lapsedBecause" | "expiry">): string | null {
  switch (ignore.lapsedBecause) {
    case "ignore_expired":
      return ignore.expiry.kind === "date"
        ? `Ignore expired on ${formatDate(ignore.expiry.date)}`
        : "Ignore expired";
    case "fix_available":
      return "Ignore lapsed: a fixed version is out now";
    case "tier_rose":
      return "Ignore lapsed: it's now malicious or known exploited";
    case null:
      return null;
  }
}

// Only findings not seen in the latest scan can be marked resolved (DESIGN.md §16.11)
export const resolvable = <T extends Pick<FindingView, "lifecycle">>(findings: readonly T[]) =>
  findings.filter((f) => f.lifecycle === "not_observed");
