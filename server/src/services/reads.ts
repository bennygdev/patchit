import type { ResolvedAi } from "@patchit/core/ai/config";
import {
  type StoredExplanation,
  storedExplanation,
  toExplanation,
  unitExplanationOf,
} from "@patchit/core/ai/explanations";
import { inputHashOf } from "@patchit/core/ai/prepare";
import type { Explanation } from "@patchit/core/api/ai";
import type { Baseline } from "@patchit/core/api/common";
import {
  type BaselineFile,
  previousFinishedScan,
  resolveBaseline,
} from "@patchit/core/findings/baseline";
import type { PastScan } from "@patchit/core/findings/done";
import { type ReadResult, readFindings } from "@patchit/core/findings/evaluate";
import { timeOf } from "@patchit/core/findings/time";
import type { TriageFile } from "@patchit/core/findings/triage";
import { type PromptInput, type PromptScan, promptInputs } from "@patchit/core/prompts/inputs";
import type { ThreatLookup } from "@patchit/core/threat/lookup";
import type { FileProblem } from "../store/problems.ts";
import type { RepoFile } from "../store/repos.ts";
import type { ScanFile } from "../store/scan-file.ts";
import type { Store } from "../store/store.ts";

// Everything one repository's routes read, loaded once per request
export type RepoData = {
  readonly repo: RepoFile;
  readonly scans: readonly ScanFile[];
  readonly problems: readonly FileProblem[];
  readonly baselineFile: BaselineFile | null;
  readonly triage: TriageFile;
  readonly explanations: ReadonlyMap<string, StoredExplanation>;
};

export type ReadStore = Pick<Store, "repos" | "scans" | "baselines" | "triage" | "explanations">;

export async function loadRepo(store: ReadStore, repoId: string): Promise<RepoData | null> {
  const repo = await store.repos.get(repoId);
  if (repo.kind !== "ok") return null;
  const [listed, baseline, triage, explained] = await Promise.all([
    store.scans.list(repoId),
    store.baselines.get(repoId),
    store.triage.getOrEmpty(repoId),
    store.explanations.get(repoId),
  ]);
  const explanations = new Map<string, StoredExplanation>();
  if (explained.kind === "ok") {
    for (const [unit, record] of Object.entries(explained.value.units)) {
      // The AI module's own schema: a record it couldn't have written is left out
      const parsed = storedExplanation.safeParse(record);
      if (parsed.success) explanations.set(unit, parsed.data);
    }
  }
  return {
    repo: repo.value,
    scans: listed.scans,
    problems: listed.problems,
    baselineFile: baseline.kind === "ok" ? baseline.value : null,
    triage,
    explanations,
  };
}

export function latestDone(data: RepoData): ScanFile | null {
  return data.scans.find((s) => s.status === "done") ?? null;
}

export type ReadDeps = {
  readonly lookup: () => ThreatLookup | null;
  readonly now: () => Date;
  readonly version: string;
  // The AI settings as they'd send now, for the inputHash that marks an explanation stale
  readonly resolvedAi: () => Promise<ResolvedAi | null>;
};

// Counts and summaries don't need explanations' staleness, so they skip the AI settings
export const countOnly = (deps: ReadDeps): ReadDeps => ({ ...deps, resolvedAi: async () => null });

export type ScanRead = {
  readonly scan: ScanFile;
  readonly read: ReadResult;
  readonly previousScanId: string | null;
  readonly baseline: Baseline | null;
  readonly inputs: ReadonlyMap<string, PromptInput>;
  readonly explanations: ReadonlyMap<string, Explanation>;
};

export function promptScanOf(scan: ScanFile): PromptScan {
  return {
    startedAt: scan.startedAt,
    source: { kind: scan.source.kind, label: scan.source.label },
    repoConfigs: scan.repoConfigs,
    advisories: scan.advisories,
    excerpts: scan.excerpts,
    targets: scan.targets,
  };
}

// The finished scans up to this one, so reading an older scan isn't changed by later ones
export function pastScans(scans: readonly ScanFile[], scan: ScanFile): PastScan[] {
  const until = timeOf(scan.startedAt);
  return scans.flatMap((s) =>
    s.status === "done" && s.finishedAt !== null && timeOf(s.startedAt) <= until
      ? [{ finishedAt: s.finishedAt, findings: s.findings }]
      : [],
  );
}

// DESIGN.md §3.5 to §3.13 and §10.7: threat data and triage joined now; an explanation whose
// unit would send something else today reads as stale
export async function readScan(data: RepoData, scan: ScanFile, deps: ReadDeps): Promise<ScanRead> {
  const previousRef = previousFinishedScan(data.scans, scan.id);
  const previous = data.scans.find((s) => s.id === previousRef?.id) ?? null;
  const baseline = resolveBaseline(data.scans, data.baselineFile);
  const baselineScan = data.scans.find((s) => s.id === baseline?.scanId) ?? null;
  const lookup = deps.lookup();
  const now = deps.now();
  const past = pastScans(data.scans, scan);
  const read = (hashes: ReadonlyMap<string, string>): ReadResult =>
    readFindings({
      findings: scan.findings,
      previous: previous?.findings ?? null,
      baseline: baselineScan?.findings ?? null,
      triage: data.triage,
      explanations: new Map(
        [...data.explanations].map(([unit, r]) => [
          unit,
          unitExplanationOf(r, hashes.get(unit) ?? null),
        ]),
      ),
      lookup,
      now,
      run: { status: scan.status, startedAt: scan.startedAt, lanes: scan.lanes },
      past,
    });
  const promptScan = promptScanOf(scan);
  const first = read(new Map());
  const resolved = await deps.resolvedAi();
  const hashes = new Map<string, string>();
  if (resolved !== null) {
    for (const [unit, input] of promptInputs(first, promptScan, new Map(), deps.version)) {
      hashes.set(unit, inputHashOf(input, resolved));
    }
  }
  const explanations = new Map<string, Explanation>();
  for (const [unit, record] of data.explanations) {
    explanations.set(unit, toExplanation(unit, record, hashes.get(unit) ?? null));
  }
  const final = read(hashes);
  return {
    scan,
    read: final,
    previousScanId: previous?.id ?? null,
    baseline,
    inputs: promptInputs(final, promptScan, explanations, deps.version),
    explanations,
  };
}
