import type { OsvRange } from "./report-schema.ts";

export type RangeType = "SEMVER" | "ECOSYSTEM";
export type RangeEvent = {
  introduced?: string;
  fixed?: string;
  lastAffected?: string;
  limit?: string;
};
export type VersionRange = { type: RangeType; events: RangeEvent[] };

// One advisory's ranges for one package, for the fix target (DESIGN.md §9.5)
export type AdvisoryRanges = { id: string; ranges: VersionRange[] };

export const MAX_RANGES = 50;
export const MAX_EVENTS = 100;
const VERSION_MAX = 100;

type Semver = { core: number[]; pre: string[] };

// OSV's SEMVER type: major.minor.patch, an optional pre-release, build metadata ignored
const SEMVER = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseSemver(version: string): Semver | null {
  const match = SEMVER.exec(version);
  if (match === null) return null;
  const core = [match[1], match[2], match[3]].map((part) => Number(part ?? "0"));
  if (!core.every(Number.isSafeInteger)) return null;
  return { core, pre: match[4] === undefined ? [] : match[4].split(".") };
}

function comparePre(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) return Number(x) - Number(y);
    if (xNum !== yNum) return xNum ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function compareSemver(a: string, b: string): number | null {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (x === null || y === null) return null;
  for (let i = 0; i < 3; i++) {
    const diff = (x.core[i] ?? 0) - (y.core[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return Math.sign(comparePre(x.pre, y.pre));
}

const usable = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0 && value.length <= VERSION_MAX;

// GIT ranges hold commit IDs, not versions, so only SEMVER and ECOSYSTEM ranges are kept
export function keepRanges(ranges: readonly OsvRange[]): VersionRange[] {
  const kept: VersionRange[] = [];
  for (const range of ranges) {
    if (range.type !== "SEMVER" && range.type !== "ECOSYSTEM") continue;
    const events: RangeEvent[] = [];
    for (const event of range.events.slice(0, MAX_EVENTS)) {
      const out: RangeEvent = {};
      if (usable(event.introduced)) out.introduced = event.introduced;
      if (usable(event.fixed)) out.fixed = event.fixed;
      if (usable(event.last_affected)) out.lastAffected = event.last_affected;
      if (usable(event.limit)) out.limit = event.limit;
      if (Object.keys(out).length > 0) events.push(out);
    }
    kept.push({ type: range.type, events });
    if (kept.length === MAX_RANGES) break;
  }
  return kept;
}

// DESIGN.md §3.1: every fixed version above the installed one. ECOSYSTEM ranges aren't
// compared in v0.1 (§9.5), so all their fixed versions are listed after the SEMVER ones.
export function fixedVersionsOf(installed: string, ranges: readonly VersionRange[]): string[] {
  const semver = new Set<string>();
  const other = new Set<string>();
  for (const range of ranges) {
    for (const event of range.events) {
      if (event.fixed === undefined) continue;
      if (range.type === "ECOSYSTEM") {
        other.add(event.fixed);
        continue;
      }
      const order = compareSemver(event.fixed, installed);
      if (order === null) other.add(event.fixed);
      else if (order > 0) semver.add(event.fixed);
    }
  }
  const sorted = [...semver].sort((a, b) => compareSemver(a, b) ?? 0);
  return [...sorted, ...[...other].filter((version) => !semver.has(version))];
}
