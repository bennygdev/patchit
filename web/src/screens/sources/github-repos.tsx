import { type GithubRepo, MAX_GITHUB_REPOS } from "@patchit/core/api/github";
import { ExternalLink, Lock } from "lucide-react";
import { useAddAndScan } from "@/api/mutations-sources";
import { useGithub, useGithubRepos } from "@/api/queries";
import { Blankslate, Failure, OutLink } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { go } from "@/lib/use-route";

const TOKENS_URL = "https://github.com/settings/personal-access-tokens";

function RepoRow({ repo }: { repo: GithubRepo }) {
  const add = useAddAndScan();
  const save = () =>
    add.mutate(
      { kind: "github", owner: repo.owner, name: repo.name },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );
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
        <Button onClick={save} disabled={add.isPending}>
          Save and scan
        </Button>
      )}
      {add.error && <Failure failure={add.error.failure} />}
    </li>
  );
}

// After sign-in: the repositories both you and the app's installation can reach
export function GithubRepos() {
  const list = useGithubRepos();
  const github = useGithub().data;
  if (list.isPending) return <LineSkeleton what="repositories" />;
  if (list.isError) {
    return (
      <QueryFailure
        failure={list.error.failure}
        what="your GitHub repositories"
        onRetry={() => list.refetch()}
      />
    );
  }
  const { installations, repos, truncated, skipped } = list.data;
  const byToken = github?.method === "pat";
  const installUrl = github?.installUrl ?? null;

  return (
    <div className="flex flex-col gap-4">
      {byToken ? (
        <p className="text-sm text-muted-foreground">
          patchit sees the repositories your token was given.{" "}
          <OutLink href={TOKENS_URL}>Change them on GitHub</OutLink>
        </p>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">
            patchit sees only repositories that both you and the app's installation can reach.
          </p>
          {installUrl && (
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={installUrl} target="_blank" rel="noreferrer noopener" />}
            >
              Change repository access
              <ExternalLink />
            </Button>
          )}
        </div>
      )}
      {installations.length > 0 && (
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
      )}
      {repos.length === 0 ? (
        <Blankslate title="No repositories to show">
          {byToken
            ? "Your token can't reach any repositories yet. Give it Contents: read on the ones you want scanned."
            : "The app isn't installed on any repositories yet. Use Change repository access to pick some on GitHub."}
        </Blankslate>
      ) : (
        <ul className="divide-y">
          {repos.map((repo) => (
            <RepoRow key={repo.fullName} repo={repo} />
          ))}
        </ul>
      )}
      {skipped > 0 && (
        <p className="text-sm text-muted-foreground">
          {skipped === 1 ? "1 entry" : `${skipped} entries`} from GitHub had a name or shape patchit
          doesn't accept, so {skipped === 1 ? "it isn't" : "they aren't"} listed.
        </p>
      )}
      {truncated && (
        <p className="text-sm text-muted-foreground">
          GitHub listed more than {MAX_GITHUB_REPOS.toLocaleString("en-GB")} repositories; these are
          the first {MAX_GITHUB_REPOS.toLocaleString("en-GB")}.
        </p>
      )}
    </div>
  );
}
