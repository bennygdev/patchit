import type { RepoSummary } from "@patchit/core/api/repos";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderGit2, FolderOpen, Play, Plus, Upload } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useApi } from "@/api/provider";
import { Failure, Loading, PageHeader } from "@/components/bits";
import { NewChip, ScanStatusText } from "@/components/signals";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/format";
import { href } from "@/lib/nav";
import { go } from "@/lib/use-route";
import { Welcome } from "@/screens/sources/welcome";

const kindIcon = { github: FolderGit2, local: FolderOpen, upload: Upload } as const;
const kindText = { github: "GitHub", local: "Local folder", upload: "Uploaded folder" } as const;

function RepoCard({ repo }: { repo: RepoSummary }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const scan = useMutation({
    mutationFn: () => api.startScan(repo.id, { history: false, trigger: "user" }),
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      void queryClient.invalidateQueries();
      go({ name: "scan", scanId: result.data.scanId });
    },
  });
  const Icon = kindIcon[repo.kind];
  const counts = repo.counts;
  const last = repo.lastScan;

  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
      <a
        href={href({ name: "findings", repoId: repo.id, fingerprint: null })}
        className="min-w-0 flex-1"
      >
        <div className="flex items-center gap-2">
          <Icon
            className="size-4 shrink-0 text-muted-foreground"
            aria-label={kindText[repo.kind]}
          />
          <span className="truncate font-medium">{repo.label}</span>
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
            <Badge variant="destructive">{counts.malicious} malicious</Badge>
          )}
          {counts && counts.kev > 0 && <Badge variant="destructive">{counts.kev} KEV</Badge>}
          {counts && counts.newSinceLast > 0 && (
            <NewChip>{`${counts.newSinceLast} new since ${last?.trigger === "daily" ? "yesterday" : "last scan"}`}</NewChip>
          )}
        </div>
      </a>
      <div className="flex items-center gap-2">
        {repo.kind === "upload" ? (
          <Button variant="outline" onClick={() => go({ name: "welcome" })}>
            <Upload />
            Pick the folder again
          </Button>
        ) : (
          <Button variant="outline" onClick={() => scan.mutate()} disabled={scan.isPending}>
            <Play />
            Scan now
          </Button>
        )}
      </div>
      {failure && <Failure failure={failure} />}
    </li>
  );
}

// Screen 1's home: saved repositories, or Welcome when there are none
export function Repos() {
  const api = useApi();
  const repos = useQuery({ queryKey: ["repos"], queryFn: () => api.listRepos() });

  if (!repos.data) return <Loading what="repositories" />;
  if (!repos.data.ok) return <Failure failure={repos.data.failure} />;
  if (repos.data.data.repos.length === 0) return <Welcome firstRun />;

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Saved repositories are re-scanned every day while patchit runs."
        actions={
          <Button onClick={() => go({ name: "welcome" })}>
            <Plus />
            Add a repository
          </Button>
        }
      />
      <ul className="flex flex-col gap-3">
        {repos.data.data.repos.map((repo) => (
          <RepoCard key={repo.id} repo={repo} />
        ))}
      </ul>
    </>
  );
}
