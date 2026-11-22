import type { RepoSummary } from "@patchit/core/api/repos";
import { Ellipsis, History, Play, Plus, Trash2, Upload } from "lucide-react";
import { useId, useState } from "react";
import { usePatchRepo, useStartScan } from "@/api/mutations-sources";
import { useRepos } from "@/api/queries";
import { Failure, PageHeader } from "@/components/bits";
import { ForgetRepo } from "@/components/forget-repo";
import { HistoryScanDialog } from "@/components/history-scan";
import { NewChip, ScanStatusText } from "@/components/signals";
import { SourceIcon } from "@/components/source-icon";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { TierGlyph } from "@/components/tier-glyph";
import { textTone } from "@/components/tier-tone";
import { Toggle } from "@/components/toggle";
import { TriageStrip } from "@/components/triage-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ago } from "@/lib/format";
import { hasHistory } from "@/lib/history-scan";
import { href } from "@/lib/nav";
import { onFirstScan, repoNewText } from "@/lib/new-since";
import { tierSegments } from "@/lib/triage";
import { go } from "@/lib/use-route";
import { Welcome } from "@/screens/sources/welcome";

// A tier's count on a card: its glyph in the tier's colour, then the words
function TierCount({ tier, text }: { tier: "malicious" | "kev"; text: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-foreground">
      <TierGlyph tier={tier} className={`size-3.5 ${textTone[tier]}`} />
      {text}
    </span>
  );
}

function RepoCard({ repo }: { repo: RepoSummary }) {
  const id = useId();
  const [forgetting, setForgetting] = useState(false);
  const [history, setHistory] = useState(false);
  const scan = useStartScan();
  const patch = usePatchRepo();
  const scanNow = () =>
    scan.mutate(
      { repoId: repo.id, body: { history: false, trigger: "user" } },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );
  const counts = repo.counts;
  const last = repo.lastScan;
  const newText = repoNewText(counts, last?.trigger ?? null, onFirstScan(repo));

  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
      <a
        href={href({ name: "findings", repoId: repo.id, fingerprint: null })}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <SourceIcon kind={repo.kind} className="size-8 rounded-lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-display text-[15.5px] font-semibold">{repo.label}</span>
            {repo.github?.private && <Badge variant="outline">Private</Badge>}
          </div>
          {counts && (
            <TriageStrip segments={tierSegments(counts.tiers)} className="mt-2 max-w-72" />
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {last ? (
              <span className="flex items-center gap-1.5">
                <ScanStatusText status={last.status} />
                {ago(last.finishedAt ?? last.startedAt)}
                {last.trigger === "daily" && " · daily"}
              </span>
            ) : (
              <span>Not scanned yet</span>
            )}
            {counts && <span>{counts.open} open</span>}
            {counts && counts.malicious > 0 && (
              <TierCount tier="malicious" text={`${counts.malicious} malicious`} />
            )}
            {counts && counts.kev > 0 && (
              <TierCount tier="kev" text={`${counts.kev} known exploited`} />
            )}
            {newText && <NewChip>{newText}</NewChip>}
          </div>
        </div>
      </a>
      <div className="flex flex-wrap items-center gap-2">
        {repo.kind !== "upload" && (
          <label className="flex items-center gap-2 px-1 text-sm" htmlFor={id}>
            <Toggle
              id={id}
              checked={repo.dailyRescan}
              disabled={patch.isPending}
              onCheckedChange={(dailyRescan) =>
                patch.mutate({ repoId: repo.id, body: { dailyRescan } })
              }
            />
            Daily
          </label>
        )}
        {hasHistory(repo.kind) ? (
          <Button variant="outline" onClick={scanNow} disabled={scan.isPending}>
            <Play />
            Scan now
          </Button>
        ) : (
          <Button variant="outline" onClick={() => go({ name: "upload", repoId: repo.id })}>
            <Upload />
            Pick the folder again
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label={`More for ${repo.label}`} />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max">
            {hasHistory(repo.kind) && (
              <DropdownMenuItem onClick={() => setHistory(true)}>
                <History />
                Scan with history
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onClick={() => setForgetting(true)}>
              <Trash2 />
              Forget
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {scan.error && <Failure failure={scan.error.failure} />}
      {patch.error && <Failure failure={patch.error.failure} />}
      <ForgetRepo repo={repo} open={forgetting} onOpenChange={setForgetting} />
      {hasHistory(repo.kind) && (
        <HistoryScanDialog
          repo={{ id: repo.id, kind: repo.kind, label: repo.label }}
          open={history}
          onOpenChange={setHistory}
        />
      )}
    </li>
  );
}

// Screen 1's home: saved repositories, or Welcome when there are none
export function Repos() {
  const repos = useRepos();

  if (repos.isPending) return <PageSkeleton what="repositories" />;
  if (repos.isError) {
    return (
      <>
        <PageHeader title="Repositories" />
        <QueryFailure
          failure={repos.error.failure}
          what="repositories"
          onRetry={() => repos.refetch()}
        />
      </>
    );
  }
  if (repos.data.repos.length === 0) return <Welcome firstRun />;

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Saved repositories with Daily on are re-scanned every day while patchit runs."
        actions={
          <Button onClick={() => go({ name: "welcome" })}>
            <Plus />
            Add a repository
          </Button>
        }
      />
      <ul className="flex flex-col gap-3">
        {repos.data.repos.map((repo) => (
          <RepoCard key={repo.id} repo={repo} />
        ))}
      </ul>
    </>
  );
}
