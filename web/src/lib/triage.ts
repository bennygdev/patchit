import type { Tier } from "@patchit/core/api/common";
import type { FindingView } from "@patchit/core/api/findings";
import { percent } from "@patchit/core/findings/format";
import { LIKELY_EXPLOITED_EPSS, TIER_ORDER } from "@patchit/core/findings/tier";

const stubWords: Record<Tier, string> = {
  malicious: "malicious",
  kev: "exploited",
  leaked_secret: "secret",
  likely_exploited: "likely exploited",
  other: "other",
};

// The word on a tag's stub; the likely-exploited tier shows its EPSS score instead
export function stubWord(tier: Tier, epss: number | null): string {
  if (tier === "likely_exploited" && epss !== null) return `EPSS ${percent(epss)}`;
  return stubWords[tier];
}

export const tierName: Record<Tier, string> = {
  malicious: "malicious",
  kev: "known exploited",
  leaked_secret: "leaked secret",
  likely_exploited: "likely exploited",
  other: "other",
};

const lineWords: Record<Tier, readonly [string, string]> = {
  malicious: ["malicious", "malicious"],
  kev: ["exploited", "exploited"],
  leaked_secret: ["leaked secret", "leaked secrets"],
  likely_exploited: ["likely exploited", "likely exploited"],
  other: ["other", "other"],
};

export const lineWord = (tier: Tier, count: number): string => lineWords[tier][count === 1 ? 0 : 1];

export type Segment = { tier: Tier; count: number; grow: number };

// Widths are shared out in 24ths, so each segment maps to one of a fixed set of grow classes
export const GROW_STEPS = 24;

// Tiers with a count, in tier order, each with its share of the width; empty tiers left out
export function tierSegments(counts: Readonly<Partial<Record<Tier, number>>>): Segment[] {
  const total = TIER_ORDER.reduce((sum, tier) => sum + (counts[tier] ?? 0), 0);
  return TIER_ORDER.flatMap((tier) => {
    const count = counts[tier] ?? 0;
    if (count === 0) return [];
    return [{ tier, count, grow: Math.max(1, Math.round((count / total) * GROW_STEPS)) }];
  });
}

// The triage line: open findings (the ones with a rank) counted per tier
export function triageSegments(findings: readonly Pick<FindingView, "tier" | "rank">[]): Segment[] {
  const counts: Partial<Record<Tier, number>> = {};
  for (const f of findings) {
    if (f.rank !== null) counts[f.tier] = (counts[f.tier] ?? 0) + 1;
  }
  return tierSegments(counts);
}

// A segment in words, as the strip's label and tooltip say it: "2 leaked secrets"
export const segmentText = (s: Segment): string =>
  `${s.count} ${s.tier === "leaked_secret" ? lineWord(s.tier, s.count) : tierName[s.tier]}`;

export function stripLabel(segments: readonly Segment[]): string {
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  return `${total} open: ${segments.map(segmentText).join(", ")}`;
}

export const EPSS_GAUGE_FLOOR = 0.001;

// An EPSS score's place on the gauge, 0 to 100: log scales either side of the 5% line at 50
export function gaugePosition(probability: number): number {
  if (probability <= EPSS_GAUGE_FLOOR) return 0;
  if (probability >= 1) return 100;
  const line = LIKELY_EXPLOITED_EPSS;
  const half =
    probability < line
      ? Math.log10(probability / EPSS_GAUGE_FLOOR) / Math.log10(line / EPSS_GAUGE_FLOOR)
      : 1 + Math.log10(probability / line) / Math.log10(1 / line);
  return Math.round(half * 500) / 10;
}

// Ten cells, one per point of a 0–10 score, rounded to the nearest point
export function ladderCells(score: number | null): { point: number; filled: boolean }[] {
  const filled = score === null ? 0 : Math.min(10, Math.max(0, Math.round(score)));
  return Array.from({ length: 10 }, (_, i) => ({ point: i + 1, filled: i < filled }));
}

export type Moved = { direction: "up" | "down"; text: string };

// A rank-change note as "Moved up: …": a better tier is up, and within a tier a higher EPSS
export function movedNote(change: NonNullable<FindingView["rankChange"]>): Moved {
  const from = TIER_ORDER.indexOf(change.from.tier);
  const to = TIER_ORDER.indexOf(change.to.tier);
  const up = from !== to ? to < from : (change.to.epss ?? 0) > (change.from.epss ?? 0);
  const direction = up ? "up" : "down";
  return { direction, text: `Moved ${direction}: ${change.text.replace(/^Rank changed: /, "")}` };
}
