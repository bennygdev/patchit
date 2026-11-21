import {
  createRepoRequest,
  patchRepoRequest,
  type RepoListResponse,
  type RepoResponse,
  type RepoSummary,
} from "@patchit/core/api/repos";
import { compareTimes } from "@patchit/core/findings/time";
import { isRef } from "@patchit/core/github/names";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import { countOnly, latestDone, loadRepo, readScan } from "../services/reads.ts";
import { createRepo } from "../services/repo-create.ts";
import type { Services } from "../services/services.ts";
import { repoSummaryOf } from "../services/views.ts";
import { invalid, NOT_FOUND, notFound, repoParams } from "./fail.ts";

type Deps = Services;

export async function summaryOf(s: Deps, repoId: string): Promise<RepoSummary | null> {
  const data = await loadRepo(s.store, repoId);
  if (data === null) return null;
  const latest = latestDone(data);
  const reads = countOnly(s.reads);
  return repoSummaryOf(data, latest === null ? null : await readScan(data, latest, reads));
}

const newestFirst = (a: RepoSummary, b: RepoSummary): number =>
  compareTimes(b.lastScan?.startedAt ?? b.createdAt, a.lastScan?.startedAt ?? a.createdAt);

// DESIGN.md §16.7
export function repoRoutes(s: Deps): ApiRoute[] {
  const respond = async (repoId: string, status: 200 | 201): Promise<Response> => {
    const repo = await summaryOf(s, repoId);
    if (repo === null) return notFound(NOT_FOUND.repo);
    const body: RepoResponse = { repo };
    return Response.json(body, { status });
  };
  return [
    readRoute({
      method: "GET",
      path: "/api/repos",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const { repos } = await s.store.repos.list();
        const summaries: RepoSummary[] = [];
        for (const repo of repos) {
          const summary = await summaryOf(s, repo.id);
          if (summary !== null) summaries.push(summary);
        }
        const body: RepoListResponse = { repos: summaries.sort(newestFirst) };
        return c.json(body);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/repos",
      params: noParams,
      query: noQuery,
      body: createRepoRequest,
      handle: async ({ body }) => {
        const made = await createRepo(s, body);
        if (!made.ok) return apiError(made.code, made.message, made.details);
        return respond(made.repo.id, 201);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId",
      params: repoParams,
      query: noQuery,
      handle: ({ params }) => respond(params.repoId, 200),
    }),
    writeRoute({
      method: "PATCH",
      path: "/api/repos/:repoId",
      params: repoParams,
      query: noQuery,
      body: patchRepoRequest,
      handle: async ({ params, body }) => {
        const read = await s.store.repos.get(params.repoId);
        if (read.kind !== "ok") return notFound(NOT_FOUND.repo);
        const repo = read.value;
        if (body.dailyRescan === true && repo.kind === "upload") {
          return apiError("invalid_state", "Uploaded folders can't be re-scanned daily.");
        }
        if (body.ref !== undefined && repo.kind !== "github") {
          return apiError("invalid_state", "Only GitHub repositories have a branch or tag.");
        }
        if (body.ref !== undefined && !isRef(body.ref)) {
          return invalid([{ path: "ref", problem: "isn't in the expected format" }]);
        }
        const updated = await s.store.repos.update(params.repoId, (current) => {
          const next = {
            ...current,
            ...(body.label === undefined ? {} : { label: body.label }),
            ...(body.dailyRescan === undefined ? {} : { dailyRescan: body.dailyRescan }),
          };
          if (next.kind !== "github" || body.ref === undefined) return next;
          return { ...next, github: { ...next.github, ref: body.ref } };
        });
        if (!updated.ok) return notFound(NOT_FOUND.repo);
        return respond(params.repoId, 200);
      },
    }),
    // DESIGN.md §12.6: Forget deletes the repository's folder; keys and GitHub stay
    readRoute({
      method: "DELETE",
      path: "/api/repos/:repoId",
      params: repoParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        await s.scans.cancelRepo(params.repoId);
        const forgot = await s.store.forget(params.repoId);
        if (!forgot.ok) return notFound(NOT_FOUND.repo);
        return c.body(null, 204);
      },
    }),
  ];
}
