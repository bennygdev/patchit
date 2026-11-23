import type { Explanation } from "../../src/api/ai.ts";
import type { FindingView, UnitView } from "../../src/api/findings.ts";
import type { RepoSummary } from "../../src/api/repos.ts";
import type { AiPassStatus, LaneStatus, ScanDetail, ScanSummary } from "../../src/api/scans.ts";
import type { Ignore } from "../../src/api/triage.ts";

// Valid examples of the API's shared shapes; tests copy and change them
export const ids = {
  repo: "6acab32a-9a1c-4f01-b754-62db46c29f61",
  scan: "aea969c0-9533-454e-807d-d124fe97399d",
  ignore: "6922167c-1684-4027-a04b-47208197df4d",
  fingerprint: "02793f88d0b30b6d4252efb3e6af2ace7281280658c7a46f54d46f51b2c75e72",
  unit: "05d25480b2d4bb64",
  commit: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090",
} as const;

export const scanSummaryExample: ScanSummary = {
  id: ids.scan,
  repoId: ids.repo,
  status: "done",
  trigger: "daily",
  startedAt: "2026-11-21T00:00:04Z",
  finishedAt: "2026-11-21T00:01:12Z",
  source: {
    kind: "github",
    label: "harbour-labs/checkout",
    ref: "main",
    commit: ids.commit,
    history: false,
  },
  counts: {
    open: 10,
    newSinceLast: 3,
    malicious: 1,
    kev: 1,
    tiers: { malicious: 1, kev: 1, leaked_secret: 2, likely_exploited: 1, other: 5 },
    firstScan: false,
  },
  error: null,
};

export const laneExample: LaneStatus = {
  lane: "osv",
  scanner: "osv-scanner",
  version: "2.7.1",
  state: "done",
  findings: 8,
  partial: false,
  reason: null,
  error: null,
  notParsed: [],
  notParsedUnnamed: 0,
  startedAt: "2026-11-21T00:00:20Z",
  finishedAt: "2026-11-21T00:00:51Z",
};

export const aiPassExample: AiPassStatus = {
  state: "done",
  provider: "anthropic",
  model: "claude-haiku-5-5",
  done: 5,
  total: 7,
  declined: 1,
  failed: 1,
  remaining: 0,
  pausedUntil: null,
  firstUnitId: null,
  error: null,
};

export const scanDetailExample: ScanDetail = {
  ...scanSummaryExample,
  lanes: [laneExample],
  data: {
    osv: { mode: "online", databaseAt: null },
    kev: { catalogVersion: "2026.11.20", fetchedAt: "2026-11-21T00:00:02Z" },
    epss: {
      scoreDate: "2026-11-20",
      modelVersion: "v2025.03.14",
      fetchedAt: "2026-11-21T00:00:03Z",
    },
  },
  repoConfigs: [{ path: ".gitleaksignore", scanner: "betterleaks" }],
  repoConfigsCount: 1,
  skipped: [{ path: "docs/latest", reason: "symlink" }],
  skippedCount: 1,
  notes: [],
  ai: aiPassExample,
};

export const repoExample: RepoSummary = {
  id: ids.repo,
  kind: "github",
  label: "harbour-labs/checkout",
  createdAt: "2026-10-02T09:14:00Z",
  dailyRescan: true,
  github: {
    owner: "harbour-labs",
    name: "checkout",
    defaultBranch: "main",
    ref: null,
    private: true,
  },
  local: null,
  lastScan: scanSummaryExample,
  baseline: { scanId: ids.scan, setAt: "2026-10-02T09:16:00Z", isFirstScan: true },
  counts: {
    open: 10,
    newSinceLast: 3,
    malicious: 1,
    kev: 1,
    tiers: { malicious: 1, kev: 1, leaked_secret: 2, likely_exploited: 1, other: 5 },
    firstScan: false,
  },
};

export const ignoreExample: Ignore = {
  id: ids.ignore,
  fingerprint: ids.fingerprint,
  reason: "not_affected",
  justification: "vulnerable_code_not_in_execute_path",
  comment: "WebP decoding is turned off.",
  expiry: { kind: "fix_available" },
  createdAt: "2026-11-12T03:20:00Z",
  fromAiSuggestion: false,
  tierAtIgnore: "other",
  active: true,
  lapsedBecause: null,
};

export const findingExample: FindingView = {
  fingerprint: ids.fingerprint,
  unitId: ids.unit,
  kind: "package",
  lanes: ["osv"],
  title: "Path traversal when extracting archives",
  ids: ["GHSA-7m4q-x2fp-c9rw", "CVE-2026-27104"],
  rank: 2,
  tier: "kev",
  why: [
    { signal: "tier", text: "Known exploited: in CISA KEV since 2026-11-19" },
    { signal: "fix", text: "Fixed in 2.2.4" },
  ],
  rankChange: {
    text: "Rank changed: added to KEV on 2026-11-19",
    from: { tier: "likely_exploited", epss: 0.38 },
    to: { tier: "kev", epss: 0.41 },
  },
  severity: { score: 9.8, label: "critical", source: "cvss" },
  epss: { probability: 0.412, percentile: 0.97, scoreDate: "2026-11-20" },
  kev: { dateAdded: "2026-11-19", ransomware: false },
  location: { path: "pnpm-lock.yaml", line: null, endLine: null },
  package: {
    ecosystem: "npm",
    name: "tar-stream-lite",
    version: "2.2.0",
    fixedVersions: ["2.2.4"],
    fixAvailable: true,
    malicious: false,
  },
  secret: null,
  workflow: null,
  lifecycle: "persisting",
  reopenReason: null,
  triage: "open",
  ignore: null,
  done: null,
  suppressedInCode: null,
  aiSuggestion: null,
  newSinceLast: false,
  newSinceBaseline: true,
  notCheckedInLatest: false,
  firstSeenAt: "2026-11-04T00:00:41Z",
  lastSeenAt: "2026-11-21T00:00:51Z",
  scanner: { name: "osv-scanner", version: "2.7.1" },
};

export const unitExample: UnitView = {
  unitId: ids.unit,
  key: "package:npm:tar-stream-lite@2.2.0",
  kind: "package",
  title: "Upgrade tar-stream-lite 2.2.0 in npm",
  rank: 2,
  fingerprints: [ids.fingerprint],
  targets: [
    {
      kind: "upgrade",
      ecosystem: "npm",
      name: "tar-stream-lite",
      from: "2.2.0",
      to: "2.2.4",
      major: false,
      malCheck: "passed",
      stillAffectedBy: [],
      fixedVersions: ["2.2.4"],
      note: null,
    },
  ],
  explanation: {
    state: "current",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    createdAt: "2026-11-21T00:02:30Z",
  },
};

export const explanationExample: Explanation = {
  unitId: ids.unit,
  state: "current",
  provider: "anthropic",
  model: "claude-haiku-5-5",
  createdAt: "2026-11-21T00:02:30Z",
  trainsOnInput: false,
  output: {
    summary: "An archive can write files outside the folder it is extracted to.",
    fixNotes: "Upgrade to 2.2.4; it is a patch release.",
    confidence: "high",
    findings: [
      {
        fingerprint: ids.fingerprint,
        risk: "A crafted tarball can overwrite files the process can write.",
        exploitability: "likely",
        likelyFalsePositive: false,
        reason: "The app extracts uploaded archives.",
      },
    ],
  },
  declined: null,
  error: null,
};
