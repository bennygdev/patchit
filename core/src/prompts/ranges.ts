import { z } from "zod";
import { compareSemver, parseSemver, type SemVer } from "./semver.ts";

const text = z.string().min(1).max(200);

const event = z.object({
  introduced: text.optional(),
  fixed: text.optional(),
  last_affected: text.optional(),
  limit: text.optional(),
});

const range = z.object({
  type: z.string().min(1).max(50),
  events: z.array(event).max(1000),
});

// The part of an OSV record the fix target needs (OSV schema: affected[].ranges and versions)
export const osvTargetAdvisory = z.object({
  id: z.string().min(1).max(100),
  affected: z
    .array(
      z.object({
        package: z.object({ ecosystem: text, name: z.string().min(1).max(300) }).optional(),
        ranges: z.array(range).max(1000).optional(),
        versions: z.array(text).max(100_000).optional(),
      }),
    )
    .max(1000)
    .optional(),
});
export type OsvTargetAdvisory = z.infer<typeof osvTargetAdvisory>;
type Affected = NonNullable<OsvTargetAdvisory["affected"]>[number];
type Range = z.infer<typeof range>;

type Bound = { kind: "fixed" | "last_affected" | "limit"; version: SemVer };
export type Interval = { start: SemVer | null; end: Bound | null };

function normalisedName(ecosystem: string, name: string): string {
  if (ecosystem === "PyPI") return name.toLowerCase().replace(/[-_.]+/g, "-");
  if (ecosystem === "crates.io") return name.toLowerCase().replaceAll("_", "-");
  return name;
}

const baseEcosystem = (ecosystem: string): string => ecosystem.split(":")[0] ?? ecosystem;

// The affected entries for one package; an advisory with a single entry is taken as is
export function entriesFor(
  advisory: OsvTargetAdvisory,
  pkg: { ecosystem: string; name: string },
): Affected[] {
  const all = advisory.affected ?? [];
  const wanted = normalisedName(pkg.ecosystem, pkg.name);
  const matching = all.filter(
    (a) =>
      a.package !== undefined &&
      baseEcosystem(a.package.ecosystem) === baseEcosystem(pkg.ecosystem) &&
      normalisedName(pkg.ecosystem, a.package.name) === wanted,
  );
  return matching.length > 0 || all.length !== 1 ? matching : all;
}

type Point = { version: SemVer | null; kind: keyof z.infer<typeof event> };

function pointsOf(r: Range): Point[] | null {
  const points: Point[] = [];
  for (const e of r.events) {
    for (const kind of ["introduced", "fixed", "last_affected", "limit"] as const) {
      const v = e[kind];
      if (v === undefined) continue;
      if (kind === "introduced" && v === "0") {
        points.push({ version: null, kind });
        continue;
      }
      const parsed = parseSemver(v);
      if (parsed === null) return null;
      points.push({ version: parsed, kind });
    }
  }
  return points;
}

const comparePoints = (a: Point, b: Point): number =>
  a.version === null
    ? b.version === null
      ? 0
      : -1
    : b.version === null
      ? 1
      : compareSemver(a.version, b.version);

// OSV's evaluation, as intervals: each introduced opens one, the next bound closes it
export function semverIntervals(r: Range): Interval[] | null {
  const points = pointsOf(r);
  if (points === null) return null;
  points.sort(comparePoints);
  const intervals: Interval[] = [];
  let open: SemVer | null | undefined;
  for (const p of points) {
    if (p.kind === "introduced") {
      if (open === undefined) open = p.version;
    } else if (open !== undefined && p.version !== null) {
      intervals.push({ start: open, end: { kind: p.kind, version: p.version } });
      open = undefined;
    }
  }
  if (open !== undefined) intervals.push({ start: open, end: null });
  return intervals;
}

export function contains(interval: Interval, v: SemVer): boolean {
  if (interval.start !== null && compareSemver(v, interval.start) < 0) return false;
  const end = interval.end;
  if (end === null) return true;
  const c = compareSemver(v, end.version);
  return end.kind === "last_affected" ? c <= 0 : c < 0;
}

export type AdvisoryRanges = { id: string; intervals: Interval[]; versions: ReadonlySet<string> };

// SEMVER ranges only; null when the advisory has another kind, or no range at all, for the package
export function comparableRanges(
  advisory: OsvTargetAdvisory,
  pkg: { ecosystem: string; name: string },
): AdvisoryRanges | null {
  const entries = entriesFor(advisory, pkg);
  const intervals: Interval[] = [];
  const versions = new Set<string>();
  for (const entry of entries) {
    for (const v of entry.versions ?? []) versions.add(v);
    for (const r of entry.ranges ?? []) {
      if (r.type === "GIT") continue;
      if (r.type !== "SEMVER") return null;
      const found = semverIntervals(r);
      if (found === null) return null;
      intervals.push(...found);
    }
  }
  return intervals.length === 0 ? null : { id: advisory.id, intervals, versions };
}

export function affects(ranges: AdvisoryRanges, v: SemVer): boolean {
  if (ranges.versions.has(v.raw) || ranges.versions.has(v.raw.replace(/^v/, ""))) return true;
  return ranges.intervals.some((i) => contains(i, v));
}

export function fixedVersionsOf(ranges: AdvisoryRanges): SemVer[] {
  return ranges.intervals.flatMap((i) => (i.end?.kind === "fixed" ? [i.end.version] : []));
}
