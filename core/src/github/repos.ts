import { z } from "zod";
import { MAX_GITHUB_REPOS } from "../api/github.ts";
import { failure, type GithubFailure, MESSAGES } from "./failures.ts";
import { apiUrl, isOwner, isRef, isRepoName, isSha } from "./names.ts";
import type { Rest } from "./rest.ts";

// DESIGN.md §16.6 doesn't page; more installations than this is marked truncated
export const MAX_INSTALLATIONS = 100;
const SHA_MEDIA = "application/vnd.github.sha";
const GITHUB_ORIGIN = "https://github.com";

export type GithubUser = { readonly login: string; readonly id: number };

export type InstallationSummary = {
  readonly id: number;
  readonly account: { readonly login: string; readonly type: "User" | "Organization" };
  readonly repositorySelection: "all" | "selected";
  readonly manageUrl: string;
};

export type RepoDetails = {
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly private: boolean;
  readonly defaultBranch: string;
};

export type RepoListing = RepoDetails & { readonly installationId: number | null };

export type RepoList = {
  readonly ok: true;
  readonly installations: InstallationSummary[];
  readonly repos: RepoListing[];
  readonly truncated: boolean;
  readonly skipped: number;
};

export type Commit = { readonly ok: true; readonly sha: string; readonly ref: string };

const login = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
const branchName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^\p{Cc}\s]+$/u);

const userReply = z.object({ login, id: z.int().positive() });

const repoReply = z.object({
  name: z.string().refine(isRepoName),
  owner: z.object({ login: z.string().refine(isOwner) }),
  private: z.boolean(),
  default_branch: branchName,
});

const installationReply = z.object({
  id: z.int().positive(),
  account: z.object({ login, type: z.enum(["User", "Organization"]) }),
  repository_selection: z.enum(["all", "selected"]),
  html_url: z.url().refine((link) => URL.parse(link)?.origin === GITHUB_ORIGIN),
});

const installationsPage = z.object({ installations: z.array(z.unknown()) });
const installationReposPage = z.object({ repositories: z.array(z.unknown()) });
const userReposPage = z.array(z.unknown());

function pickInstallations(body: unknown): unknown[] | null {
  const parsed = installationsPage.safeParse(body);
  return parsed.success ? parsed.data.installations : null;
}

function pickInstallationRepos(body: unknown): unknown[] | null {
  const parsed = installationReposPage.safeParse(body);
  return parsed.success ? parsed.data.repositories : null;
}

function pickUserRepos(body: unknown): unknown[] | null {
  const parsed = userReposPage.safeParse(body);
  return parsed.success ? parsed.data : null;
}

function details(reply: z.infer<typeof repoReply>): RepoDetails {
  const owner = reply.owner.login;
  return {
    owner,
    name: reply.name,
    fullName: `${owner}/${reply.name}`,
    private: reply.private,
    defaultBranch: reply.default_branch,
  };
}

function invalidName(): GithubFailure {
  return failure("invalid_name", MESSAGES.invalidName);
}

export async function getUser(rest: Rest): Promise<{ ok: true; user: GithubUser } | GithubFailure> {
  const got = await rest.getJson(apiUrl(["user"]), userReply);
  return got.ok ? { ok: true, user: got.value } : got;
}

export async function getRepo(
  rest: Rest,
  owner: string,
  name: string,
): Promise<{ ok: true; repo: RepoDetails } | GithubFailure> {
  if (!isOwner(owner) || !isRepoName(name)) return invalidName();
  const got = await rest.getJson(apiUrl(["repos", owner, name]), repoReply);
  return got.ok ? { ok: true, repo: details(got.value) } : got;
}

// DESIGN.md §6.1: the scan records the commit; a null ref means the current default branch
export async function resolveCommit(
  rest: Rest,
  owner: string,
  name: string,
  ref: string | null,
): Promise<Commit | GithubFailure> {
  if (!isOwner(owner) || !isRepoName(name) || (ref !== null && !isRef(ref))) return invalidName();
  let target = ref;
  if (target === null) {
    const repo = await getRepo(rest, owner, name);
    if (!repo.ok) return repo;
    target = repo.repo.defaultBranch;
    if (!isRef(target)) return invalidName();
  }
  const url = apiUrl(["repos", owner, name, "commits", ...target.split("/")]);
  const read = await rest.getText(url, SHA_MEDIA);
  if (!read.ok) return read;
  const sha = read.text.trim();
  if (!isSha(sha)) return failure("upstream", MESSAGES.shape);
  return { ok: true, sha, ref: target };
}

function keep<T>(items: unknown[], schema: z.ZodType<T>): { kept: T[]; skipped: number } {
  const kept: T[] = [];
  for (const item of items) {
    const parsed = schema.safeParse(item);
    if (parsed.success) kept.push(parsed.data);
  }
  return { kept, skipped: items.length - kept.length };
}

function summary(reply: z.infer<typeof installationReply>): InstallationSummary {
  return {
    id: reply.id,
    account: reply.account,
    repositorySelection: reply.repository_selection,
    manageUrl: reply.html_url,
  };
}

// DESIGN.md §11.4: with the app, each installation's repositories; at most 1,000 in all
export async function listInstallationRepos(rest: Rest): Promise<RepoList | GithubFailure> {
  const found = await rest.pages(["user", "installations"], pickInstallations, MAX_INSTALLATIONS);
  if (!found.ok) return found;
  const installs = keep(found.items, installationReply);
  const repos: RepoListing[] = [];
  let skipped = installs.skipped;
  let truncated = found.truncated;
  for (const install of installs.kept) {
    const room = MAX_GITHUB_REPOS - repos.length;
    if (room <= 0) {
      truncated = true;
      break;
    }
    const segments = ["user", "installations", String(install.id), "repositories"];
    const page = await rest.pages(segments, pickInstallationRepos, room);
    if (!page.ok) return page;
    const listed = keep(page.items, repoReply);
    skipped += listed.skipped;
    truncated ||= page.truncated;
    repos.push(...listed.kept.map((repo) => ({ ...details(repo), installationId: install.id })));
  }
  const installations = installs.kept.map(summary);
  return { ok: true, installations, repos, truncated, skipped };
}

// DESIGN.md §11.4: with a PAT, the repositories the token can see
export async function listTokenRepos(rest: Rest): Promise<RepoList | GithubFailure> {
  const found = await rest.pages(["user", "repos"], pickUserRepos, MAX_GITHUB_REPOS);
  if (!found.ok) return found;
  const listed = keep(found.items, repoReply);
  const repos = listed.kept.map((repo) => ({ ...details(repo), installationId: null }));
  return {
    ok: true,
    installations: [],
    repos,
    truncated: found.truncated,
    skipped: listed.skipped,
  };
}
