import { Play, Sparkles, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useSetBaseline, useUnresolve } from "@/api/mutations-results";
import { useStartScan } from "@/api/mutations-sources";
import { useFindings, useRepo, useRepoScans } from "@/api/queries";
import { Blankslate, Failure, PageHeader } from "@/components/bits";
import { ExportMenu } from "@/components/export-menu";
import { HistoryScanButton } from "@/components/history-scan";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  activeFilterCount,
  type Filters,
  type Grouping,
  group,
  inTab,
  noFilters,
  scopeText,
  type Tab,
  tabCounts,
  tabs,
} from "@/lib/findings";
import { formatDateTime, plural } from "@/lib/format";
import { hasHistory } from "@/lib/history-scan";
import { href } from "@/lib/nav";
import { go } from "@/lib/use-route";
import { BulkBar } from "@/screens/results/bulk-bar";
import { FindingRow } from "@/screens/results/finding-row";
import { FindingSheet } from "@/screens/results/finding-sheet";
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

// Screen 4: every finding of the latest scan, ranked, in four tabs
export function Findings({ repoId, fingerprint }: { repoId: string; fingerprint: string | null }) {
  const list = useFindings(repoId);
  const repoQuery = useRepo(repoId);
  const repo = repoQuery.data?.repo;
  const startScan = useStartScan();
  const setBaseline = useSetBaseline();
  const unresolve = useUnresolve();
  const repoScans = useRepoScans(repoId);
  const [resolved, setResolved] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("open");
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [grouping, setGrouping] = useState<Grouping>("ranked");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const data = list.data;
  const shown = useMemo(
    () => (data ? inTab(data.findings, tab, filters) : []),
    [data, tab, filters],
  );
  const groups = useMemo(() => group(shown, data?.units ?? [], grouping), [shown, data, grouping]);

  const scanNow = () =>
    startScan.mutate(
      { repoId, body: { history: false, trigger: "user" } },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );

  if (list.isPending || repoQuery.isPending) return <PageSkeleton what="findings" rows={5} />;
  if (repo && repo.lastScan === null) {
    return (
      <>
        <PageHeader title={repo.label} />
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
        <PageHeader title={repo?.label ?? "Findings"} />
        <QueryFailure failure={list.error.failure} what="findings" onRetry={() => list.refetch()} />
      </>
    );
  }
  if (!data) return null;

  const actionError = startScan.error ?? setBaseline.error ?? unresolve.error;
  // DESIGN.md §3.5: without KEV or EPSS data, tiers 2 and 4 can't be worked out
  const { kev, epss } = data.threatAvailable;
  const missingThreat = !kev && !epss ? "KEV and EPSS" : !kev ? "KEV" : !epss ? "EPSS" : null;
  const newCount = data.findings.filter((f) => f.rank !== null && f.newSinceLast).length;
  const undoResolved = () =>
    Promise.all(resolved.map((fingerprint) => unresolve.mutateAsync({ repoId, fingerprint })))
      .then(() => setResolved([]))
      .catch(() => undefined);
  const counts = tabCounts(data.findings);
  const sinceLabel = data.baseline?.isFirstScan ? "since first scan" : "since the baseline";
  const baselineScan = repoScans.data?.scans.find((s) => s.id === data.baseline?.scanId);
  const filtered = activeFilterCount(filters) > 0;
  const picked = shown.filter((f) => selected.has(f.fingerprint));
  const allPicked = shown.length > 0 && picked.length === shown.length;
  const pick = (fp: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(fp);
    else next.delete(fp);
    setSelected(next);
  };
  const changeTab = (next: Tab) => {
    setTab(next);
    setSelected(new Set());
  };

  return (
    <>
      <PageHeader
        title={repo?.label ?? data.scan.source.label}
        description={`Latest scan ${formatDateTime(data.scan.startedAt)} · ${plural(data.counts.open, "open finding")}${newCount > 0 ? `, ${newCount} new since last scan` : ""}`}
        actions={
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={href({ name: "scan", scanId: data.scan.id })} />}
            >
              Scan details
            </Button>
            <ExportMenu repoId={repoId} />
            {repo && hasHistory(repo.kind) && (
              <HistoryScanButton repo={{ id: repo.id, kind: repo.kind, label: repo.label }} />
            )}
            {repo?.kind !== "upload" && (
              <Button onClick={scanNow} disabled={startScan.isPending}>
                <Play />
                Scan now
              </Button>
            )}
          </>
        }
      />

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
          className="mb-4 flex w-full items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-left text-sm"
        >
          <Sparkles className="size-4 shrink-0 text-primary" />
          {plural(data.counts.provisionallyIgnored, "finding")} provisionally ignored by the AI.
          They stay open until you confirm or dismiss. Review
        </button>
      )}

      <Tabs value={tab} onValueChange={changeTab} className="mb-4">
        <TabsList className="w-full justify-start overflow-x-auto md:w-fit md:overflow-visible">
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t} className="flex-none">
              {tabText[t]}
              <Badge variant="secondary" className="ml-1">
                {counts[t]}
              </Badge>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <p className="mb-3 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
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

      {resolved.length > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm" role="status">
          Marked {plural(resolved.length, "finding")} resolved.
          <Button variant="outline" size="sm" onClick={undoResolved} disabled={unresolve.isPending}>
            <Undo2 />
            Undo
          </Button>
        </p>
      )}

      {actionError && (
        <div className="mb-3">
          <Failure failure={actionError.failure} />
        </div>
      )}

      <FindingsToolbar
        filters={filters}
        onFilters={setFilters}
        grouping={grouping}
        onGrouping={setGrouping}
        sinceLabel={sinceLabel}
      />

      {shown.length === 0 ? (
        <div className="mt-4">
          <Blankslate title={filtered ? "No findings match these filters" : emptyText[tab]} />
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-xl border bg-card">
          <Label className="flex items-center gap-3 border-b px-3 py-2 font-normal text-muted-foreground md:px-4">
            <Checkbox
              checked={allPicked}
              indeterminate={picked.length > 0 && !allPicked}
              onCheckedChange={(on) =>
                setSelected(on ? new Set(shown.map((f) => f.fingerprint)) : new Set())
              }
            />
            Select {scopeText(shown.length, filtered)}
          </Label>
          {groups.map((g) => (
            <div key={g.key}>
              {g.title && (
                <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-2 text-sm">
                  <span className="font-medium">{g.title}</span>
                  <span className="text-muted-foreground">
                    {plural(g.findings.length, "finding")}
                  </span>
                  {g.unit?.rank && <Badge variant="outline">Unit rank #{g.unit.rank}</Badge>}
                </div>
              )}
              <ul className="divide-y border-b last:border-b-0">
                {g.findings.map((f) => (
                  <FindingRow
                    key={f.fingerprint}
                    f={f}
                    repoId={repoId}
                    selected={selected.has(f.fingerprint)}
                    onSelect={(on) => pick(f.fingerprint, on)}
                    sinceLabel={sinceLabel}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <BulkBar
        repoId={repoId}
        tab={tab}
        selected={picked}
        scope={
          picked.length === shown.length
            ? scopeText(picked.length, filtered)
            : plural(picked.length, "finding")
        }
        onClear={() => setSelected(new Set())}
        onResolved={setResolved}
      />

      <div className="mt-6">
        <RepoScans repoId={repoId} baseline={data.baseline} />
      </div>

      {fingerprint && (
        <FindingSheet
          key={fingerprint}
          repoId={repoId}
          fingerprint={fingerprint}
          sinceLabel={sinceLabel}
          onClose={() => go({ name: "findings", repoId, fingerprint: null })}
        />
      )}
    </>
  );
}
