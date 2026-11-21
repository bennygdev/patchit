import { type PassState, passStatus, remainingOf } from "@patchit/core/ai/pass/state";
import type { Explanation } from "@patchit/core/api/ai";
import type { FindingCounts } from "@patchit/core/api/common";
import type { UnitView } from "@patchit/core/api/findings";
import type { RepoSummary } from "@patchit/core/api/repos";
import type { AiPassStatus, ScanDetail, ScanSummary } from "@patchit/core/api/scans";
import { resolveBaseline } from "@patchit/core/findings/baseline";
import type { Unit } from "@patchit/core/findings/units";
import type { RepoFile } from "../store/repos.ts";
import type { ScanFile } from "../store/scan-file.ts";
import type { RepoData, ScanRead } from "./reads.ts";

// DESIGN.md §16.4: the pass's own status, with why it stopped and what's left
export function aiStatusOf(state: PassState): AiPassStatus {
  return { ...passStatus(state), error: state.error, remaining: remainingOf(state) };
}

export function countsOf(read: ScanRead | null): FindingCounts | null {
  return read === null || read.scan.status !== "done" ? null : read.read.summary;
}

export function scanSummaryOf(scan: ScanFile, counts: FindingCounts | null): ScanSummary {
  return {
    id: scan.id,
    repoId: scan.repoId,
    status: scan.status,
    trigger: scan.trigger,
    startedAt: scan.startedAt,
    finishedAt: scan.finishedAt,
    source: scan.source,
    counts,
    error: scan.error,
  };
}

export function scanDetailOf(scan: ScanFile, counts: FindingCounts | null): ScanDetail {
  return {
    ...scanSummaryOf(scan, counts),
    lanes: scan.lanes,
    data: scan.data,
    repoConfigs: scan.repoConfigs,
    repoConfigsCount: scan.repoConfigsCount,
    skipped: scan.skipped,
    skippedCount: scan.skippedCount,
    notes: scan.notes,
    ai: aiStatusOf(scan.ai),
  };
}

function repoParts(repo: RepoFile): Pick<RepoSummary, "github" | "local"> {
  if (repo.kind === "github") {
    const { owner, name, defaultBranch, ref, private: isPrivate } = repo.github;
    return { github: { owner, name, defaultBranch, ref, private: isPrivate }, local: null };
  }
  if (repo.kind === "local") return { github: null, local: { path: repo.local.path } };
  return { github: null, local: null };
}

// The newest scan of any status, and the counts of the newest finished one
export function repoSummaryOf(data: RepoData, latest: ScanRead | null): RepoSummary {
  const newest = data.scans[0] ?? null;
  const counts = countsOf(latest);
  const { repo } = data;
  return {
    id: repo.id,
    kind: repo.kind,
    label: repo.label,
    createdAt: repo.createdAt,
    dailyRescan: repo.dailyRescan,
    ...repoParts(repo),
    lastScan:
      newest === null ? null : scanSummaryOf(newest, newest.id === latest?.scan.id ? counts : null),
    baseline: resolveBaseline(data.scans, data.baselineFile),
    counts,
  };
}

export function unitViewOf(unit: Unit, scan: ScanFile, explanation: Explanation | null): UnitView {
  return {
    unitId: unit.unitId,
    key: unit.key,
    kind: unit.kind,
    title: unit.title,
    rank: unit.rank,
    fingerprints: [...unit.fingerprints],
    targets: Object.hasOwn(scan.targets, unit.key) ? (scan.targets[unit.key] ?? []) : [],
    explanation: {
      state: explanation?.state ?? "none",
      provider: explanation?.provider ?? null,
      model: explanation?.model ?? null,
      createdAt: explanation?.createdAt ?? null,
    },
  };
}
