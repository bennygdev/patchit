import type { GithubAuth } from "./auth.ts";
import type { GithubFailure } from "./failures.ts";
import {
  type Commit,
  type GithubUser,
  getRepo,
  getUser,
  listInstallationRepos,
  listTokenRepos,
  type RepoDetails,
  type RepoList,
  resolveCommit,
} from "./repos.ts";
import { createRest } from "./rest.ts";
import { openTarball, type Tarball } from "./tarball.ts";

// Each fetch comes from the allowlisted client, bound to its purpose (DESIGN.md §17.1)
export type GithubClientDeps = {
  readonly apiFetch: typeof fetch;
  readonly tarballFetch: typeof fetch;
  readonly auth: GithubAuth;
  readonly now: () => number;
};

export type GithubClient = {
  readonly getUser: () => Promise<{ ok: true; user: GithubUser } | GithubFailure>;
  readonly listRepos: () => Promise<RepoList | GithubFailure>;
  readonly getRepo: (
    owner: string,
    name: string,
  ) => Promise<{ ok: true; repo: RepoDetails } | GithubFailure>;
  readonly resolveCommit: (
    owner: string,
    name: string,
    ref: string | null,
  ) => Promise<Commit | GithubFailure>;
  readonly openTarball: (
    owner: string,
    name: string,
    ref: string,
  ) => Promise<Tarball | GithubFailure>;
};

export function createGithubClient(deps: GithubClientDeps): GithubClient {
  const api = createRest(deps.apiFetch, deps.auth, deps.now);
  const tarballs = createRest(deps.tarballFetch, deps.auth, deps.now);
  return {
    getUser: () => getUser(api),
    async listRepos() {
      const token = await deps.auth.accessToken();
      if (!token.ok) return token;
      return token.kind === "app" ? listInstallationRepos(api) : listTokenRepos(api);
    },
    getRepo: (owner, name) => getRepo(api, owner, name),
    resolveCommit: (owner, name, ref) => resolveCommit(api, owner, name, ref),
    openTarball: (owner, name, ref) => openTarball(tarballs, owner, name, ref),
  };
}
