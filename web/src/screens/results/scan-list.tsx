import type { ScanSummary } from "@patchit/core/api/scans";
import type { ReactNode } from "react";
import { useState } from "react";
import { useAllScans, useRepos } from "@/api/queries";
import { Blankslate, PageHeader } from "@/components/bits";
import { Choice } from "@/components/choice";
import { ScanStatusText } from "@/components/signals";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { TriageStrip } from "@/components/triage-line";
import { Button } from "@/components/ui/button";
import { duration, formatDateTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { firstScanIds, scanCountText } from "@/lib/new-since";
import { tierSegments } from "@/lib/triage";
import { go } from "@/lib/use-route";

const triggerText = { user: "You", verify: "Rescan to verify", daily: "Daily" } as const;

// One scan per row, newest first; `extra` adds a repository's own controls to a row
export function ScanRows({
  scans,
  firstIds,
  showLabel,
  extra,
}: {
  scans: ScanSummary[];
  firstIds: ReadonlySet<string>;
  showLabel: boolean;
  extra?: (scan: ScanSummary) => ReactNode;
}) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {scans.map((scan) => (
        <li key={scan.id} className="flex flex-wrap items-center gap-x-3 pr-3">
          <a
            href={href({ name: "scan", scanId: scan.id })}
            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50"
          >
            {showLabel && (
              <span className="min-w-0 flex-1 truncate font-medium max-sm:basis-full">
                {scan.source.label}
              </span>
            )}
            <ScanStatusText status={scan.status} />
            <span className="text-sm text-muted-foreground">
              {triggerText[scan.trigger]} · {formatDateTime(scan.startedAt)}
              {scan.source.history ? " · with history" : ""}
              {scan.status === "done" && scan.finishedAt !== null
                ? ` · took ${duration(scan.startedAt, scan.finishedAt)}`
                : ""}
            </span>
            <span className="flex w-full flex-col gap-1.5 text-sm text-muted-foreground sm:ml-auto sm:w-40 sm:items-end sm:text-right">
              {scanCountText(scan, firstIds.has(scan.id))}
              {scan.status === "done" && scan.counts && (
                <TriageStrip segments={tierSegments(scan.counts.tiers)} className="w-full" />
              )}
            </span>
          </a>
          {extra?.(scan)}
        </li>
      ))}
    </ul>
  );
}

const ALL = "all";

// Every scan of every saved repository, newest first: the scan history
export function ScanList() {
  const scans = useAllScans(3000);
  const repos = useRepos();
  const [repoId, setRepoId] = useState<string>(ALL);

  if (scans.isPending) return <PageSkeleton what="scans" />;
  if (scans.isError) {
    return (
      <>
        <PageHeader title="Scans" />
        <QueryFailure failure={scans.error.failure} what="scans" onRetry={() => scans.refetch()} />
      </>
    );
  }
  const repoList = repos.data?.repos ?? [];
  const list = repoId === ALL ? scans.data : scans.data.filter((s) => s.repoId === repoId);

  return (
    <>
      <PageHeader
        title="Scans"
        description="Every scan is kept, so you can look back at any of them."
        actions={
          repoList.length > 1 && (
            <Choice
              label="Repository"
              value={repoId}
              className="w-56"
              options={[
                { value: ALL, label: "All repositories" },
                ...repoList.map((r) => ({ value: r.id, label: r.label })),
              ]}
              onChange={setRepoId}
            />
          )
        }
      />
      {scans.data.length === 0 ? (
        <Blankslate
          title="No scans yet"
          action={<Button onClick={() => go({ name: "welcome" })}>Add a repository</Button>}
        >
          Scan a folder or a GitHub repository to see it here.
        </Blankslate>
      ) : (
        <ScanRows scans={list} firstIds={firstScanIds(scans.data)} showLabel={repoId === ALL} />
      )}
    </>
  );
}
