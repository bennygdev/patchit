// The shared parts of the fake findings: scanner versions, empty fields and npm packages

// Stored as OSV-Scanner's release tag, as the real scan writes it
export const osv = { name: "osv-scanner", version: "v2.7.1" };
export const betterleaks = { name: "betterleaks", version: "1.10.1" };
export const zizmor = { name: "zizmor", version: "1.32.0" };
export const lockfile = { path: "pnpm-lock.yaml", line: null, endLine: null };
export const latestAt = "2026-11-21T00:00:51Z";

export const empty = {
  rankChange: null,
  epss: null,
  kev: null,
  package: null,
  secret: null,
  workflow: null,
  reopenReason: null,
  ignore: null,
  done: null,
  suppressedInCode: null,
  aiSuggestion: null,
  notCheckedInLatest: false,
  lastSeenAt: latestAt,
} as const;

export function npm(name: string, version: string, fixedVersions: string[], malicious = false) {
  return {
    ecosystem: "npm",
    name,
    version,
    fixedVersions,
    fixAvailable: fixedVersions.length > 0,
    malicious,
  };
}
