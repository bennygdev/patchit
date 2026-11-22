import type { FindingsResponse, FindingView } from "@patchit/core/api/findings";
import { Play, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { useMarkDone, useSetBaseline } from "@/api/mutations-results";
import { useStartScan } from "@/api/mutations-sources";
import { useFindings, useRepo, useRepoScans } from "@/api/queries";
import { Blankslate, Failure } from "@/components/bits";
import { ExportMenu } from "@/components/export-menu";
import { HistoryScanButton } from "@/components/history-scan";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { TriageLine } from "@/components/triage-line";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { WideTab, WideTabsList } from "@/components/wide-tabs";
import {
  activeFilterCount,
  type Filters,
  type Grouping,
  group,
  inTab,
  noFilters,
  type Tab,
  tabCounts,
  tabs,
} from "@/lib/findings";
import { formatDateTime, plural } from "@/lib/format";
import { hasHistory } from "@/lib/history-scan";
import { href } from "@/lib/nav";
import { triageSegments } from "@/lib/triage";
import { go } from "@/lib/use-route";
import { CopyAllPrompts } from "@/screens/ai/fix-prompt";
import { copyAllUnits } from "@/screens/ai/prompt-files";
import { FindingSheet } from "@/screens/results/finding-sheet";
import { FindingTag } from "@/screens/results/finding-tag";
import { FindingsHeader } from "@/screens/results/findings-header";
import { FindingsToolbar } from "@/screens/results/findings-toolbar";
import { RepoScans } from "@/screens/results/repo-scans";

const tabText: Record<Tab, string> = {
  open: "Open",
  ignored: "Ignored",
  suppressed: "Suppressed in code",
  fixed: "Fixed",
};

const emptyText: Record<Tab, string> = {
  open: "Nothing open. patchit checks again every day.",
  ignored: "Nothing ignored.",
  suppressed: "No findings carry a suppression comment.",
  fixed: "Nothing has been fixed since the first scan yet.",
};

// The version each package's unit upgrades to, for the tag's version step (DESIGN.md §9.5)
function upgradeTargets(units: FindingsResponse["units"]): Map<string, string> {
  const to = new Map<string, string>();
  for (const unit of units) {
    for (const t of unit.targets) {
      if (t.kind === "upgrade" && t.to) to.set(`${unit.unitId}:${t.name}`, t.to);
    }
  }
  return to;
}

// Screen 4: every finding of the latest scan, ranked, in four tabs
export function Findings({ repoId, fingerprint }: { repoId: string; fingerprint: string | null }) {
  const list = useFindings(repoId);
  const repoQuery = useRepo(repoId);
  const repo = repoQuery.data?.repo;
  const startScan = useStartScan();
  const setBaseline = useSetBaseline();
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
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={href({ name: "scan", scanId: data.scan.id })} />}
            >
              Scan details
            </Button>
            {repo && hasHistory(repo.kind) && (
              <HistoryScanButton repo={{ id: repo.id, kind: repo.kind, label: repo.label }} />
            )}
            <ExportMenu repoId={repoId} />
            {repo?.kind !== "upload" && (
              <Button onClick={scanNow} disabled={startScan.isPending}>
                <Play />
                Scan now
              </Button>
            )}
          </>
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

  const actionError = startScan.error ?? setBaseline.error ?? markDone.error;
  // DESIGN.md §3.5: without KEV or EPSS data, tiers 2 and 4 can't be worked out
  const { kev, epss } = data.threatAvailable;
  const missingThreat = !kev && !epss ? "KEV and EPSS" : !kev ? "KEV" : !epss ? "EPSS" : null;
  const newCount = data.findings.filter((f) => f.rank !== null && f.newSinceLast).length;
  const counts = tabCounts(data.findings);
  const sinceLabel = data.baseline?.isFirstScan ? "since first scan" : "since the baseline";
  const baselineScan = repoScans.data?.scans.find((s) => s.id === data.baseline?.scanId);
  const filtered = activeFilterCount(filters) > 0;
  const tally = `${plural(data.counts.open, "open finding")}${newCount > 0 ? `, ${newCount} new since the last scan` : ""}`;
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
        `Scanned ${formatDateTime(data.scan.startedAt)}: ${tally}.${rescanNote}`,
        `${data.counts.open} open${newCount > 0 ? `, ${newCount} new` : ""}.`,
      )}

      {missingThreat && (
        <p className="mb-4 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
          {missingThreat} not available, so findings are ranked by the other signals. Refresh the
          threat data in Settings.
        </p>
      )}

      {data.counts.provisionallyIgnored > 0 && tab === "open" && !filters.aiSuggested && (
        <button
          type="button"
          onClick={() => setFilters({ ...noFilters, aiSuggested: true })}
          className="mb-4 flex w-full items-center gap-2 rounded-lg border p-3 text-left text-sm hover:bg-muted/50"
        >
          <Sparkles className="size-4 shrink-0" />
          {plural(data.counts.provisionallyIgnored, "finding")} provisionally ignored by the AI.
          They stay open until you confirm or dismiss. Review
        </button>
      )}

      <TriageLine
        segments={segments}
        active={filters.tier}
        onPick={pickTier}
        className="mt-6 mb-5"
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={setTab} className="w-full md:w-auto">
          <WideTabsList>
            {tabs.map((t) => (
              <WideTab key={t} value={t} className="max-md:flex-col max-md:gap-0">
                <span className={t === "suppressed" ? "max-md:hidden" : undefined}>
                  {tabText[t]}
                </span>
                {t === "suppressed" && <span className="md:hidden">Suppressed</span>}
                <small className="text-xs text-muted-foreground md:ml-1">{counts[t]}</small>
              </WideTab>
            ))}
          </WideTabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "open" && copyAll.unitIds.length > 0 && (
            <CopyAllPrompts repoId={repoId} unitIds={copyAll.unitIds} />
          )}
          <FindingsToolbar
            filters={filters}
            onFilters={setFilters}
            grouping={grouping}
            onGrouping={setGrouping}
            sinceLabel={sinceLabel}
          />
        </div>
      </div>

      {tab === "open" && copyAll.skipped > 0 && (
        <p className="-mt-2 mb-2 text-xs text-muted-foreground md:text-right">
          Copy all prompts leaves out {plural(copyAll.skipped, "unit")} marked done and waiting for
          the next scan.
        </p>
      )}

      <p className="mb-4 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {data.baseline
          ? `"New ${sinceLabel}" counts from the scan of ${formatDateTime(baselineScan?.startedAt ?? data.baseline.setAt)}.`
          : "No baseline yet."}
        {data.baseline?.scanId !== data.scan.id && (
          <Button
            variant="link"
            size="xs"
            className="h-auto p-0"
            onClick={() => setBaseline.mutate({ repoId, scanId: data.scan.id })}
          >
            Count from this scan instead
          </Button>
        )}
      </p>

      {actionError && (
        <div className="mb-3">
          <Failure failure={actionError.failure} />
        </div>
      )}

      {shown.length === 0 ? (
        <Blankslate title={filtered ? "No findings match these filters" : emptyText[tab]} />
      ) : (
        <div className="grid gap-6">
          {groups.map((g) => (
            <section key={g.key} className="grid gap-3" aria-label={g.title || undefined}>
              {g.title && (
                <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium">{g.title}</span>
                  <span className="text-muted-foreground">
                    {plural(g.findings.length, "finding")}
                    {g.unit?.rank ? `, best rank ${g.unit.rank}` : ""}
                  </span>
                </h2>
              )}
              <ul className="grid gap-3">
                {g.findings.map((f) => (
                  <FindingTag
                    key={f.fingerprint}
                    f={f}
                    repoId={repoId}
                    fixTo={
                      f.package ? (targets.get(`${f.unitId}:${f.package.name}`) ?? null) : null
                    }
                    sinceLabel={sinceLabel}
                    onMarkDone={f.rank !== null ? () => toggleDone(f) : undefined}
                    onUnmark={f.done ? () => toggleDone(f) : undefined}
                    busy={markDone.isPending && markDone.variables?.fingerprint === f.fingerprint}
                    onFix={f.rank !== null ? () => openFix(f.fingerprint) : undefined}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <div className="mt-8">
        <RepoScans repoId={repoId} baseline={data.baseline} />
      </div>

      {fingerprint && (
        <FindingSheet
          key={fingerprint}
          repoId={repoId}
          fingerprint={fingerprint}
          sinceLabel={sinceLabel}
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
