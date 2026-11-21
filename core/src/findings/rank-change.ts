import type { Tier } from "../api/common.ts";
import { percent } from "./format.ts";
import type { Threat, ThreatAvailability } from "./tier.ts";

// DESIGN.md §3.6 (default): the EPSS move that earns a note
export const EPSS_NOTE_DELTA = 0.05;
// Probabilities are decimals, so 0.06 - 0.01 must still count as a move of 0.05
const EPSILON = 1e-9;

export type RankPoint = { tier: Tier; epss: number | null };
export type RankChange = { text: string; from: RankPoint; to: RankPoint };

export type RankSide = { tier: Tier; threat: Threat };

const TIER_NAMES: Record<Tier, string> = {
  malicious: "malicious",
  kev: "known exploited",
  leaked_secret: "leaked secret",
  likely_exploited: "likely exploited",
  other: "other",
};

const epssWord = (p: number | null): string => (p === null ? "none" : percent(p));

// DESIGN.md §3.6: derived on every read, never stored; silent without current threat data
export function rankChangeNote(
  then: RankSide,
  now: RankSide,
  available: ThreatAvailability,
): RankChange | null {
  if (!available.kev || !available.epss) return null;
  const from = { tier: then.tier, epss: then.threat.epss?.probability ?? null };
  const to = { tier: now.tier, epss: now.threat.epss?.probability ?? null };
  const tierMoved = from.tier !== to.tier;
  const epssMoved = Math.abs((to.epss ?? 0) - (from.epss ?? 0)) >= EPSS_NOTE_DELTA - EPSILON;
  if (!tierMoved && !epssMoved) return null;
  const parts: string[] = [];
  if (tierMoved && to.tier === "malicious") parts.push("marked malicious");
  else if (tierMoved && from.tier === "malicious") parts.push("no longer marked malicious");
  else if (tierMoved && to.tier === "kev") {
    const date = now.threat.kev?.dateAdded;
    parts.push(date === undefined ? "added to KEV" : `added to KEV on ${date}`);
  } else if (tierMoved && from.tier === "kev") parts.push("removed from KEV");
  const byEpss = [from.tier, to.tier].every((t) => t === "likely_exploited" || t === "other");
  if (epssMoved || (tierMoved && parts.length === 0 && byEpss)) {
    parts.push(`EPSS ${epssWord(from.epss)} → ${epssWord(to.epss)}`);
  }
  if (parts.length === 0) parts.push(`${TIER_NAMES[from.tier]} → ${TIER_NAMES[to.tier]}`);
  return { text: `Rank changed: ${parts.join("; ")}`, from, to };
}
