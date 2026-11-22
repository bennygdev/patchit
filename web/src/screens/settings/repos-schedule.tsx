import type { DailyStatus } from "@patchit/core/api/doctor";
import type { RepoSummary } from "@patchit/core/api/repos";
import type { Settings } from "@patchit/core/api/settings";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MinusCircle, XCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { usePatchSettings, useRunDaily } from "@/api/mutations-system";
import { useDaily, useRepos } from "@/api/queries";
import { queryKeys } from "@/api/query-keys";
import { Blankslate, Failure, Section } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatDateTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { dailyOutcome, dailyPoll } from "@/screens/settings/logic";
import { RepoLine } from "@/screens/settings/repo-line";

const OUTCOME = {
  scanned: { icon: CheckCircle2, tone: "text-success", text: "Scanned" },
  skipped: { icon: MinusCircle, tone: "text-muted-foreground", text: "Skipped" },
  failed: { icon: XCircle, tone: "text-destructive", text: "Failed" },
} as const;

// The last daily run per repository: scanned, skipped with the reason, or failed (DESIGN.md §14)
function DailyResults({ daily, repos }: { daily: DailyStatus; repos: RepoSummary[] }) {
  const results = daily.lastResult.flatMap((r) => {
    const repo = repos.find((x) => x.id === r.repoId);
    return repo ? [{ r, repo }] : [];
  });
  if (results.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {results.map(({ r, repo }) => {
        const outcome = OUTCOME[dailyOutcome(r)];
        const Icon = outcome.icon;
        return (
          <li key={r.repoId} className="flex items-start gap-2">
            <Icon className={`mt-0.5 size-4 shrink-0 ${outcome.tone}`} aria-hidden />
            <span className="min-w-0 break-words">
              <span className="font-medium">{repo.label}</span>: {outcome.text}
              {r.error && <span className="text-muted-foreground">. {r.error.message}</span>}
              {r.ok && r.scanId && (
                <>
                  {" · "}
                  <a
                    className="underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                    href={href({ name: "scan", scanId: r.scanId })}
                  >
                    See the scan
                  </a>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function DailyJob({ settings, repos }: { settings: Settings; repos: RepoSummary[] }) {
  const id = useId();
  const [runSince, setRunSince] = useState<number | null>(null);
  // Polls only while a run is going, or just after Run now
  const daily = useDaily((q) => dailyPoll(q.state.data, runSince, Date.now()));
  const patch = usePatchSettings();
  const run = useRunDaily();
  const d = daily.data;
  const failure = (patch.error ?? run.error)?.failure ?? null;
  const running = d?.running ?? false;
  const queryClient = useQueryClient();
  const wasRunning = useRef(false);
  // A finished run brings new scans, so the lists and statistics are read again
  useEffect(() => {
    if (wasRunning.current && !running) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.repos });
      void queryClient.invalidateQueries({ queryKey: queryKeys.scans });
    }
    wasRunning.current = running;
  }, [running, queryClient]);
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label htmlFor={`${id}-daily`}>Daily refresh and re-scan</Label>
          <p className="text-xs text-muted-foreground">
            {d?.lastRunAt ? `Last run ${formatDateTime(d.lastRunAt)}. ` : "Not run yet. "}
            {settings.daily.enabled && d?.nextRunAt
              ? `Next ${formatDateTime(d.nextRunAt)}, while patchit is running.`
              : settings.daily.enabled
                ? ""
                : "Off: threat data and scans update only when you ask."}
          </p>
        </div>
        <Switch
          id={`${id}-daily`}
          checked={settings.daily.enabled}
          onCheckedChange={(enabled) => patch.mutate({ daily: { enabled } })}
        />
      </div>
      {daily.isError ? (
        <QueryFailure
          failure={daily.error.failure}
          what="the daily job"
          onRetry={() => daily.refetch()}
        />
      ) : d ? (
        <DailyResults daily={d} repos={repos} />
      ) : (
        <LineSkeleton what="the daily job" />
      )}
      <Button
        variant="outline"
        className="self-start"
        onClick={() => run.mutate(undefined, { onSuccess: () => setRunSince(Date.now()) })}
        disabled={run.isPending || running}
      >
        {running ? "Running…" : "Run it now"}
      </Button>
      {failure && <Failure failure={failure} />}
    </div>
  );
}

// Saved repositories, the daily job, statistics and export (DESIGN.md §12.7, §14, §15)
export function ReposSchedule({ settings }: { settings: Settings }) {
  const repos = useRepos();
  const list = repos.data?.repos ?? [];
  return (
    <Section id="repos" title="Saved repositories and schedule">
      <div className="flex flex-col gap-4">
        <DailyJob settings={settings} repos={list} />
        {repos.isError ? (
          <QueryFailure
            failure={repos.error.failure}
            what="saved repositories"
            onRetry={() => repos.refetch()}
          />
        ) : repos.isPending ? (
          <LineSkeleton what="saved repositories" />
        ) : list.length === 0 ? (
          <Blankslate title="No saved repositories">
            Scan a folder or a GitHub repository and it shows up here.
          </Blankslate>
        ) : (
          <ul className="divide-y">
            {list.map((repo) => (
              <RepoLine key={repo.id} repo={repo} />
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
