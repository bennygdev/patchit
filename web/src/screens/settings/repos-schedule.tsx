import type { RepoSummary } from "@patchit/core/api/repos";
import type { Settings } from "@patchit/core/api/settings";
import { useId, useState } from "react";
import { useForgetRepo, usePatchRepo } from "@/api/mutations-sources";
import { usePatchSettings, useRunDaily } from "@/api/mutations-system";
import { useDaily, useRepos, useStats } from "@/api/queries";
import { Failure, Section } from "@/components/bits";
import { ExportMenu } from "@/components/export-menu";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatDateTime } from "@/lib/format";

function RepoLine({ repo }: { repo: RepoSummary }) {
  const id = useId();
  const [confirm, setConfirm] = useState(false);
  const stats = useStats(repo.id).data;
  const patch = usePatchRepo();
  const forget = useForgetRepo();
  const failure = (patch.error ?? forget.error)?.failure ?? null;
  const median = stats?.timeToFix.medianDays;
  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{repo.label}</p>
        <p className="text-xs text-muted-foreground">
          {repo.kind === "upload"
            ? "Uploaded: pick the folder again to re-scan"
            : (repo.local?.path ??
              `GitHub, branch ${repo.github?.ref ?? repo.github?.defaultBranch}`)}
          {median != null && ` · median time to fix ${median} days`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {repo.kind !== "upload" && (
          <label className="flex items-center gap-2 text-sm" htmlFor={id}>
            <Switch
              id={id}
              checked={repo.dailyRescan}
              onCheckedChange={(dailyRescan) =>
                patch.mutate({ repoId: repo.id, body: { dailyRescan } })
              }
            />
            Daily
          </label>
        )}
        <ExportMenu repoId={repo.id} />
        <Button variant="ghost" className="text-destructive" onClick={() => setConfirm(true)}>
          Forget
        </Button>
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forget {repo.label}?</DialogTitle>
            <DialogDescription>
              This deletes its scans, ignores, baseline and AI explanations from this computer. It
              can't be undone. Your keys and GitHub connection stay.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={forget.isPending}
              onClick={() => forget.mutate(repo.id, { onSuccess: () => setConfirm(false) })}
            >
              Forget this repository
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {failure && <Failure failure={failure} />}
    </li>
  );
}

// Settings: saved repositories, the daily re-scan, and export (DESIGN.md §14, §15)
export function ReposSchedule({ settings }: { settings: Settings }) {
  const id = useId();
  const repos = useRepos().data;
  const daily = useDaily().data;
  const patch = usePatchSettings();
  const run = useRunDaily();
  const failure = (patch.error ?? run.error)?.failure ?? null;
  return (
    <Section id="repos" title="Saved repositories and schedule">
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
          <div>
            <Label htmlFor={`${id}-daily`}>Daily refresh and re-scan</Label>
            <p className="text-xs text-muted-foreground">
              {daily?.lastRunAt ? `Last run ${formatDateTime(daily.lastRunAt)}. ` : ""}
              {settings.daily.enabled && daily?.nextRunAt
                ? `Next ${formatDateTime(daily.nextRunAt)}, while patchit is running.`
                : "Off: threat data and scans update only when you ask."}
            </p>
          </div>
          <Switch
            id={`${id}-daily`}
            checked={settings.daily.enabled}
            onCheckedChange={(enabled) => patch.mutate({ daily: { enabled } })}
          />
        </div>
        <Button
          variant="outline"
          className="self-start"
          onClick={() => run.mutate()}
          disabled={run.isPending}
        >
          Run it now
        </Button>
        {failure && <Failure failure={failure} />}
        <ul className="divide-y">
          {(repos?.repos ?? []).map((repo) => (
            <RepoLine key={repo.id} repo={repo} />
          ))}
        </ul>
      </div>
    </Section>
  );
}
