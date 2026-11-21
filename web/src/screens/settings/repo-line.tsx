import type { RepoSummary } from "@patchit/core/api/repos";
import { useId, useState } from "react";
import { useForgetRepo, usePatchRepo } from "@/api/mutations-sources";
import { useStats } from "@/api/queries";
import { Failure } from "@/components/bits";
import { ExportMenu } from "@/components/export-menu";
import { LineSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { plural } from "@/lib/format";
import { StatsChart } from "@/screens/settings/stats-chart";

function RepoStats({ repoId }: { repoId: string }) {
  const stats = useStats(repoId);
  if (stats.isPending) return <LineSkeleton what="statistics" />;
  if (stats.isError) return <Failure failure={stats.error.failure} />;
  const { points, timeToFix } = stats.data;
  if (points.length === 0) return null;
  const days = timeToFix.medianDays;
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3">
      <StatsChart stats={stats.data} />
      <p className="text-xs text-muted-foreground">
        {days === null
          ? "Median time to fix: nothing fixed yet."
          : `Median time to fix: ${days < 1 ? "under a day" : plural(Math.round(days * 10) / 10, "day")}, over ${plural(timeToFix.count, "fixed finding")}.`}
      </p>
    </div>
  );
}

function ForgetDialog({
  repo,
  open,
  onOpenChange,
}: {
  repo: RepoSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const forget = useForgetRepo();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Forget {repo.label}?</DialogTitle>
          <DialogDescription>
            This deletes its scans, ignores, baseline and AI explanations from this computer. It
            can't be undone. Your keys and GitHub connection stay.
          </DialogDescription>
        </DialogHeader>
        {forget.error && <Failure failure={forget.error.failure} />}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={forget.isPending}
            onClick={() => forget.mutate(repo.id, { onSuccess: () => onOpenChange(false) })}
          >
            Forget this repository
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// One saved repository: daily re-scan, export of its latest scan, statistics, Forget
export function RepoLine({ repo }: { repo: RepoSummary }) {
  const id = useId();
  const [confirm, setConfirm] = useState(false);
  const patch = usePatchRepo();
  return (
    <li className="flex flex-col gap-3 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{repo.label}</p>
          <p className="text-xs break-words text-muted-foreground">
            {repo.kind === "upload"
              ? "Uploaded: pick the folder again to re-scan"
              : (repo.local?.path ??
                `GitHub, branch ${repo.github?.ref ?? repo.github?.defaultBranch}`)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {repo.kind !== "upload" && (
            <label className="flex min-h-11 items-center gap-2 text-sm md:min-h-0" htmlFor={id}>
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
          {repo.lastScan && <ExportMenu repoId={repo.id} />}
          <Button variant="ghost" className="text-destructive" onClick={() => setConfirm(true)}>
            Forget
          </Button>
        </div>
      </div>
      {patch.error && <Failure failure={patch.error.failure} />}
      {repo.lastScan && <RepoStats repoId={repo.id} />}
      <ForgetDialog repo={repo} open={confirm} onOpenChange={setConfirm} />
    </li>
  );
}
