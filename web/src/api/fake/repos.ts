import type { FindingCounts, TierCounts } from "@patchit/core/api/common";
import type { RepoSummary } from "@patchit/core/api/repos";
import type { LaneStatus, ScanDetail, ScanSummary } from "@patchit/core/api/scans";
import { commits, repoIds, scanIds } from "./ids.ts";

const checkoutSource = {
  kind: "github",
  label: "harbour-labs/checkout",
  ref: "main",
  history: false,
} as const;

// Counts as the server reads them, with the open total and the top two tiers taken from `tiers`
export function fakeCounts(
  newSinceLast: number,
  tiers: Partial<TierCounts>,
  firstScan = false,
): FindingCounts {
  const all = { malicious: 0, kev: 0, leaked_secret: 0, likely_exploited: 0, other: 0, ...tiers };
  const open = Object.values(all).reduce((sum, n) => sum + n, 0);
  return { open, newSinceLast, malicious: all.malicious, kev: all.kev, tiers: all, firstScan };
}

export const checkoutCounts = fakeCounts(3, {
  malicious: 1,
  kev: 1,
  leaked_secret: 2,
  likely_exploited: 1,
  other: 5,
});

// Every scan of every repository, newest first
export const scans: ScanSummary[] = [
  {
    id: scanIds.checkoutLatest,
    repoId: repoIds.checkout,
    status: "done",
    trigger: "daily",
    startedAt: "2026-11-21T00:00:04Z",
    finishedAt: "2026-11-21T00:01:12Z",
    source: { ...checkoutSource, commit: commits.latest },
    counts: checkoutCounts,
    error: null,
  },
  {
    id: scanIds.invoicesLatest,
    repoId: repoIds.invoices,
    status: "done",
    trigger: "daily",
    startedAt: "2026-11-21T00:01:15Z",
    finishedAt: "2026-11-21T00:01:58Z",
    source: { kind: "local", label: "invoice-api", ref: null, commit: null, history: false },
    counts: fakeCounts(0, {}),
    error: null,
  },
  {
    id: scanIds.checkoutPrevious,
    repoId: repoIds.checkout,
    status: "done",
    trigger: "daily",
    startedAt: "2026-11-20T00:00:03Z",
    finishedAt: "2026-11-20T00:01:09Z",
    source: { ...checkoutSource, commit: commits.previous },
    counts: fakeCounts(0, { leaked_secret: 2, likely_exploited: 1, other: 5 }),
    error: null,
  },
  {
    id: scanIds.checkoutCancelled,
    repoId: repoIds.checkout,
    status: "cancelled",
    trigger: "user",
    startedAt: "2026-11-19T14:22:10Z",
    finishedAt: "2026-11-19T14:22:31Z",
    source: { ...checkoutSource, commit: commits.previous, history: true },
    counts: null,
    error: null,
  },
  {
    id: scanIds.checkoutFailed,
    repoId: repoIds.checkout,
    status: "failed",
    trigger: "daily",
    startedAt: "2026-11-18T00:00:03Z",
    finishedAt: "2026-11-18T00:00:34Z",
    source: { ...checkoutSource, commit: null },
    counts: null,
    error: {
      code: "upstream_error",
      message: "GitHub didn't send the repository archive. Check your connection, then try again.",
    },
  },
  {
    id: scanIds.designLatest,
    repoId: repoIds.design,
    status: "done",
    trigger: "user",
    startedAt: "2026-11-16T07:41:00Z",
    finishedAt: "2026-11-16T07:41:26Z",
    source: { kind: "upload", label: "design-tokens", ref: null, commit: null, history: false },
    counts: fakeCounts(0, {}, true),
    error: null,
  },
  {
    id: scanIds.checkoutFirst,
    repoId: repoIds.checkout,
    status: "done",
    trigger: "user",
    startedAt: "2026-10-02T09:14:40Z",
    finishedAt: "2026-10-02T09:16:02Z",
    source: { ...checkoutSource, commit: commits.first },
    counts: fakeCounts(7, { leaked_secret: 2, other: 5 }, true),
    error: null,
  },
];

const byId = (id: string) => {
  const scan = scans.find((s) => s.id === id);
  if (!scan) throw new Error(`fake scan ${id} is missing`);
  return scan;
};

export const repos: RepoSummary[] = [
  {
    id: repoIds.checkout,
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
    lastScan: byId(scanIds.checkoutLatest),
    baseline: { scanId: scanIds.checkoutFirst, setAt: "2026-10-02T09:16:02Z", isFirstScan: true },
    counts: checkoutCounts,
  },
  {
    id: repoIds.invoices,
    kind: "local",
    label: "invoice-api",
    createdAt: "2026-10-20T11:02:00Z",
    dailyRescan: true,
    github: null,
    local: { path: "C:\\Users\\sam\\code\\invoice-api" },
    lastScan: byId(scanIds.invoicesLatest),
    baseline: { scanId: scanIds.invoicesLatest, setAt: "2026-11-10T08:00:00Z", isFirstScan: false },
    counts: fakeCounts(0, {}),
  },
  {
    id: repoIds.design,
    kind: "upload",
    label: "design-tokens",
    createdAt: "2026-11-16T07:40:30Z",
    dailyRescan: false,
    github: null,
    local: null,
    lastScan: byId(scanIds.designLatest),
    baseline: { scanId: scanIds.designLatest, setAt: "2026-11-16T07:41:26Z", isFirstScan: true },
    counts: fakeCounts(0, {}, true),
  },
];

const lane = (
  l: LaneStatus["lane"],
  scanner: LaneStatus["scanner"],
  version: string,
  rest: Partial<LaneStatus>,
): LaneStatus => ({
  lane: l,
  scanner,
  version,
  state: "done",
  findings: 0,
  partial: false,
  reason: null,
  error: null,
  notParsed: [],
  notParsedUnnamed: 0,
  startedAt: null,
  finishedAt: null,
  ...rest,
});

export const versions = { osv: "2.7.1", betterleaks: "1.10.1", zizmor: "1.32.0" } as const;

export const finishedLanes: LaneStatus[] = [
  lane("osv", "osv-scanner", versions.osv, {
    findings: 7,
    startedAt: "2026-11-21T00:00:20Z",
    finishedAt: "2026-11-21T00:00:51Z",
  }),
  lane("betterleaks", "betterleaks", versions.betterleaks, {
    findings: 3,
    startedAt: "2026-11-21T00:00:20Z",
    finishedAt: "2026-11-21T00:00:39Z",
  }),
  lane("betterleaks-history", "betterleaks", versions.betterleaks, {
    state: "not_checked",
    findings: null,
    reason: "History not asked for",
  }),
  lane("zizmor", "zizmor", versions.zizmor, {
    findings: 4,
    startedAt: "2026-11-21T00:00:20Z",
    finishedAt: "2026-11-21T00:00:33Z",
  }),
];

export const scanData: ScanDetail["data"] = {
  osv: { mode: "online", databaseAt: null },
  kev: { catalogVersion: "2026.11.20", fetchedAt: "2026-11-21T00:00:02Z" },
  epss: { scoreDate: "2026-11-20", modelVersion: "v2025.03.14", fetchedAt: "2026-11-21T00:00:03Z" },
};

// What GET /api/scans/:scanId answers for a finished scan in the fake history
export function finishedDetail(summary: ScanSummary): ScanDetail {
  const failed = summary.status !== "done";
  const isCheckout = summary.repoId === repoIds.checkout;
  return {
    ...summary,
    lanes: failed ? [] : finishedLanes,
    data: scanData,
    repoConfigs: isCheckout
      ? [
          { path: ".gitleaksignore", scanner: "betterleaks" },
          { path: ".github/zizmor.yml", scanner: "zizmor" },
        ]
      : [],
    repoConfigsCount: isCheckout ? 2 : 0,
    skipped: isCheckout
      ? [
          { path: ".git", reason: "default_skip" },
          { path: "docs/latest", reason: "symlink" },
        ]
      : [],
    skippedCount: isCheckout ? 2 : 0,
    notes: [],
    ai: {
      state: summary.id === scanIds.checkoutLatest ? "stopped" : isCheckout ? "done" : "off",
      provider: isCheckout ? "anthropic" : null,
      model: isCheckout ? "claude-haiku-5-5" : null,
      done: isCheckout ? 3 : 0,
      total: isCheckout ? 7 : 0,
      declined: isCheckout ? 1 : 0,
      failed: isCheckout ? 1 : 0,
      pausedUntil: null,
      firstUnitId: null,
      error: null,
      remaining: summary.id === scanIds.checkoutLatest ? 4 : 0,
    },
  };
}
