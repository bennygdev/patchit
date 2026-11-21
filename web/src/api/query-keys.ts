import type { QueryKey } from "@tanstack/react-query";

// Query keys, nested so invalidating a prefix refreshes everything under it
export const queryKeys = {
  app: ["app"],
  repos: ["repos"],
  repo: (repoId: string) => ["repos", repoId],
  stats: (repoId: string) => ["repos", repoId, "stats"],
  repoScans: (repoId: string) => ["repos", repoId, "scans"],
  findings: (repoId: string, scan: string) => ["repos", repoId, "findings", scan],
  finding: (repoId: string, fingerprint: string) => ["repos", repoId, "finding", fingerprint],
  prompt: (repoId: string, unitId: string) => ["repos", repoId, "prompts", unitId],
  explanation: (repoId: string, unitId: string) => ["repos", repoId, "explanations", unitId],
  scans: ["scans"],
  scan: (scanId: string) => ["scans", scanId],
  github: ["github"],
  githubRepos: ["github", "repos"],
  device: (flowId: string) => ["github", "device", flowId],
  ai: ["ai"],
  providers: ["ai", "providers"],
  models: (provider: string | null) => ["ai", "models", provider],
  preview: (repoId: string, unitId: string) => ["ai", "preview", repoId, unitId],
  settings: ["settings"],
  apiKeys: ["keys"],
  doctor: ["doctor"],
  daily: ["daily"],
} as const;

export function isUnder(key: QueryKey, prefix: QueryKey): boolean {
  return prefix.length <= key.length && prefix.every((part, i) => Object.is(part, key[i]));
}
