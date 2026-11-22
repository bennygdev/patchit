import type { RepoSummary } from "@patchit/core/api/repos";
import { useId, useState } from "react";
import { usePatchRepo } from "@/api/mutations-sources";
import { useStats } from "@/api/queries";
import { Failure } from "@/components/bits";
import { ExportMenu } from "@/components/export-menu";
import { ForgetRepo } from "@/components/forget-repo";
import { LineSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { plural } from "@/lib/format";
import { href } from "@/lib/nav";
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
            {repo.kind === "upload" ? (
              <>
                Uploaded:{" "}
                <a
                  className="underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                  href={href({ name: "upload", repoId: repo.id })}
                >
                  pick the folder again
                </a>{" "}
                to re-scan
              </>
            ) : (
              (repo.local?.path ??
              `GitHub, branch ${repo.github?.ref ?? repo.github?.defaultBranch}`)
            )}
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
      <ForgetRepo repo={repo} open={confirm} onOpenChange={setConfirm} />
    </li>
  );
}
