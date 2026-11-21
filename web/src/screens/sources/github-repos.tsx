import type { GithubRepo } from "@patchit/core/api/github";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { dataOf, useApi } from "@/api/provider";
import { Failure, Loading, OutLink } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { go } from "@/lib/use-route";

function RepoRow({ repo }: { repo: GithubRepo }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const add = useMutation({
    mutationFn: async () => {
      const created = await api.createRepo({ kind: "github", owner: repo.owner, name: repo.name });
      if (!created.ok) return created;
      return api.startScan(created.data.repo.id, { history: false, trigger: "user" });
    },
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      void queryClient.invalidateQueries();
      go({ name: "scan", scanId: result.data.scanId });
    },
  });
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium">
          <span className="truncate">{repo.fullName}</span>
          {repo.private && <Lock className="size-3.5 text-muted-foreground" aria-label="Private" />}
        </p>
        <p className="text-xs text-muted-foreground">Default branch {repo.defaultBranch}</p>
      </div>
      {repo.repoId ? (
        <Button
          variant="outline"
          onClick={() => go({ name: "findings", repoId: repo.repoId ?? "", fingerprint: null })}
        >
          Open
        </Button>
      ) : (
        <Button onClick={() => add.mutate()} disabled={add.isPending}>
          Save and scan
        </Button>
      )}
      {failure && <Failure failure={failure} />}
    </li>
  );
}

// After sign-in: the repositories both you and the app's installation can reach
export function GithubRepos() {
  const api = useApi();
  const list = useQuery({ queryKey: ["github-repos"], queryFn: () => api.listGithubRepos() });
  const github = dataOf(useQuery({ queryKey: ["github"], queryFn: () => api.getGithub() }).data);
  if (!list.data) return <Loading what="repositories" />;
  if (!list.data.ok) return <Failure failure={list.data.failure} />;
  const { installations, repos, truncated } = list.data.data;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        patchit sees only repositories that both you and the app's installation can reach.
      </p>
      <ul className="flex flex-wrap gap-2">
        {installations.map((i) => (
          <li key={i.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            {i.account.login}
            <Badge variant="secondary">
              {i.repositorySelection === "all" ? "All repositories" : "Selected repositories"}
            </Badge>
            <OutLink href={i.manageUrl}>Change</OutLink>
          </li>
        ))}
      </ul>
      <ul className="divide-y">
        {repos.map((repo) => (
          <RepoRow key={repo.fullName} repo={repo} />
        ))}
      </ul>
      {truncated && <p className="text-sm text-muted-foreground">Showing the first 1,000.</p>}
      {github?.installUrl && (
        <p className="text-sm">
          Missing one? <OutLink href={github.installUrl}>Add it to the app on GitHub</OutLink>
        </p>
      )}
    </div>
  );
}
