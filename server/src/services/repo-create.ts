import { basename } from "node:path";
import type { ErrorCode, ErrorDetail } from "@patchit/core/api/errors";
import type { CreateRepoRequest } from "@patchit/core/api/repos";
import { apiErrorCode } from "@patchit/core/github/failures";
import { isRef } from "@patchit/core/github/names";
import { resolveLocalFolder } from "@patchit/core/source/local";
import type { RepoFile } from "../store/repos.ts";
import type { Services } from "./services.ts";

export type Created =
  | { readonly ok: true; readonly repo: RepoFile }
  | {
      readonly ok: false;
      readonly code: ErrorCode;
      readonly message: string;
      readonly details?: readonly ErrorDetail[];
    };

type Deps = Pick<Services, "store" | "github" | "mode" | "platform" | "now" | "newId">;

const LABEL_MAX = 200;
const EXISTS = "This repository is already saved.";

// Windows and macOS folders are named case-blind, so one folder can't be saved twice
function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" || platform === "darwin"
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

const exists = (repoId: string): Created => ({
  ok: false,
  code: "already_exists",
  message: EXISTS,
  details: [{ repoId }],
});

async function installationOf(deps: Deps, owner: string, name: string): Promise<number | null> {
  const connection = await deps.github.auth.connection();
  if (connection.method !== "app") return null;
  const listed = await deps.github.client.listRepos();
  if (!listed.ok) return null;
  const match = (r: { owner: string; name: string }) =>
    r.owner.toLowerCase() === owner.toLowerCase() && r.name.toLowerCase() === name.toLowerCase();
  return listed.repos.find(match)?.installationId ?? null;
}

async function createGithub(
  deps: Deps,
  request: Extract<CreateRepoRequest, { kind: "github" }>,
  saved: readonly RepoFile[],
): Promise<Created> {
  if (request.ref !== undefined && !isRef(request.ref)) {
    return {
      ok: false,
      code: "invalid_request",
      message: "That ref isn't a branch or tag name patchit can use.",
      details: [{ path: "ref", problem: "isn't in the expected format" }],
    };
  }
  if (!(await deps.github.connected())) {
    return {
      ok: false,
      code: "github_not_connected",
      message: "Connect GitHub in Settings first.",
    };
  }
  const got = await deps.github.client.getRepo(request.owner, request.name);
  if (!got.ok) return { ok: false, code: apiErrorCode(got), message: got.message };
  const { owner, name } = got.repo;
  const same = saved.find(
    (r) =>
      r.kind === "github" &&
      r.github.owner.toLowerCase() === owner.toLowerCase() &&
      r.github.name.toLowerCase() === name.toLowerCase(),
  );
  if (same !== undefined) return exists(same.id);
  return {
    ok: true,
    repo: {
      schema: 1,
      id: deps.newId(),
      kind: "github",
      label: `${owner}/${name}`,
      createdAt: new Date(deps.now()).toISOString(),
      dailyRescan: true,
      github: {
        owner,
        name,
        defaultBranch: got.repo.defaultBranch,
        ref: request.ref ?? null,
        private: got.repo.private,
        installationId: await installationOf(deps, owner, name),
      },
    },
  };
}

// DESIGN.md §6.3, §16.7: the real path is checked against the roots, and is what's saved
async function createLocal(deps: Deps, path: string, saved: readonly RepoFile[]): Promise<Created> {
  const roots = deps.mode === "docker" ? ["/src"] : null;
  const resolved = await resolveLocalFolder(path, roots);
  if (!resolved.ok) {
    return { ok: false, code: "invalid_path", message: resolved.error.message };
  }
  const real = resolved.path;
  const same = saved.find((r) => r.kind === "local" && samePath(r.local.path, real, deps.platform));
  if (same !== undefined) return exists(same.id);
  const label = (basename(real) || real).slice(0, LABEL_MAX).trim() || "folder";
  return {
    ok: true,
    repo: {
      schema: 1,
      id: deps.newId(),
      kind: "local",
      label,
      createdAt: new Date(deps.now()).toISOString(),
      dailyRescan: true,
      local: { path: real },
    },
  };
}

export async function createRepo(deps: Deps, request: CreateRepoRequest): Promise<Created> {
  const { repos } = await deps.store.repos.list();
  const made =
    request.kind === "github"
      ? await createGithub(deps, request, repos)
      : await createLocal(deps, request.path, repos);
  if (!made.ok) return made;
  const written = await deps.store.repos.put(made.repo);
  if (!written.ok) {
    return { ok: false, code: "internal_error", message: "The repository couldn't be saved." };
  }
  return made;
}
