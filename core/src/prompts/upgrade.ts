import { compareSemver, parseSemver, type SemVer } from "../findings/semver.ts";
import {
  type AdvisoryRanges,
  affects,
  comparableRanges,
  contains,
  entriesFor,
  fixedVersionsOf,
  type OsvTargetAdvisory,
} from "./ranges.ts";

export const MAX_FIXED_VERSIONS = 100;

export type UpgradePackage = { ecosystem: string; name: string; version: string };

export type UpgradePlan =
  | {
      comparable: true;
      from: SemVer;
      ranges: readonly AdvisoryRanges[];
      first: SemVer | null;
      fixedVersions: readonly SemVer[];
    }
  | { comparable: false; fixedVersions: string[] };

const maxOf = (versions: readonly SemVer[]): SemVer | null =>
  versions.reduce<SemVer | null>((m, v) => (m === null || compareSemver(v, m) > 0 ? v : m), null);

const minOf = (versions: readonly SemVer[]): SemVer | null =>
  versions.reduce<SemVer | null>((m, v) => (m === null || compareSemver(v, m) < 0 ? v : m), null);

// DESIGN.md §9.5: the fix of the range holding the installed version, else the lowest fix above it
function candidateOf(r: AdvisoryRanges, from: SemVer): SemVer | null {
  const holding = r.intervals.filter((i) => contains(i, from));
  const fixes = holding.flatMap((i) => (i.end?.kind === "fixed" ? [i.end.version] : []));
  if (holding.length > 0 && fixes.length === holding.length) return maxOf(fixes);
  return minOf(fixedVersionsOf(r).filter((v) => compareSemver(v, from) > 0));
}

// Moves a version past every range still covering it, as far as those ranges have fixes
export function settle(ranges: readonly AdvisoryRanges[], start: SemVer): SemVer {
  let current = start;
  const limit = ranges.reduce((n, r) => n + r.intervals.length, 1);
  for (let step = 0; step < limit; step++) {
    const covering = ranges.flatMap((r) => r.intervals.filter((i) => contains(i, current)));
    const next = maxOf(covering.flatMap((i) => (i.end?.kind === "fixed" ? [i.end.version] : [])));
    if (next === null || compareSemver(next, current) <= 0) break;
    current = next;
  }
  return current;
}

export function stillAffecting(ranges: readonly AdvisoryRanges[], v: SemVer): string[] {
  return ranges.filter((r) => affects(r, v)).map((r) => r.id);
}

function distinctSorted(versions: readonly SemVer[]): SemVer[] {
  const sorted = [...versions].sort(compareSemver);
  return sorted.filter((v, i) => {
    const prev = sorted[i - 1];
    return prev === undefined || compareSemver(prev, v) !== 0;
  });
}

// Only the package's own affected entries: another package's fixes say nothing about this one
function rawFixedVersions(
  pkg: UpgradePackage,
  advisories: readonly OsvTargetAdvisory[],
  extra: readonly string[],
) {
  const seen = new Set<string>();
  for (const a of advisories) {
    for (const entry of entriesFor(a, pkg)) {
      for (const r of entry.ranges ?? []) {
        for (const e of r.events) if (e.fixed !== undefined) seen.add(e.fixed);
      }
    }
  }
  for (const v of extra) seen.add(v);
  return [...seen].filter((v) => v.length <= 100).slice(0, MAX_FIXED_VERSIONS);
}

// DESIGN.md §9.5, locally: the lowest version that clears every advisory, checked on all ranges
export function planUpgrade(
  pkg: UpgradePackage,
  advisories: readonly OsvTargetAdvisory[],
  findingFixes: readonly string[],
): UpgradePlan {
  const from = parseSemver(pkg.version);
  const ranges = advisories.map((a) => comparableRanges(a, pkg));
  const usable = ranges.filter((r): r is AdvisoryRanges => r !== null);
  if (from === null || usable.length === 0 || usable.length !== ranges.length) {
    return { comparable: false, fixedVersions: rawFixedVersions(pkg, advisories, findingFixes) };
  }
  const candidates = usable.map((r) => candidateOf(r, from)).filter((v) => v !== null);
  const highest = maxOf(candidates);
  const fixedVersions = distinctSorted(usable.flatMap(fixedVersionsOf)).slice(
    0,
    MAX_FIXED_VERSIONS,
  );
  return {
    comparable: true,
    from,
    ranges: usable,
    first: highest === null ? null : settle(usable, highest),
    fixedVersions,
  };
}

export type ComparablePlan = Extract<UpgradePlan, { comparable: true }>;

// The next fixed version above `after`, settled, for a retry past a malicious-package record
export function nextCandidate(plan: ComparablePlan, after: SemVer): SemVer | null {
  const next = plan.fixedVersions.find((v) => compareSemver(v, after) > 0);
  return next === undefined ? null : settle(plan.ranges, next);
}

// DESIGN.md §9.5: advisories OSV reports on a target join the plan, so later moves clear them too
export function withReported(
  plan: ComparablePlan,
  pkg: UpgradePackage,
  reported: readonly OsvTargetAdvisory[],
): ComparablePlan {
  const known = new Set(plan.ranges.map((r) => r.id));
  const added = reported
    .filter((a) => !known.has(a.id))
    .map((a) => comparableRanges(a, pkg))
    .filter((r): r is AdvisoryRanges => r !== null);
  if (added.length === 0) return plan;
  const ranges = [...plan.ranges, ...added];
  const fixedVersions = distinctSorted([
    ...plan.fixedVersions,
    ...added.flatMap(fixedVersionsOf),
  ]).slice(0, MAX_FIXED_VERSIONS);
  return { ...plan, ranges, fixedVersions };
}

// The smallest version past every range still covering `target`, or null when none moves it on
export function movedOn(plan: ComparablePlan, target: SemVer): SemVer | null {
  const next = settle(plan.ranges, target);
  return compareSemver(next, target) > 0 ? next : null;
}
