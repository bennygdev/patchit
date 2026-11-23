import type { Explanation } from "../api/ai.ts";
import type { ScannerTool, SourceKind } from "../api/common.ts";
import type { AdvisoryRecord } from "../api/finding-detail.ts";
import type { Target } from "../api/findings.ts";
import type { EvaluatedFinding, ReadResult } from "../findings/evaluate.ts";
import type { ThreatAvailability } from "../findings/tier.ts";
import type { Unit } from "../findings/units.ts";

export type ExcerptRange = { startLine: number; endLine: number; text: string };
// DESIGN.md §12.3: what the scan stored for a finding, already cleaned and redacted
export type StoredExcerpt = { ranges: readonly ExcerptRange[] } | { error: string };

export type AdvisoryText = Pick<AdvisoryRecord, "id" | "summary" | "details">;

export type PromptScan = {
  startedAt: string;
  source: { kind: SourceKind; label: string };
  repoConfigs: readonly { path: string; scanner: ScannerTool }[];
  advisories: Readonly<Record<string, AdvisoryText>>;
  // Keyed by finding fingerprint, never by path
  excerpts: Readonly<Record<string, StoredExcerpt>>;
  targets: Readonly<Record<string, readonly Target[]>>;
};

export type PromptFinding = Pick<EvaluatedFinding, "finding" | "threat" | "rank">;

export type SecretLine = {
  path: string;
  line: number | null;
  endLine: number | null;
  ruleId: string;
};

export type PromptInput = {
  unit: Pick<Unit, "unitId" | "key" | "kind">;
  findings: readonly PromptFinding[];
  // Every secret the scan found, in any tab, so excerpts never show one of their lines
  secretLines: readonly SecretLine[];
  scan: PromptScan;
  explanation: Explanation | null;
  threatAvailable: ThreatAvailability;
  patchitVersion: string;
};

// A key of a stored map, never one inherited from Object.prototype
export function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function secretLinesOf(findings: readonly EvaluatedFinding[]): SecretLine[] {
  return findings.flatMap(({ finding: f }) =>
    f.secret === null ? [] : [{ ...f.location, ruleId: f.secret.ruleId }],
  );
}

export function promptInputs(
  read: ReadResult,
  scan: PromptScan,
  explanations: ReadonlyMap<string, Explanation>,
  patchitVersion: string,
): Map<string, PromptInput> {
  const secretLines = secretLinesOf(read.findings);
  const inputs = new Map<string, PromptInput>();
  for (const unit of read.units) {
    const members = new Set(unit.fingerprints);
    inputs.set(unit.unitId, {
      unit,
      findings: read.findings.filter((e) => members.has(e.finding.fingerprint)),
      secretLines,
      scan,
      explanation: explanations.get(unit.unitId) ?? null,
      threatAvailable: read.threatAvailable,
      patchitVersion,
    });
  }
  return inputs;
}
