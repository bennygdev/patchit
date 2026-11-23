import type { Lifecycle, ReopenReason, Tier, TierCounts, Triage } from "../api/common.ts";
import type { RankReason } from "../api/findings.ts";
import type { DoneView, Ignore } from "../api/triage.ts";
import type { ThreatLookup } from "../threat/lookup.ts";
import { type AiSuggestion, aiSuggestionFor, type UnitExplanation } from "./ai-suggestion.ts";
import { isNewSinceBaseline, isNewSinceLast } from "./baseline.ts";
import { doneOf, type PastScan, type ScanRun } from "./done.ts";
import { ignoreState } from "./ignores.ts";
import { createMatchIndex, type MatchIndex } from "./match.ts";
import { assignRanks, compareRank } from "./rank.ts";
import { type RankChange, rankChangeNote } from "./rank-change.ts";
import type { StoredFinding } from "./schema.ts";
import { readLifecycle, TAB_ORDER, type Tab, tabOf, triageOf } from "./tabs.ts";
import {
  availabilityOf,
  readThreat,
  type Threat,
  type ThreatAvailability,
  tierOf,
} from "./tier.ts";
import { isResolved, recordsFor, type TriageFile } from "./triage.ts";
import { buildUnits, type Unit, unitIdOf, unitKeyOf } from "./units.ts";
import { whyThisRank } from "./why.ts";

export type ReadInput = {
  // The scan being read, and the repository's finished scan before it (null for the first)
  findings: readonly StoredFinding[];
  previous: readonly StoredFinding[] | null;
  baseline: readonly StoredFinding[] | null;
  triage: TriageFile;
  explanations: ReadonlyMap<string, UnitExplanation>;
  lookup: ThreatLookup | null;
  now: Date;
  // The scan's status, start and lanes, which settle a "Mark done"; without it marks wait
  run?: ScanRun | null;
  // The repository's finished scans up to this one; one that found a marked finding gone ends it
  past?: readonly PastScan[];
};

export type EvaluatedFinding = {
  finding: StoredFinding;
  unitKey: string;
  unitId: string;
  tier: Tier;
  threat: Threat;
  why: RankReason[];
  rank: number | null;
  rankChange: RankChange | null;
  lifecycle: Lifecycle;
  reopenReason: ReopenReason | null;
  tab: Tab;
  triage: Triage;
  ignore: Ignore | null;
  done: DoneView | null;
  aiSuggestion: AiSuggestion | null;
  newSinceLast: boolean;
  newSinceBaseline: boolean;
};

export type TabCounts = Record<Tab, number> & { provisionallyIgnored: number };
export type SummaryCounts = {
  open: number;
  newSinceLast: number;
  malicious: number;
  kev: number;
  tiers: TierCounts;
};

function tierCountsOf(open: readonly EvaluatedFinding[]): TierCounts {
  const tiers: TierCounts = {
    malicious: 0,
    kev: 0,
    leaked_secret: 0,
    likely_exploited: 0,
    other: 0,
  };
  for (const e of open) tiers[e.tier] += 1;
  return tiers;
}

export type ReadResult = {
  // Open findings in rank order, then Ignored, Suppressed in code and Fixed
  findings: EvaluatedFinding[];
  units: Unit[];
  counts: TabCounts;
  summary: SummaryCounts;
  // Both false is DESIGN.md §3.5's "KEV and EPSS not available"
  threatAvailable: ThreatAvailability;
};

type Draft = Omit<EvaluatedFinding, "rank" | "aiSuggestion">;

function evaluateOne(f: StoredFinding, input: ReadInput, ctx: Context): Draft {
  const threat = readThreat(f.ids, input.lookup);
  const tier = tierOf(f, threat);
  const ignore = ignoreState(recordsFor(f, input.triage.ignores), f, tier, input.now);
  const resolved = isResolved(f, input.triage.resolutions);
  const read = readLifecycle(f.lifecycle, resolved, ignore.lapse);
  const suppressed = f.suppressedInCode !== null;
  const activeIgnore = ignore.active;
  const unitKey = unitKeyOf(f);
  // DESIGN.md §3.6: against the previous finished scan, or this scan when it's the only one
  const then = ctx.previous?.best(f) ?? f;
  const tab = tabOf({ lifecycle: read.lifecycle, suppressed, activeIgnore });
  return {
    finding: f,
    unitKey,
    unitId: unitIdOf(unitKey),
    tier,
    threat,
    why: whyThisRank({ ...f, tier, threat }),
    rankChange: rankChangeNote(
      { tier: tierOf(then, then.threatAtScan), threat: then.threatAtScan },
      { tier, threat },
      ctx.available,
    ),
    lifecycle: read.lifecycle,
    reopenReason: read.reopenReason,
    tab,
    triage: triageOf({ suppressed, activeIgnore }),
    ignore: ignore.shown,
    done: doneOf(f, tab, input.triage.doneMarks, input.run ?? null, input.past ?? []),
    newSinceLast: isNewSinceLast(read.lifecycle, f.notChecked),
    newSinceBaseline: isNewSinceBaseline(f, ctx.baseline),
  };
}

type Context = {
  available: ThreatAvailability;
  previous: MatchIndex<StoredFinding> | null;
  baseline: MatchIndex<StoredFinding> | null;
};

function orderOf(a: EvaluatedFinding, b: EvaluatedFinding): number {
  const tab = TAB_ORDER.indexOf(a.tab) - TAB_ORDER.indexOf(b.tab);
  if (tab !== 0) return tab;
  return compareRank(
    { ...a.finding, tier: a.tier, threat: a.threat },
    { ...b.finding, tier: b.tier, threat: b.threat },
  );
}

// DESIGN.md §3.5 to §3.13 at read time: threat joined now, triage applied, nothing stored
export function readFindings(input: ReadInput): ReadResult {
  const ctx: Context = {
    available: availabilityOf(input.lookup),
    previous: input.previous === null ? null : createMatchIndex(input.previous),
    baseline: input.baseline === null ? null : createMatchIndex(input.baseline),
  };
  const drafts = input.findings.map((f) => evaluateOne(f, input, ctx));
  const open = drafts.filter((d) => d.tab === "open");
  const ranks = assignRanks(open.map((d) => ({ ...d.finding, tier: d.tier, threat: d.threat })));
  const findings: EvaluatedFinding[] = drafts.map((d) => {
    const rank = d.tab === "open" ? (ranks.get(d.finding.fingerprint) ?? null) : null;
    const explanation = input.explanations.get(d.unitId) ?? null;
    const aiSuggestion =
      d.tab === "open"
        ? aiSuggestionFor(d.finding, explanation, input.triage.dismissedSuggestions)
        : null;
    return { ...d, rank, aiSuggestion };
  });
  findings.sort(orderOf);
  const openFindings = findings.filter((e) => e.tab === "open");
  const units = buildUnits(
    openFindings.flatMap((e) => (e.rank === null ? [] : [{ ...e.finding, rank: e.rank }])),
  );
  const count = (tab: Tab): number => findings.filter((e) => e.tab === tab).length;
  return {
    findings,
    units,
    counts: {
      open: openFindings.length,
      ignored: count("ignored"),
      suppressed: count("suppressed"),
      fixed: count("fixed"),
      provisionallyIgnored: openFindings.filter((e) => e.aiSuggestion !== null).length,
    },
    summary: {
      open: openFindings.length,
      newSinceLast: openFindings.filter((e) => e.newSinceLast).length,
      malicious: openFindings.filter((e) => e.tier === "malicious").length,
      kev: openFindings.filter((e) => e.tier === "kev").length,
      tiers: tierCountsOf(openFindings),
    },
    threatAvailable: ctx.available,
  };
}
