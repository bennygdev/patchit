import { fingerprintOf, packageIds, workflowAnchor } from "@patchit/core/findings/fingerprint";
import type { ReportedFinding } from "@patchit/core/findings/schema";
import { packageSeverity, secretSeverity, workflowSeverity } from "@patchit/core/findings/severity";

// Findings as the scanner readers hand them over, for the fake scanners to report
const NO_THREAT = { kev: null, epss: null };

function must(result: { ok: true; value: string } | { ok: false; error: string }): string {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

export function pkg(
  o: { name?: string; version?: string; ids?: string[]; aliases?: string[]; fixed?: string[] } = {},
): ReportedFinding {
  const name = o.name ?? "left-pad";
  const version = o.version ?? "1.0.0";
  const path = "package-lock.json";
  const named = packageIds(o.ids ?? ["GHSA-aaaa-bbbb-cccc"], o.aliases ?? ["CVE-2026-1001"]);
  if (named === null) throw new Error("a package finding needs a record ID");
  const malicious = named.primaryId.startsWith("MAL-");
  return {
    fingerprint: must(
      fingerprintOf({ kind: "package", ecosystem: "npm", name, version, path, ...named }),
    ),
    kind: "package",
    lanes: ["osv"],
    scanner: { name: "osv-scanner", version: "2.7.1" },
    primaryId: named.primaryId,
    ids: named.ids,
    title: `Prototype pollution in ${name}`,
    location: { path, line: null, endLine: null },
    package: { ecosystem: "npm", name, version, fixedVersions: o.fixed ?? ["1.0.1"], malicious },
    secret: null,
    workflow: null,
    severity: packageSeverity({ malicious, maxSeverity: 7.5, advisoryLabels: [] }),
    threatAtScan: NO_THREAT,
    suppressedInCode: null,
  };
}

export function secret(o: { path?: string; line?: number } = {}): ReportedFinding {
  const path = o.path ?? "src/config.ts";
  const ruleId = "generic-api-key";
  const redactedMatch = "apiKey = REDACTED";
  return {
    fingerprint: must(
      fingerprintOf({ kind: "secret", ruleId, path, redactedMatch, occurrence: 0 }),
    ),
    kind: "secret",
    lanes: ["betterleaks"],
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
      tracked: "tracked",
      commits: [],
    },
    workflow: null,
    severity: secretSeverity("tracked"),
    threatAtScan: NO_THREAT,
    suppressedInCode: null,
  };
}

export function workflow(o: { line?: number } = {}): ReportedFinding {
  const ruleId = "template-injection";
  const path = ".github/workflows/ci.yml";
  const line = o.line ?? 10;
  const anchor = workflowAnchor([{ Key: "jobs" }, { Key: "build" }], line);
  return {
    fingerprint: must(fingerprintOf({ kind: "workflow", ruleId, path, anchor })),
    kind: "workflow",
    lanes: ["zizmor"],
    scanner: { name: "zizmor", version: "1.32.0" },
    primaryId: ruleId,
    ids: [ruleId],
    title: "Code injection via template expansion",
    location: { path, line, endLine: line },
    package: null,
    secret: null,
    workflow: { ruleId, severity: "high", confidence: "high", route: anchor, annotation: "" },
    severity: workflowSeverity("high"),
    threatAtScan: NO_THREAT,
    suppressedInCode: null,
  };
}
