import type { AppInfo } from "@patchit/core/api/app";
import type { DailyStatus, Doctor } from "@patchit/core/api/doctor";
import type { GithubReposResponse, GithubStatus } from "@patchit/core/api/github";
import type { KeysResponse } from "@patchit/core/api/keys";
import type { Settings } from "@patchit/core/api/settings";
import type { StatsResponse } from "@patchit/core/api/stats";
import { repoIds, scanIds } from "./ids.ts";
import { versions } from "./repos.ts";

export const appInfo: AppInfo = {
  version: "0.1.0",
  mode: "npx",
  platform: "win32",
  localRoots: null,
  features: { githubApp: true, keychain: true, history: true },
};

// First-run defaults (DESIGN.md §16.14) after the user picked Anthropic and agreed once
export const initialSettings: Settings = {
  osv: { mode: "online" },
  ai: {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    fallbackModel: null,
    baseUrl: "https://api.anthropic.com",
    geminiTier: "free",
    customTrainsOnInput: true,
    autoExplain: true,
    maxUnitsPerScan: 50,
    consents: [
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com",
        trainsOnInput: false,
        grantedAt: "2026-11-04T09:30:00Z",
      },
    ],
  },
  github: { clientId: null, appSlug: null, usingOwnApp: false, login: "sam-lee" },
  daily: { enabled: true },
};

export const initialKeys: KeysResponse["keys"] = [
  { name: "anthropic", set: true, source: "keychain", writable: true },
  { name: "openai", set: true, source: "env", writable: false },
  { name: "gemini", set: false, source: null, writable: true },
  { name: "openai-compatible", set: false, source: null, writable: true },
  { name: "github", set: true, source: "keychain", writable: false },
];

export const connectedGithub: GithubStatus = {
  connected: true,
  method: "app",
  login: "sam-lee",
  accessExpiresAt: "2026-11-21T15:42:00Z",
  refreshExpiresAt: "2027-05-21T07:42:00Z",
  installUrl: "https://github.com/apps/patchit-scanner/installations/new",
  revokeUrl: "https://github.com/settings/apps/authorizations",
};

export const disconnectedGithub: GithubStatus = {
  connected: false,
  method: null,
  login: null,
  accessExpiresAt: null,
  refreshExpiresAt: null,
  installUrl: "https://github.com/apps/patchit-scanner/installations/new",
  revokeUrl: "https://github.com/settings/apps/authorizations",
};

function ghRepo(
  owner: string,
  name: string,
  isPrivate: boolean,
  installationId: number,
  repoId: string | null,
): GithubReposResponse["repos"][number] {
  return {
    owner,
    name,
    fullName: `${owner}/${name}`,
    private: isPrivate,
    defaultBranch: "main",
    installationId,
    repoId,
  };
}

export const githubRepos: GithubReposResponse = {
  installations: [
    {
      id: 61820417,
      account: { login: "harbour-labs", type: "Organization" },
      repositorySelection: "selected",
      manageUrl: "https://github.com/organizations/harbour-labs/settings/installations/61820417",
    },
    {
      id: 61820533,
      account: { login: "sam-lee", type: "User" },
      repositorySelection: "all",
      manageUrl: "https://github.com/settings/installations/61820533",
    },
  ],
  repos: [
    ghRepo("harbour-labs", "checkout", true, 61820417, repoIds.checkout),
    ghRepo("harbour-labs", "storefront-api", true, 61820417, null),
    ghRepo("harbour-labs", "design-system", false, 61820417, null),
    ghRepo("sam-lee", "dotfiles", false, 61820533, null),
    ghRepo("sam-lee", "recipe-box", false, 61820533, null),
  ],
  truncated: false,
  skipped: 0,
};

export const doctor: Doctor = {
  platform: "win-x64",
  mode: "npx",
  version: "0.1.0",
  scanners: [
    { tool: "osv-scanner", version: `v${versions.osv}`, state: "ok", message: null },
    { tool: "betterleaks", version: `v${versions.betterleaks}`, state: "ok", message: null },
    { tool: "zizmor", version: `v${versions.zizmor}`, state: "ok", message: null },
  ],
  git: { found: true, version: "2.53.0" },
  threat: {
    kev: {
      state: "fresh",
      fetchedAt: "2026-11-21T00:00:02Z",
      catalogVersion: "2026.11.20",
      error: null,
    },
    epss: {
      state: "fresh",
      fetchedAt: "2026-11-21T00:00:03Z",
      scoreDate: "2026-11-20",
      modelVersion: "v2025.03.14",
      error: null,
    },
    osvOffline: { downloadedAt: null },
  },
  dataDir: "C:\\Users\\sam\\AppData\\Local\\patchit",
  keyStore: { backend: "keychain", available: true, message: null },
  corruptFiles: [],
  newerFiles: [],
};

export const daily: DailyStatus = {
  enabled: true,
  running: false,
  lastRunAt: "2026-11-21T00:00:00Z",
  nextRunAt: "2026-11-22T00:00:00Z",
  lastResult: [
    { repoId: repoIds.checkout, ok: true, scanId: scanIds.checkoutLatest, error: null },
    { repoId: repoIds.invoices, ok: true, scanId: scanIds.invoicesLatest, error: null },
  ],
};

export const checkoutStats: StatsResponse = {
  points: [
    {
      scanId: scanIds.checkoutFirst,
      at: "2026-10-02T09:16:02Z",
      open: { total: 7, malicious: 0, kev: 0, leaked_secret: 1, likely_exploited: 0, other: 6 },
    },
    {
      scanId: scanIds.checkoutPrevious,
      at: "2026-11-20T00:01:09Z",
      open: { total: 8, malicious: 0, kev: 0, leaked_secret: 2, likely_exploited: 1, other: 5 },
    },
    {
      scanId: scanIds.checkoutLatest,
      at: "2026-11-21T00:01:12Z",
      open: { total: 10, malicious: 1, kev: 1, leaked_secret: 2, likely_exploited: 1, other: 5 },
    },
  ],
  timeToFix: { medianDays: 4.5, count: 6 },
};
