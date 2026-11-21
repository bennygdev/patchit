import type { Tier } from "../api/common.ts";
import { fixAvailable, KIND_ORDER, type RankFields, type Threat, tierIndex } from "./tier.ts";

export type Rankable = RankFields & { tier: Tier; threat: Threat };

// Highest first, with an unknown value after every known one
function descNullLast(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

// DESIGN.md §3.5: the sort keys, in order; tier 5 puts severity before EPSS
export function compareRank(a: Rankable, b: Rankable): number {
  const byTier = tierIndex(a.tier) - tierIndex(b.tier);
  if (byTier !== 0) return byTier;
  const epss = descNullLast(a.threat.epss?.probability ?? null, b.threat.epss?.probability ?? null);
  const severity = descNullLast(a.severity.score, b.severity.score);
  const signals = a.tier === "other" ? severity || epss : epss || severity;
  if (signals !== 0) return signals;
  const fix = Number(fixAvailable(b)) - Number(fixAvailable(a));
  if (fix !== 0) return fix;
  const kind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
  if (kind !== 0) return kind;
  return a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0;
}

export function assignRanks(open: readonly Rankable[]): Map<string, number> {
  const ranks = new Map<string, number>();
  [...open].sort(compareRank).forEach((item, index) => {
    ranks.set(item.fingerprint, index + 1);
  });
  return ranks;
}
