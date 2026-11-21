import { z } from "zod";
import { baseline, findingCounts, isoTime, sourceKind, uuid } from "./common.ts";
import { scanSummary } from "./scans.ts";

// GitHub's own limits on owner and repository names
export const githubOwner = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
export const githubRepoName = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);
export const gitRef = z.string().trim().min(1).max(255);
export const repoLabel = z.string().trim().min(1).max(200);
export const localPath = z.string().min(1).max(4096);

export const repoSummary = z.strictObject({
  id: uuid,
  kind: sourceKind,
  label: repoLabel,
  createdAt: isoTime,
  dailyRescan: z.boolean(),
  github: z
    .strictObject({
      owner: githubOwner,
      name: githubRepoName,
      defaultBranch: gitRef,
      // null scans the default branch (DESIGN.md §12.3)
      ref: gitRef.nullable(),
      private: z.boolean(),
    })
    .nullable(),
  local: z.strictObject({ path: localPath }).nullable(),
  lastScan: scanSummary.nullable(),
  baseline: baseline.nullable(),
  counts: findingCounts.nullable(),
});
export type RepoSummary = z.infer<typeof repoSummary>;

// GET /api/repos
export const repoListResponse = z.strictObject({ repos: z.array(repoSummary) });
export type RepoListResponse = z.infer<typeof repoListResponse>;

// POST /api/repos
export const createRepoRequest = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("github"),
    owner: githubOwner,
    name: githubRepoName,
    ref: gitRef.optional(),
  }),
  z.strictObject({ kind: z.literal("local"), path: localPath }),
]);
export type CreateRepoRequest = z.infer<typeof createRepoRequest>;

// GET, POST and PATCH answer with one repository
export const repoResponse = z.strictObject({ repo: repoSummary });
export type RepoResponse = z.infer<typeof repoResponse>;

// PATCH /api/repos/:repoId
export const patchRepoRequest = z.strictObject({
  dailyRescan: z.boolean().optional(),
  label: repoLabel.optional(),
  ref: gitRef.optional(),
});
export type PatchRepoRequest = z.infer<typeof patchRepoRequest>;
