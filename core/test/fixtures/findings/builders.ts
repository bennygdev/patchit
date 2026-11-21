import type { Lane } from "../../../src/api/common.ts";
import { fingerprintOf, packageIds, workflowAnchor } from "../../../src/findings/fingerprint.ts";
import type {
  LifecycleFields,
  ReportedFinding,
  StoredFinding,
  TrackedStatus,
  ZizmorSeverity,
} from "../../../src/findings/schema.ts";
import {
  packageSeverity,
  secretSeverity,
  workflowSeverity,
} from "../../../src/findings/severity.ts";
import type { EpssEntry } from "../../../src/threat/epss.ts";
import type { KevEntry } from "../../../src/threat/kev.ts";
import { createLookup, type ThreatLookup } from "../../../src/threat/lookup.ts";

// Builders for findings as the scanner readers would hand them over; tests change what they need
export const SCANS = {
  one: "11111111-1111-4111-8111-111111111111",
  two: "22222222-2222-4222-8222-222222222222",
  three: "33333333-3333-4333-8333-333333333333",
  four: "44444444-4444-4444-8444-444444444444",
} as const;

export const TIMES = {
  one: "2026-11-01T00:00:00Z",
  two: "2026-11-02T00:00:00Z",
  three: "2026-11-03T00:00:00Z",
  four: "2026-11-04T00:00:00Z",
} as const;

const NO_THREAT = { kev: null, epss: null };

function must(result: { ok: true; value: string } | { ok: false; error: string }): string {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

export type PackageOptions = {
  ecosystem?: string;
  name?: string;
  version?: string;
  path?: string;
  recordIds?: string[];
  aliases?: string[];
  fixedVersions?: string[];
  cvss?: number | null;
  scannerVersion?: string;
};

export function pkg(o: PackageOptions = {}): ReportedFinding {
  const ecosystem = o.ecosystem ?? "npm";
  const name = o.name ?? "left-pad";
  const version = o.version ?? "1.0.0";
  const path = o.path ?? "package-lock.json";
  const named = packageIds(o.recordIds ?? ["GHSA-aaaa-bbbb-cccc"], o.aliases ?? []);
  if (named === null) throw new Error("a package finding needs a record ID");
  const malicious = named.primaryId.startsWith("MAL-");
  const fp = must(fingerprintOf({ kind: "package", ecosystem, name, version, path, ...named }));
  return {
    fingerprint: fp,
    kind: "package",
    lanes: ["osv"],
    scanner: { name: "osv-scanner", version: o.scannerVersion ?? "2.7.1" },
    primaryId: named.primaryId,
    ids: named.ids,
    title: `Advisory for ${name}`,
    location: { path, line: null, endLine: null },
    package: { ecosystem, name, version, fixedVersions: o.fixedVersions ?? [], malicious },
    secret: null,
    workflow: null,
    severity: packageSeverity({ malicious, maxSeverity: o.cvss ?? null, advisoryLabels: [] }),
    threatAtScan: NO_THREAT,
    suppressedInCode: null,
  };
}

export type SecretOptions = {
  ruleId?: string;
  path?: string;
  redactedMatch?: string;
  occurrence?: number;
  tracked?: TrackedStatus;
  lanes?: Lane[];
  commits?: string[];
  line?: number;
};

export function secret(o: SecretOptions = {}): ReportedFinding {
  const ruleId = o.ruleId ?? "generic-api-key";
  const path = o.path ?? "src/config.ts";
  const redactedMatch = o.redactedMatch ?? "apiKey = REDACTED";
  const tracked = o.tracked ?? "tracked";
  const fp = must(
    fingerprintOf({ kind: "secret", ruleId, path, redactedMatch, occurrence: o.occurrence ?? 0 }),
  );
  return {
    fingerprint: fp,
    kind: "secret",
    lanes: o.lanes ?? ["betterleaks"],
    scanner: { name: "betterleaks", version: "1.10.1" },
    primaryId: ruleId,
    ids: [ruleId],
    title: "Generic API key",
    location: { path, line: o.line ?? 3, endLine: o.line ?? 3 },
    package: null,
    secret: {
      ruleId,
      description: "Generic API key",
      redactedMatch,
      tracked,
      commits: o.commits ?? [],
    },
    workflow: null,
    severity: secretSeverity(tracked),
    threatAtScan: NO_THREAT,
    suppressedInCode: null,
  };
}

export type WorkflowOptions = {
  ruleId?: string;
  path?: string;
  route?: string[];
  severity?: ZizmorSeverity;
  line?: number;
  endLine?: number;
};

export function workflow(o: WorkflowOptions = {}): ReportedFinding {
  const ruleId = o.ruleId ?? "template-injection";
  const path = o.path ?? ".github/workflows/ci.yml";
  const line = o.line ?? 10;
  const anchor = workflowAnchor(
    (o.route ?? ["jobs", "build"]).map((Key) => ({ Key })),
    line,
  );
  const severity = o.severity ?? "high";
  return {
    fingerprint: must(fingerprintOf({ kind: "workflow", ruleId, path, anchor })),
    kind: "workflow",
    lanes: ["zizmor"],
    scanner: { name: "zizmor", version: "1.32.0" },
    primaryId: ruleId,
    ids: [ruleId],
    title: "Code injection via template expansion",
    location: { path, line, endLine: o.endLine ?? line },
    package: null,
    secret: null,
    workflow: { ruleId, severity, confidence: "high", route: anchor, annotation: "" },
    severity: workflowSeverity(severity),
    threatAtScan: NO_THREAT,
    suppressedInCode: null,
  };
}

// A finding as a finished scan stored it: observed and persisting unless told otherwise
export function stored(r: ReportedFinding, o: Partial<LifecycleFields> = {}): StoredFinding {
  return {
    ...r,
    previousFingerprints: [],
    observed: true,
    notChecked: false,
    lifecycle: "persisting",
    firstSeenAt: TIMES.one,
    firstSeenScanId: SCANS.one,
    lastSeenAt: TIMES.one,
    lastSeenScanId: SCANS.one,
    ...o,
  };
}

export const notObserved = (r: ReportedFinding, o: Partial<LifecycleFields> = {}): StoredFinding =>
  stored(r, { observed: false, lifecycle: "not_observed", ...o });

export type ThreatTable = {
  kev?: Record<string, KevEntry>;
  epss?: Record<string, number>;
};

// A real lookup over hand-written KEV and EPSS data; null tables stand for no data at all
export function lookupOf(table: ThreatTable | null): ThreatLookup {
  if (table === null) return createLookup(null, null);
  const kev = new Map(Object.entries(table.kev ?? {}));
  const epss = new Map<string, EpssEntry>(
    Object.entries(table.epss ?? {}).map(([cve, probability]) => [
      cve,
      { probability, percentile: Math.min(1, probability + 0.5), scoreDate: "2026-11-20" },
    ]),
  );
  return createLookup(
    { catalogVersion: "2026.11.20", dateReleased: "2026-11-20T00:00:00Z", entries: kev },
    {
      modelVersion: "v2025.03.14",
      scoreDate: "2026-11-20",
      get: (c) => epss.get(c) ?? null,
      size: epss.size,
    },
  );
}
