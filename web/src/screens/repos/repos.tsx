import type { RepoSummary } from "@patchit/core/api/repos";
import { Play, Plus, Upload } from "lucide-react";
import { useId, useState } from "react";
import { usePatchRepo, useStartScan } from "@/api/mutations-sources";
import { useRepos } from "@/api/queries";
import { Failure, PageHeader } from "@/components/bits";
import { ForgetRepo } from "@/components/forget-repo";
import { HistoryScanButton } from "@/components/history-scan";
import { NewChip, ScanStatusText } from "@/components/signals";
import { SourceIcon } from "@/components/source-icon";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { TierGlyph } from "@/components/tier-glyph";
import { textTone } from "@/components/tier-tone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ago } from "@/lib/format";
import { hasHistory } from "@/lib/history-scan";
import { href } from "@/lib/nav";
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
  const scan = useStartScan();
  const patch = usePatchRepo();
  const scanNow = () =>
    scan.mutate(
      { repoId: repo.id, body: { history: false, trigger: "user" } },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );
  const counts = repo.counts;
  const last = repo.lastScan;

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
            {counts && counts.newSinceLast > 0 && (
              <NewChip>{`${counts.newSinceLast} new since ${last?.trigger === "daily" ? "yesterday" : "last scan"}`}</NewChip>
            )}
          </div>
        </div>
      </a>
      <div className="flex flex-wrap items-center gap-2">
        {repo.kind !== "upload" && (
          <label className="flex items-center gap-2 px-1 text-sm" htmlFor={id}>
            <Switch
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
          <>
            <Button variant="outline" onClick={scanNow} disabled={scan.isPending}>
              <Play />
              Scan now
            </Button>
            <HistoryScanButton repo={{ id: repo.id, kind: repo.kind, label: repo.label }} />
          </>
        ) : (
          <Button variant="outline" onClick={() => go({ name: "upload", repoId: repo.id })}>
            <Upload />
            Pick the folder again
          </Button>
        )}
        <Button variant="ghost" className="text-destructive" onClick={() => setForgetting(true)}>
          Forget
        </Button>
      </div>
      {scan.error && <Failure failure={scan.error.failure} />}
      {patch.error && <Failure failure={patch.error.failure} />}
      <ForgetRepo repo={repo} open={forgetting} onOpenChange={setForgetting} />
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
