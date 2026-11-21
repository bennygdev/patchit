import type { SeverityLabel } from "../api/common.ts";
import type { Severity, TrackedStatus, ZizmorSeverity } from "./schema.ts";

// DESIGN.md §3.4: the scores patchit sets itself
export const MALICIOUS_SCORE = 10.0;
export const SECRET_SCORES: Record<TrackedStatus, number> = {
  tracked: 9.0,
  history: 7.0,
  untracked: 1.0,
  unknown: 9.0,
};
export const ZIZMOR_SCORES: Record<ZizmorSeverity, number | null> = {
  high: 7.0,
  medium: 4.0,
  low: 1.0,
  informational: 0.0,
  unknown: null,
};
// A Map, so an advisory label such as "constructor" can't reach Object.prototype
const ADVISORY_SCORES: ReadonlyMap<string, number> = new Map([
  ["critical", 9.0],
  ["high", 7.0],
  ["moderate", 4.0],
  ["medium", 4.0],
  ["low", 0.1],
]);

export function labelOf(score: number | null): SeverityLabel {
  if (score === null) return "unknown";
  if (score >= 9.0) return "critical";
  if (score >= 7.0) return "high";
  if (score >= 4.0) return "medium";
  if (score >= 0.1) return "low";
  return "none";
}

const severityOf = (score: number | null, source: Severity["source"]): Severity => ({
  score,
  label: labelOf(score),
  source,
});

export type PackageSeverityInput = {
  malicious: boolean;
  // OSV-Scanner's group max_severity, a CVSS base score, when it gives one
  maxSeverity: number | null;
  // The advisories' own labels, such as GitHub's "MODERATE"
  advisoryLabels: readonly string[];
};

export function packageSeverity(input: PackageSeverityInput): Severity {
  if (input.malicious) return severityOf(MALICIOUS_SCORE, "patchit");
  const cvss = input.maxSeverity;
  if (cvss !== null && Number.isFinite(cvss) && cvss >= 0 && cvss <= 10) {
    return severityOf(Math.round(cvss * 10) / 10, "cvss");
  }
  const scores = input.advisoryLabels
    .map((label) => ADVISORY_SCORES.get(label.trim().toLowerCase()))
    .filter((score) => score !== undefined);
  if (scores.length > 0) return severityOf(Math.max(...scores), "advisory");
  // No number from anywhere: Unknown, and patchit says so
  return severityOf(null, "patchit");
}

export function secretSeverity(tracked: TrackedStatus): Severity {
  return severityOf(SECRET_SCORES[tracked], "patchit");
}

export function workflowSeverity(severity: ZizmorSeverity): Severity {
  return severityOf(ZIZMOR_SCORES[severity], "scanner");
}
