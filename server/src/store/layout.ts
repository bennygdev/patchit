import { uuid } from "@patchit/core/api/common";
import { resolveUnder } from "@patchit/core/source/paths/contain";

// DESIGN.md §12.2: every path in the data folder, relative and with forward slashes
export const LOCK_FILE = ".lock";
export const LOCK_GUARD_FILE = ".lock.takeover";
export const SETTINGS_FILE = "settings.json";
export const DAILY_FILE = "state/daily.json";
export const OSV_DOWNLOAD_FILE = "cache/osv-download.json";

export const DIRS = {
  state: "state",
  repos: "repos",
  cache: "cache",
  scanners: "cache/scanners",
  downloads: "cache/downloads",
  threat: "cache/threat",
  osv: "cache/osv",
  tmp: "tmp",
} as const;

export type RepoFileName = "repo.json" | "baseline.json" | "triage.json" | "explanations.json";

// Lower case only, so two spellings of one ID can't name one file on a case-blind disk
export function isStoreId(id: string): boolean {
  return id === id.toLowerCase() && uuid.safeParse(id).success;
}

export function repoDirRel(repoId: string): string | null {
  return isStoreId(repoId) ? `${DIRS.repos}/${repoId}` : null;
}

export function repoFileRel(repoId: string, name: RepoFileName): string | null {
  const dir = repoDirRel(repoId);
  return dir === null ? null : `${dir}/${name}`;
}

export function scansDirRel(repoId: string): string | null {
  const dir = repoDirRel(repoId);
  return dir === null ? null : `${dir}/scans`;
}

export function scanFileRel(repoId: string, scanId: string): string | null {
  const dir = scansDirRel(repoId);
  return dir === null || !isStoreId(scanId) ? null : `${dir}/${scanId}.json`;
}

export function scanIdFromName(name: string): string | null {
  if (!name.endsWith(".json")) return null;
  const id = name.slice(0, -".json".length);
  return isStoreId(id) ? id : null;
}

// DESIGN.md §6.4's containment rule: a relative path that would leave the data folder is null
export function inRoot(root: string, rel: string): string | null {
  return resolveUnder(root, rel);
}
