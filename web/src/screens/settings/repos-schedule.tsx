import type { RepoSummary } from "@patchit/core/api/repos";
import type { Settings } from "@patchit/core/api/settings";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { Done } from "@/api/client";
import { dataOf, useApi } from "@/api/provider";
import { Section } from "@/components/bits";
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

function RepoLine({ repo, act }: { repo: RepoSummary; act: (call: () => Promise<Done>) => void }) {
  const api = useApi();
  const id = useId();
  const [confirm, setConfirm] = useState(false);
  const stats = dataOf(
    useQuery({ queryKey: ["stats", repo.id], queryFn: () => api.getStats(repo.id) }).data,
  );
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
                act(async () => {
                  const r = await api.patchRepo(repo.id, { dailyRescan });
                  return r.ok ? { ok: true, data: null } : r;
                })
              }
            />
            Daily
          </label>
        )}
        <ExportMenu repoId={repo.id} label={repo.label} />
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
            <Button variant="destructive" onClick={() => act(() => api.forgetRepo(repo.id))}>
              Forget this repository
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

// Settings: saved repositories, the daily re-scan, and export (DESIGN.md §14, §15)
export function ReposSchedule({ settings }: { settings: Settings }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const id = useId();
  const repos = dataOf(useQuery({ queryKey: ["repos"], queryFn: () => api.listRepos() }).data);
  const daily = dataOf(useQuery({ queryKey: ["daily"], queryFn: () => api.getDaily() }).data);
  const act = useMutation({
    mutationFn: (call: () => Promise<Done | unknown>) => call(),
    onSuccess: () => void queryClient.invalidateQueries(),
  });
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
            onCheckedChange={(enabled) =>
              act.mutate(() => api.patchSettings({ daily: { enabled } }))
            }
          />
        </div>
        <Button
          variant="outline"
          className="self-start"
          onClick={() => act.mutate(() => api.runDaily())}
        >
          Run it now
        </Button>
        <ul className="divide-y">
          {(repos?.repos ?? []).map((repo) => (
            <RepoLine key={repo.id} repo={repo} act={(call) => act.mutate(call)} />
          ))}
        </ul>
      </div>
    </Section>
  );
}
