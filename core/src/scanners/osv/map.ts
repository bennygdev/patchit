import type { AdvisoryRecord } from "../../api/findings.ts";
import { mergeAliasGroups } from "../../findings/aliases.ts";
import type { ReportedFinding } from "../../findings/schema.ts";
import { advisoryRecordOf, isAdvisoryId } from "./advisories.ts";
import { buildFinding, type PackageKey } from "./finding.ts";
import { DROP_NOTES, type DropReason, scanPathOf } from "./paths.ts";
import type { OsvGroup, OsvPackageEntry, OsvReport, OsvVulnerability } from "./report-schema.ts";
import type { AdvisoryRanges } from "./versions.ts";

// DESIGN.md §12.3 (default): advisory records kept per scan
export const MAX_ADVISORIES = 5000;

export type MapContext = {
  scanRoot: string;
  platform: NodeJS.Platform;
  scanner: { name: string; version: string };
};

export type MappedReport = {
  findings: ReportedFinding[];
  advisories: Record<string, AdvisoryRecord>;
  // Each finding's advisory ranges for its package, by fingerprint, for the fix target
  ranges: Record<string, AdvisoryRanges[]>;
  notes: string[];
};

type PackageDrop = "no_version" | "too_long" | "no_id" | "invalid";

const PACKAGE_NOTES: Readonly<Record<PackageDrop, string>> = {
  no_version: "OSV-Scanner gave no version",
  too_long: "its ecosystem, name or version is too long to keep",
  no_id: "none of its advisory IDs is usable",
  invalid: "it couldn't be made into a finding",
};

type SourceGroup = { recordIds: string[]; aliases: string[]; maxSeverity: number | null };
type Bucket = { key: PackageKey; groups: SourceGroup[]; records: Map<string, OsvVulnerability> };

function scoreOf(text: string | undefined): number | null {
  if (text === undefined || text.trim() === "") return null;
  const score = Number(text);
  return Number.isFinite(score) && score >= 0 && score <= 10 ? score : null;
}

function packageKey(path: string, entry: OsvPackageEntry): PackageKey | PackageDrop {
  const { name, version, ecosystem, commit } = entry.package;
  // A git submodule has a commit and no version (DESIGN.md §2.4)
  const at = version !== undefined && version !== "" ? version : commit;
  const eco = ecosystem !== undefined && ecosystem !== "" ? ecosystem : at === commit ? "GIT" : "";
  if (at === undefined || at === "" || eco === "" || name === "") return "no_version";
  if (eco.length > 50 || name.length > 300 || at.length > 100) return "too_long";
  return { path, ecosystem: eco, name, version: at };
}

function sourceGroup(group: OsvGroup): SourceGroup {
  return {
    recordIds: group.ids.filter(isAdvisoryId),
    aliases: (group.aliases ?? []).filter(isAdvisoryId),
    maxSeverity: scoreOf(group.max_severity),
  };
}

const count = <T extends string>(counts: Map<T, number>, reason: T) =>
  counts.set(reason, (counts.get(reason) ?? 0) + 1);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function collect(report: OsvReport, ctx: MapContext) {
  const buckets = new Map<string, Bucket>();
  const pathDrops = new Map<DropReason, number>();
  const packageDrops = new Map<PackageDrop, number>();
  for (const result of report.results ?? []) {
    const path = scanPathOf(result.source.path, ctx.scanRoot, ctx.platform);
    if (!path.ok) {
      count(pathDrops, path.reason);
      continue;
    }
    for (const entry of result.packages ?? []) {
      const key = packageKey(path.path, entry);
      if (typeof key === "string") {
        count(packageDrops, key);
        continue;
      }
      const id = JSON.stringify([key.path, key.ecosystem, key.name, key.version]);
      const bucket: Bucket = buckets.get(id) ?? { key, groups: [], records: new Map() };
      for (const group of (entry.groups ?? []).map(sourceGroup)) {
        if (group.recordIds.length === 0) count(packageDrops, "no_id");
        else bucket.groups.push(group);
      }
      for (const vuln of entry.vulnerabilities ?? []) {
        if (!bucket.records.has(vuln.id)) bucket.records.set(vuln.id, vuln);
      }
      buckets.set(id, bucket);
    }
  }
  return { buckets, pathDrops, packageDrops };
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function compareFindings(a: ReportedFinding, b: ReportedFinding): number {
  const [x, y] = [a.package, b.package];
  if (x === null || y === null) return 0;
  return (
    compareText(a.location.path, b.location.path) ||
    compareText(x.ecosystem, y.ecosystem) ||
    compareText(x.name, y.name) ||
    compareText(x.version, y.version) ||
    compareText(a.primaryId, b.primaryId)
  );
}

// DESIGN.md §3.3, §5.5: one finding per merged alias group, per package version, per lockfile
export function mapReport(report: OsvReport, ctx: MapContext): MappedReport {
  const { buckets, pathDrops, packageDrops } = collect(report, ctx);
  const findings: ReportedFinding[] = [];
  const ranges: Record<string, AdvisoryRanges[]> = {};
  const advisories: Record<string, AdvisoryRecord> = {};
  let advisoryCount = 0;
  let advisoriesCut = false;
  for (const bucket of buckets.values()) {
    for (const merged of mergeAliasGroups(bucket.groups)) {
      const sources = bucket.groups.filter((g) =>
        g.recordIds.some((id) => merged.recordIds.includes(id)),
      );
      const built = buildFinding({
        key: bucket.key,
        merged,
        maxSeverities: sources.map((g) => g.maxSeverity),
        records: bucket.records,
        scanner: ctx.scanner,
      });
      if (built === null) {
        count(packageDrops, "invalid");
        continue;
      }
      findings.push(built.finding);
      ranges[built.finding.fingerprint] = built.ranges;
      for (const id of merged.recordIds) {
        const vuln = bucket.records.get(id);
        if (vuln === undefined || Object.hasOwn(advisories, id)) continue;
        if (advisoryCount === MAX_ADVISORIES) {
          advisoriesCut = true;
          continue;
        }
        const record = advisoryRecordOf(vuln);
        if (record === null) continue;
        advisories[id] = record;
        advisoryCount++;
      }
    }
  }
  const notes = [
    ...[...pathDrops].map(
      ([reason, n]) => `Left out ${plural(n, "OSV-Scanner result")}: ${DROP_NOTES[reason]}.`,
    ),
    ...[...packageDrops].map(
      ([reason, n]) =>
        `Left out ${plural(n, "package")} from OSV-Scanner: ${PACKAGE_NOTES[reason]}.`,
    ),
    ...(advisoriesCut ? [`Kept the first ${MAX_ADVISORIES} advisory records in full.`] : []),
  ];
  return { findings: findings.sort(compareFindings), advisories, ranges, notes };
}
