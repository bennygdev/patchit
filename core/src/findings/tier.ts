import { type Kind, type Tier, tier as tierSchema } from "../api/common.ts";
import type { ThreatJoin, ThreatLookup } from "../threat/lookup.ts";

// DESIGN.md §3.5 (default): the EPSS probability that makes a finding likely exploited
export const LIKELY_EXPLOITED_EPSS = 0.05;

export const TIER_ORDER: readonly Tier[] = tierSchema.options;
export const KIND_ORDER: readonly Kind[] = ["package", "secret", "workflow"];

export type Threat = ThreatJoin;
export type ThreatAvailability = { kev: boolean; epss: boolean };

export const NO_THREAT: Threat = { kev: null, epss: null };

export type RankFields = {
  fingerprint: string;
  kind: Kind;
  ids: readonly string[];
  package: { fixedVersions: readonly string[]; malicious: boolean } | null;
  secret: {
    tracked: "tracked" | "history" | "untracked" | "unknown";
    commits: readonly string[];
  } | null;
  severity: { score: number | null };
};

export function tierIndex(value: Tier): number {
  return TIER_ORDER.indexOf(value);
}

export function availabilityOf(lookup: ThreatLookup | null): ThreatAvailability {
  return lookup === null ? { kev: false, epss: false } : lookup.available;
}

// DESIGN.md §3.5: threat data is joined at read time, from the lookup alone
export function readThreat(ids: readonly string[], lookup: ThreatLookup | null): Threat {
  if (lookup === null) return NO_THREAT;
  const join = lookup.forIds(ids);
  return {
    kev: lookup.available.kev ? join.kev : null,
    epss: lookup.available.epss ? join.epss : null,
  };
}

export function maliciousId(f: Pick<RankFields, "ids">): string | null {
  return f.ids.find((id) => id.startsWith("MAL-")) ?? null;
}

// DESIGN.md §3.5: the five tiers, checked in order
export function tierOf(f: RankFields, threat: Threat): Tier {
  if (maliciousId(f) !== null || f.package?.malicious === true) return "malicious";
  if (threat.kev !== null) return "kev";
  // An untracked file's secret that history found in commits was leaked all the same
  const leaked =
    f.secret !== null && (f.secret.tracked !== "untracked" || f.secret.commits.length > 0);
  if (f.kind === "secret" && leaked) return "leaked_secret";
  if (threat.epss !== null && threat.epss.probability >= LIKELY_EXPLOITED_EPSS) {
    return "likely_exploited";
  }
  return "other";
}

// DESIGN.md §3.5: a package has a fix when it has a fixed version; other kinds always do
export function fixAvailable(f: Pick<RankFields, "kind" | "package">): boolean {
  return f.kind !== "package" || (f.package !== null && f.package.fixedVersions.length > 0);
}
