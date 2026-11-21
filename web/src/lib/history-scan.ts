import type { SourceKind } from "@patchit/core/api/common";

export type HistoryKind = Exclude<SourceKind, "upload">;

// DESIGN.md §6.2 and §6.6: an upload has no git history, so only GitHub and local folders do
export function hasHistory(kind: SourceKind): kind is HistoryKind {
  return kind !== "upload";
}

export const HISTORY_INTRO =
  "Betterleaks also reads every past commit, so it finds secrets that were deleted but are still in every clone. It takes longer than a normal scan. Only this scan includes the history: daily re-scans never do.";

export const NO_GIT =
  "patchit didn't find git when it started. Install git, then start patchit again.";

// DESIGN.md §6.6: what the UI says before a GitHub and before a local history scan
export function historyWarning(kind: HistoryKind): string {
  if (kind === "github") {
    return "patchit clones the whole repository from GitHub with your token, pull-request branches (refs/pull/*) included, outside contributors' too. Anyone who can see the repository on GitHub can see them, so a secret in one is a real leak.";
  }
  return "patchit clones the folder's history with git first. git has had bugs where cloning a crafted repository ran code (CVE-2024-32004), so only scan the history of folders you trust, and keep git up to date. Settings shows the version patchit uses.";
}
