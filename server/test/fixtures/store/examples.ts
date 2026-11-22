import type { StoredFinding } from "@patchit/core/findings/schema";
import type { TriageFile } from "@patchit/core/findings/triage";
import type { StoredExplanation } from "../../../src/store/repo-files.ts";
import type { RepoFile } from "../../../src/store/repos.ts";
import type { ScanFile } from "../../../src/store/scan-file.ts";

// Valid examples of every stored file; tests copy and change them
export const ids = {
  repo: "6acab32a-9a1c-4f01-b754-62db46c29f61",
  otherRepo: "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55",
  scan: "aea969c0-9533-454e-807d-d124fe97399d",
  laterScan: "3c9e2f10-7a4b-4d8e-b1c2-5f6a7b8c9d0e",
  ignore: "6922167c-1684-4027-a04b-47208197df4d",
  instance: "f3b2a1c0-1d2e-4f3a-8b4c-5d6e7f8a9b0c",
  unit: "05d25480b2d4bb64",
  commit: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090",
} as const;

export const fp = (n: number): string => n.toString(16).padStart(64, "0");

export function githubRepo(id: string = ids.repo): RepoFile {
  return {
    schema: 1,
    id,
    kind: "github",
    label: "harbour-labs/checkout",
    createdAt: "2026-11-01T08:00:00Z",
    dailyRescan: true,
    github: {
      owner: "harbour-labs",
      name: "checkout",
      defaultBranch: "main",
      ref: null,
      private: true,
      installationId: 4242,
    },
  };
}

export function localRepo(id: string): RepoFile {
  return {
    schema: 1,
    id,
    kind: "local",
    label: "billing",
    createdAt: "2026-11-02T08:00:00Z",
    dailyRescan: true,
    local: { path: "/home/someone/src/billing" },
  };
}

export function packageFinding(n: number, overrides: Partial<StoredFinding> = {}): StoredFinding {
  return {
    fingerprint: fp(n),
    kind: "package",
    lanes: ["osv"],
    scanner: { name: "osv-scanner", version: "2.7.1" },
    primaryId: `GHSA-aaaa-bbbb-${n.toString().padStart(4, "0")}`,
    ids: [`GHSA-aaaa-bbbb-${n.toString().padStart(4, "0")}`, `CVE-2026-${1000 + n}`],
    title: "Prototype pollution in a parser",
    location: { path: "pnpm-lock.yaml", line: null, endLine: null },
    severity: { score: 7.5, label: "high", source: "cvss" },
    threatAtScan: { kev: null, epss: null },
    suppressedInCode: null,
    package: {
      ecosystem: "npm",
      name: `parser-${n}`,
      version: "1.2.3",
      fixedVersions: ["1.2.4"],
      malicious: false,
    },
    secret: null,
    workflow: null,
    previousFingerprints: [],
    observed: true,
    notChecked: false,
    lifecycle: "new",
    firstSeenAt: "2026-11-10T00:01:00Z",
    firstSeenScanId: ids.scan,
    lastSeenAt: "2026-11-10T00:01:00Z",
    lastSeenScanId: ids.scan,
    ...overrides,
  } as StoredFinding;
}

export function secretFinding(n: number): StoredFinding {
  return {
    fingerprint: fp(n),
    kind: "secret",
    lanes: ["betterleaks"],
    scanner: { name: "betterleaks", version: "1.1.0" },
    primaryId: "generic-api-key",
    ids: ["generic-api-key"],
    title: "Generic API key",
    location: { path: "config/app.env", line: 3, endLine: 3 },
    severity: { score: null, label: "high", source: "patchit" },
    threatAtScan: { kev: null, epss: null },
    suppressedInCode: null,
    package: null,
    secret: {
      ruleId: "generic-api-key",
      description: "Generic API key",
      redactedMatch: "API_KEY=REDACTED",
      tracked: "tracked",
      commits: [],
    },
    workflow: null,
    previousFingerprints: [],
    observed: true,
    notChecked: false,
    lifecycle: "new",
    firstSeenAt: "2026-11-10T00:01:00Z",
    firstSeenScanId: ids.scan,
    lastSeenAt: "2026-11-10T00:01:00Z",
    lastSeenScanId: ids.scan,
  };
}

export function scanExample(
  overrides: Partial<ScanFile> & { id?: string; repoId?: string } = {},
): ScanFile {
  return {
    schema: 1,
    id: ids.scan,
    repoId: ids.repo,
    status: "done",
    trigger: "user",
    startedAt: "2026-11-10T00:00:00Z",
    finishedAt: "2026-11-10T00:01:00Z",
    source: {
      kind: "github",
      label: "harbour-labs/checkout",
      ref: null,
      commit: ids.commit,
      history: false,
    },
    error: null,
    lanes: [
      {
        lane: "osv",
        scanner: "osv-scanner",
        version: "2.7.1",
        state: "done",
        findings: 1,
        partial: false,
        reason: null,
        error: null,
        notParsed: [],
        notParsedUnnamed: 0,
        startedAt: "2026-11-10T00:00:10Z",
        finishedAt: "2026-11-10T00:00:40Z",
      },
    ],
    data: { osv: { mode: "online", databaseAt: null }, kev: null, epss: null },
    repoConfigs: [],
    repoConfigsCount: 0,
    skipped: [],
    skippedCount: 0,
    notes: [],
    findings: [packageFinding(1), secretFinding(2)],
    advisories: {
      "GHSA-aaaa-bbbb-0001": {
        id: "GHSA-aaaa-bbbb-0001",
        aliases: ["CVE-2026-1001"],
        summary: "Prototype pollution in a parser",
        details: "A crafted input sets properties on Object.prototype.",
        published: "2026-10-01T00:00:00Z",
        modified: null,
        references: [{ type: "ADVISORY", url: "https://example.test/advisory" }],
        severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N" }],
      },
    },
    excerpts: {
      [fp(2)]: { ranges: [{ startLine: 1, endLine: 5, text: "[REDACTED:generic-api-key]" }] },
    },
    targets: {
      "package:npm:parser-1@1.2.3": [
        {
          kind: "upgrade",
          ecosystem: "npm",
          name: "parser-1",
          from: "1.2.3",
          to: "1.2.4",
          major: false,
          malCheck: "passed",
          stillAffectedBy: [],
          fixedVersions: ["1.2.4"],
          note: null,
        },
      ],
      "file:config/app.env": [{ kind: "rotate", ruleId: "generic-api-key" }],
    },
    ai: {
      state: "paused_rate_limit",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      queue: [ids.unit, "15d25480b2d4bb64"],
      next: 1,
      limit: 50,
      explained: 1,
      declined: 0,
      failed: 0,
      skipped: 0,
      retries: 0,
      backoffMs: 30_000,
      pausedUntil: "2026-11-10T00:05:00Z",
      firstUnitId: null,
      error: null,
      updatedAt: "2026-11-10T00:04:30Z",
    },
    ...overrides,
  };
}

export const triageExample: TriageFile = {
  schema: 2,
  ignores: [
    {
      id: ids.ignore,
      fingerprint: fp(1),
      ids: ["GHSA-aaaa-bbbb-0001", "CVE-2026-1001"],
      reason: "tolerable_risk",
      justification: null,
      comment: null,
      expiry: { kind: "date", date: "2027-01-01" },
      createdAt: "2026-11-10T00:02:00Z",
      fromAiSuggestion: false,
      tierAtIgnore: "other",
    },
  ],
  resolutions: [],
  dismissedSuggestions: [],
  doneMarks: [
    { fingerprint: fp(2), ids: ["GHSA-aaaa-bbbb-0002"], markedAt: "2026-11-10T00:03:00Z" },
  ],
};

export const explanationExample: StoredExplanation = {
  inputHash: "a".repeat(64),
  provider: "anthropic",
  model: "claude-haiku-5-5",
  baseUrl: "https://api.anthropic.com",
  trainsOnInput: false,
  createdAt: "2026-11-10T00:03:00Z",
  state: "current",
  output: {
    summary: "The parser is reachable from request bodies.",
    fixNotes: "Upgrade to 1.2.4.",
    confidence: "medium",
    findings: [
      {
        fingerprint: fp(1),
        risk: "Request bodies reach the parser.",
        exploitability: "possible",
        likelyFalsePositive: false,
        reason: "",
      },
    ],
  },
  declined: null,
  error: null,
  sentSystemPromptVersion: 1,
  sentPayload: '{"unit":{"kind":"package","title":"Upgrade parser-1"},"findings":[]}',
};
