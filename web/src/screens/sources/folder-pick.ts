import { createPathClaims } from "@patchit/core/source/paths/claims";
import { checkPath, type PathRefusal } from "@patchit/core/source/paths/rules";
import { isSkippedFolderName } from "@patchit/core/source/paths/skip-list";

// One entry of the picked folder, as the browser lists it; contents aren't read here
export type PickedEntry<T> = { relativePath: string; size: number; source: T };

export type PlanSkipReason = "too_large" | "reserved_name" | "too_long" | "case_clash";

export type PlanLimits = {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  maxDepth: number;
  maxPathBytes: number;
};

export type FolderPlan<T> = {
  label: string;
  files: { path: string; bytes: number; source: T }[];
  totalBytes: number;
  // Default skip-list folders, each with how many files under it weren't read
  skippedFolders: { path: string; files: number }[];
  skipped: { path: string; reason: PlanSkipReason }[];
  skippedCount: number;
  // Names the server would refuse: left out and listed, so the rest can still be sent
  refused: { path: string; refusal: PathRefusal }[];
  refusedCount: number;
  overCap: "files" | "bytes" | null;
};

// DESIGN.md §6.4 and §6.5: at most 200 paths listed, and none longer than 1,024 characters
export const MAX_LISTED = 200;
const MAX_LISTED_CHARS = 1024;
const FALLBACK_LABEL = "Picked folder";

const CONTROL = /\p{Cc}/gu;
const REPLACEMENT = String.fromCodePoint(0xfffd);

// A refused name can hold control characters or a lone surrogate: shown as U+FFFD instead
const listed = (raw: string) => {
  const path = raw.replace(CONTROL, REPLACEMENT);
  const cut = path.length > MAX_LISTED_CHARS ? `${path.slice(0, MAX_LISTED_CHARS - 1)}…` : path;
  return cut.toWellFormed();
};

function splitLabel(relativePath: string): { label: string; rest: string } {
  const slash = relativePath.indexOf("/");
  if (slash === -1) return { label: FALLBACK_LABEL, rest: relativePath };
  const label = relativePath.slice(0, slash).trim().slice(0, 200) || FALLBACK_LABEL;
  return { label, rest: relativePath.slice(slash + 1) };
}

// The skip-list folder a file sits in, as its path from the picked folder, or null
function skippedFolderOf(rest: string): string | null {
  const segments = rest.split("/");
  for (let i = 0; i < segments.length - 1; i++) {
    if (isSkippedFolderName(segments[i] ?? "")) return segments.slice(0, i + 1).join("/");
  }
  return null;
}

// DESIGN.md §6.2: the browser applies the server's own rules before it reads a single file
export function planFolder<T>(
  entries: readonly PickedEntry<T>[],
  limits: PlanLimits,
): FolderPlan<T> {
  const claims = createPathClaims();
  const folders = new Map<string, number>();
  const plan: FolderPlan<T> = {
    label: FALLBACK_LABEL,
    files: [],
    totalBytes: 0,
    skippedFolders: [],
    skipped: [],
    skippedCount: 0,
    refused: [],
    refusedCount: 0,
    overCap: null,
  };
  const skip = (path: string, reason: PlanSkipReason) => {
    plan.skippedCount += 1;
    if (plan.skipped.length < MAX_LISTED) plan.skipped.push({ path: listed(path), reason });
  };

  for (const [index, entry] of entries.entries()) {
    const { label, rest } = splitLabel(entry.relativePath);
    if (index === 0) plan.label = label;
    const folder = skippedFolderOf(rest);
    if (folder !== null) {
      folders.set(folder, (folders.get(folder) ?? 0) + 1);
      continue;
    }
    const checked = checkPath(rest, limits);
    if (checked.kind === "refuse") {
      plan.refusedCount += 1;
      if (plan.refused.length < MAX_LISTED) {
        plan.refused.push({ path: listed(rest), refusal: checked.refusal });
      }
    } else if (checked.kind === "skip") {
      skip(checked.path, checked.reason);
    } else if (entry.size > limits.maxFileBytes) {
      skip(checked.path, "too_large");
    } else if (!claims.claim(checked.segments, "file")) {
      skip(checked.path, "case_clash");
    } else {
      plan.files.push({ path: checked.path, bytes: entry.size, source: entry.source });
      plan.totalBytes += entry.size;
    }
  }

  plan.skippedFolders = [...folders].map(([path, files]) => ({ path: listed(path), files }));
  if (plan.files.length > limits.maxFiles) plan.overCap = "files";
  else if (plan.totalBytes > limits.maxTotalBytes) plan.overCap = "bytes";
  return plan;
}
