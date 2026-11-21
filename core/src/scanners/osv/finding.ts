import { TITLE_MAX } from "../../api/findings.ts";
import type { MergedGroup } from "../../findings/aliases.ts";
import { fingerprintOf } from "../../findings/fingerprint.ts";
import { type ReportedFinding, reportedFinding } from "../../findings/schema.ts";
import { packageSeverity } from "../../findings/severity.ts";
import { stripControl } from "../run/output.ts";
import { clipText } from "./advisories.ts";
import type { OsvVulnerability } from "./report-schema.ts";
import { type AdvisoryRanges, fixedVersionsOf, keepRanges } from "./versions.ts";

export type PackageKey = { path: string; ecosystem: string; name: string; version: string };

export type GroupInput = {
  key: PackageKey;
  merged: MergedGroup;
  // OSV-Scanner's max_severity of every source group folded into this one
  maxSeverities: readonly (number | null)[];
  records: ReadonlyMap<string, OsvVulnerability>;
  scanner: { name: string; version: string };
};

export type BuiltFinding = { finding: ReportedFinding; ranges: AdvisoryRanges[] };

const baseEcosystem = (ecosystem: string) => ecosystem.split(":")[0] ?? ecosystem;

function affectsPackage(vuln: OsvVulnerability, key: PackageKey) {
  return (vuln.affected ?? []).filter(
    (entry) =>
      entry.package !== undefined &&
      baseEcosystem(entry.package.ecosystem) === baseEcosystem(key.ecosystem) &&
      entry.package.name.toLowerCase() === key.name.toLowerCase(),
  );
}

export function rangesFor(records: readonly OsvVulnerability[], key: PackageKey): AdvisoryRanges[] {
  return records.map((vuln) => ({
    id: vuln.id,
    ranges: keepRanges(affectsPackage(vuln, key).flatMap((entry) => entry.ranges ?? [])),
  }));
}

// The raw summary, one line and clipped; the pipeline cleans it further (DESIGN.md §9.4)
export function titleOf(merged: MergedGroup, records: readonly OsvVulnerability[]): string {
  const byId = new Map(records.map((vuln) => [vuln.id, vuln]));
  const ordered = [merged.primaryId, ...merged.recordIds.filter((id) => id !== merged.primaryId)];
  const candidates = [
    ...ordered.map((id) => byId.get(id)?.summary),
    ...ordered.map((id) => byId.get(id)?.details),
  ];
  for (const candidate of candidates) {
    const line = oneLine(candidate ?? "");
    if (line.length > 0) return clipText(line, TITLE_MAX).trimEnd();
  }
  return merged.primaryId;
}

const oneLine = (text: string) => stripControl(text).replace(/\s+/g, " ").trim();

function highest(scores: readonly (number | null)[]): number | null {
  const known = scores.filter((score) => score !== null);
  return known.length === 0 ? null : Math.max(...known);
}

// DESIGN.md §3.1 to §3.4: one merged alias group on one package version in one file
export function buildFinding(input: GroupInput): BuiltFinding | null {
  const { key, merged } = input;
  const records = merged.recordIds
    .map((id) => input.records.get(id))
    .filter((vuln) => vuln !== undefined);
  const malicious = merged.ids.some((id) => id.startsWith("MAL-"));
  const ranges = rangesFor(records, key);
  const fingerprint = fingerprintOf({ kind: "package", ...key, primaryId: merged.primaryId });
  if (!fingerprint.ok) return null;
  const finding = {
    fingerprint: fingerprint.value,
    kind: "package" as const,
    lanes: ["osv" as const],
    scanner: input.scanner,
    primaryId: merged.primaryId,
    ids: merged.ids,
    title: titleOf(merged, records),
    location: { path: key.path, line: null, endLine: null },
    package: {
      ecosystem: key.ecosystem,
      name: key.name,
      version: key.version,
      fixedVersions: fixedVersionsOf(
        key.version,
        ranges.flatMap((advisory) => advisory.ranges),
      ),
      malicious,
    },
    secret: null,
    workflow: null,
    severity: packageSeverity({
      malicious,
      maxSeverity: highest(input.maxSeverities),
      advisoryLabels: records
        .map((vuln) => vuln.database_specific?.severity)
        .filter((label) => label !== undefined),
    }),
    threatAtScan: { kev: null, epss: null },
    suppressedInCode: null,
  };
  const checked = reportedFinding.safeParse(finding);
  return checked.success ? { finding: checked.data, ranges } : null;
}
