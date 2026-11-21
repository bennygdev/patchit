import { previousFinishedScan, resolveBaseline } from "@patchit/core/findings/baseline";
import { readFindings } from "@patchit/core/findings/evaluate";
import type { ThreatLookup } from "@patchit/core/threat/lookup";
import type { DailyStore, NewCounts } from "./types.ts";

// DESIGN.md §3.8: counted on the Open tab, so ignored and suppressed findings never count as new
export async function newCounts(
  store: DailyStore,
  repoId: string,
  scanId: string,
  lookup: ThreatLookup | null,
  now: Date,
): Promise<NewCounts | null> {
  const { scans } = await store.scans.list(repoId);
  const scan = scans.find((s) => s.id === scanId);
  if (scan === undefined || scan.status !== "done") return null;
  const stored = await store.baselines.get(repoId);
  const baseline = resolveBaseline(scans, stored.kind === "ok" ? stored.value : null);
  const baselineScan = scans.find((s) => s.id === baseline?.scanId) ?? null;
  const previousRef = previousFinishedScan(scans, scanId);
  const previous = scans.find((s) => s.id === previousRef?.id) ?? null;
  const read = readFindings({
    findings: scan.findings,
    previous: previous?.findings ?? null,
    baseline: baselineScan?.findings ?? null,
    triage: await store.triage.getOrEmpty(repoId),
    explanations: new Map(),
    lookup,
    now,
  });
  const open = read.findings.filter((e) => e.tab === "open");
  const fresh = open.filter((e) => e.newSinceBaseline);
  return {
    newSinceBaseline: fresh.length,
    newSinceLast: open.filter((e) => e.newSinceLast).length,
    newKev: fresh.filter((e) => e.tier === "kev").length,
    newMalicious: fresh.filter((e) => e.tier === "malicious").length,
  };
}
