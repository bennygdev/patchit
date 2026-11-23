import type { FindingView } from "@patchit/core/api/findings";
import type { Tab } from "@patchit/core/findings/tabs";
import { Play } from "lucide-react";
import { useMemo, useState } from "react";
import { useMarkDone } from "@/api/mutations-results";
import { useStartScan } from "@/api/mutations-sources";
import { useFindings, useRepo, useRepoScans } from "@/api/queries";
import { Blankslate, Failure } from "@/components/bits";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { TriageLine } from "@/components/triage-line";
import { Button } from "@/components/ui/button";
import {
  activeFilterCount,
  type Filters,
  type Grouping,
  group,
  inTab,
  noFilters,
  tabCounts,
} from "@/lib/findings";
import { upgradeTargets } from "@/lib/fix-targets";
import { formatDateTime } from "@/lib/format";
import { newSinceText, tallyText } from "@/lib/new-since";
import { triageSegments } from "@/lib/triage";
import { go } from "@/lib/use-route";
import { copyAllUnits } from "@/screens/ai/prompt-files";
import { FindingSheet } from "@/screens/results/finding-sheet";
import { FindingsActions } from "@/screens/results/findings-actions";
import { FindingsHeader } from "@/screens/results/findings-header";
import { FindingsList } from "@/screens/results/findings-list";
import { FindingsNotices } from "@/screens/results/findings-notices";
import { FindingsTabs } from "@/screens/results/findings-tabs";
import { RepoScans } from "@/screens/results/repo-scans";

const emptyText: Record<Tab, string> = {
  open: "Nothing open. patchit checks again every day.",
  ignored: "Nothing ignored.",
  suppressed: "No findings carry a suppression comment.",
  fixed: "Nothing has been fixed since the first scan yet.",
};

// Screen 4: every finding of the latest scan, ranked, in four tabs
export function Findings({ repoId, fingerprint }: { repoId: string; fingerprint: string | null }) {
  const list = useFindings(repoId);
  const repoQuery = useRepo(repoId);
  const repo = repoQuery.data?.repo;
  const startScan = useStartScan();
  const markDone = useMarkDone(repoId);
  const repoScans = useRepoScans(repoId);
  const [tab, setTab] = useState<Tab>("open");
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [grouping, setGrouping] = useState<Grouping>("ranked");
  const [startAtFix, setStartAtFix] = useState(false);

  const data = list.data;
  const shown = useMemo(
    () => (data ? inTab(data.findings, tab, filters) : []),
    [data, tab, filters],
  );
  const groups = useMemo(() => group(shown, data?.units ?? [], grouping), [shown, data, grouping]);
  const segments = useMemo(() => triageSegments(data?.findings ?? []), [data]);
  const targets = useMemo(() => upgradeTargets(data?.units ?? []), [data]);
  const copyAll = useMemo(() => copyAllUnits(data?.units ?? [], data?.findings ?? []), [data]);

  const scanNow = () =>
    startScan.mutate(
      { repoId, body: { history: false, trigger: "user" } },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );
  const header = (line?: string, short?: string) => (
    <FindingsHeader
      repo={repo ?? null}
      title={repo?.label ?? data?.scan.source.label ?? "Findings"}
      line={line}
      short={short}
      actions={
        data && (
          <FindingsActions
            repo={repo}
            repoId={repoId}
            scanId={data.scan.id}
            onScanNow={scanNow}
            scanning={startScan.isPending}
          />
        )
      }
    />
  );

  if (list.isPending || repoQuery.isPending) return <PageSkeleton what="findings" rows={5} />;
  if (repo && repo.lastScan === null) {
    return (
      <>
        {header()}
        <Blankslate
          title="Not scanned yet"
          action={
            repo.kind === "upload" ? undefined : (
              <Button onClick={scanNow} disabled={startScan.isPending}>
                <Play />
                Scan now
              </Button>
            )
          }
        >
          Scan it to see what patchit finds.
        </Blankslate>
        {startScan.error && <Failure failure={startScan.error.failure} />}
      </>
    );
  }
  if (list.isError) {
    return (
      <>
        {header()}
        <QueryFailure failure={list.error.failure} what="findings" onRetry={() => list.refetch()} />
      </>
    );
  }
  if (!data) return null;

  const actionError = startScan.error ?? markDone.error;
  const newCount = data.findings.filter((f) => f.rank !== null && f.newSinceLast).length;
  // DESIGN.md §3.8: a first scan has no earlier scan to be new against
  const firstScan = data.previousScanId === null;
  const baselineScan = repoScans.data?.scans.find((s) => s.id === data.baseline?.scanId);
  const baselineText =
    data.baseline && !firstScan
      ? newSinceText(baselineScan?.startedAt ?? data.baseline.setAt)
      : null;
  const filtered = activeFilterCount(filters) > 0;
  const tally = tallyText(data.counts.open, newCount, firstScan);
  const rescanNote = repo?.kind === "upload" ? " Pick the folder again to rescan." : "";
  const pickTier = (tier: Filters["tier"]) => {
    setFilters({ ...filters, tier });
    if (tier !== null) setTab("open");
  };
  const toggleDone = (f: FindingView) =>
    markDone.mutate({ fingerprint: f.fingerprint, done: f.done === null });
  const openFix = (fp: string) => {
    setStartAtFix(true);
    go({ name: "findings", repoId, fingerprint: fp });
  };

  return (
    <>
      {header(
        `Scanned ${formatDateTime(data.scan.startedAt)}: ${tally.line}${rescanNote}`,
        tally.short,
      )}

      <FindingsNotices
        threat={data.threatAvailable}
        provisional={tab === "open" && !filters.aiSuggested ? data.counts.provisionallyIgnored : 0}
        onReview={() => setFilters({ ...noFilters, aiSuggested: true })}
      />

      <TriageLine
        segments={segments}
        active={filters.tier}
        onPick={pickTier}
        className="mt-6 mb-5"
      />

      <FindingsTabs
        tab={tab}
        onTab={setTab}
        counts={tabCounts(data.findings)}
        repoId={repoId}
        copyAll={copyAll}
        toolbar={{
          filters,
          onFilters: setFilters,
          grouping,
          onGrouping: setGrouping,
          showNew: !firstScan,
          baselineText,
        }}
      />

      {actionError && (
        <div className="mb-3">
          <Failure failure={actionError.failure} />
        </div>
      )}

      {shown.length === 0 ? (
        <Blankslate title={filtered ? "No findings match these filters" : emptyText[tab]} />
      ) : (
        <FindingsList
          groups={groups}
          repoId={repoId}
          targets={targets}
          firstScan={firstScan}
          onToggleDone={toggleDone}
          busyFingerprint={markDone.isPending ? (markDone.variables?.fingerprint ?? null) : null}
          onFix={openFix}
        />
      )}

      <div className="mt-8">
        <RepoScans repoId={repoId} baseline={data.baseline} />
      </div>

      {fingerprint && (
        <FindingSheet
          key={fingerprint}
          repoId={repoId}
          fingerprint={fingerprint}
          firstScan={firstScan}
          startAtFix={startAtFix}
          onClose={() => {
            setStartAtFix(false);
            go({ name: "findings", repoId, fingerprint: null });
          }}
        />
      )}
    </>
  );
}
