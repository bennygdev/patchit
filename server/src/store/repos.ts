import { readdir } from "node:fs/promises";
import { isoTime, uuid } from "@patchit/core/api/common";
import { githubOwner, githubRepoName, gitRef, localPath, repoLabel } from "@patchit/core/api/repos";
import { compareTimes } from "@patchit/core/findings/time";
import { errCode } from "@patchit/core/fs/atomic-write";
import { z } from "zod";
import {
  type FileSpec,
  type ReadResult,
  readJson,
  type StoreContext,
  type UpdateResult,
  updateJson,
  type WriteResult,
  writeJson,
} from "./json-file.ts";
import { DIRS, inRoot, isStoreId, repoFileRel } from "./layout.ts";
import type { FileProblem } from "./problems.ts";

const base = {
  schema: z.literal(1),
  id: uuid,
  label: repoLabel,
  createdAt: isoTime,
  dailyRescan: z.boolean(),
};

// DESIGN.md §12.3: repo.json, one shape per kind
export const repoFile = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("github"),
    github: z.strictObject({
      owner: githubOwner,
      name: githubRepoName,
      defaultBranch: gitRef,
      ref: gitRef.nullable(),
      private: z.boolean(),
      installationId: z.int().positive().nullable(),
    }),
  }),
  z.strictObject({ ...base, kind: z.literal("local"), local: z.strictObject({ path: localPath }) }),
  z.strictObject({
    ...base,
    kind: z.literal("upload"),
    upload: z.strictObject({ folderName: z.string().min(1).max(255) }),
  }),
]);
export type RepoFile = z.infer<typeof repoFile>;

// Every file of one repository shares its queue key, so Forget can't race a write
export function repoKey(repoId: string): string {
  return `repo:${repoId}`;
}

export function repoSpec(repoId: string): FileSpec<RepoFile> | null {
  const rel = repoFileRel(repoId, "repo.json");
  if (rel === null) return null;
  const check = (value: RepoFile): string | null =>
    value.id === repoId ? null : "its id doesn't match its folder";
  return { rel, schema: repoFile, check };
}

export async function repoExists(ctx: StoreContext, repoId: string): Promise<boolean> {
  const spec = repoSpec(repoId);
  return spec !== null && (await readJson(ctx, spec)).kind === "ok";
}

export async function listRepoIds(ctx: StoreContext): Promise<string[]> {
  const dir = inRoot(ctx.root, DIRS.repos);
  if (dir === null) return [];
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && isStoreId(e.name)).map((e) => e.name);
  } catch (err) {
    if (errCode(err) === "ENOENT") return [];
    throw err;
  }
}

export type RepoList = { repos: RepoFile[]; problems: FileProblem[] };

export type RepoRepo = {
  list(): Promise<RepoList>;
  get(repoId: string): Promise<ReadResult<RepoFile>>;
  put(repo: RepoFile): Promise<WriteResult>;
  update(repoId: string, change: (current: RepoFile) => RepoFile): Promise<UpdateResult<RepoFile>>;
};

export function reposRepo(ctx: StoreContext): RepoRepo {
  return {
    // Oldest first; a repository whose repo.json is bad is left out and reported
    async list() {
      const repos: RepoFile[] = [];
      const problems: FileProblem[] = [];
      for (const id of await listRepoIds(ctx)) {
        const spec = repoSpec(id);
        if (spec === null) continue;
        const read = await readJson(ctx, spec);
        if (read.kind === "ok") repos.push(read.value);
        else if (read.kind !== "missing") problems.push(read);
      }
      repos.sort((a, b) => compareTimes(a.createdAt, b.createdAt) || (a.id < b.id ? -1 : 1));
      return { repos, problems };
    },
    async get(repoId) {
      const spec = repoSpec(repoId);
      return spec === null ? { kind: "missing" } : readJson(ctx, spec);
    },
    async put(repo) {
      const spec = repoSpec(repo.id);
      if (spec === null) return { ok: false, reason: "invalid_id" };
      return ctx.queue.run(repoKey(repo.id), () => writeJson(ctx, spec, repo));
    },
    async update(repoId, change) {
      const spec = repoSpec(repoId);
      if (spec === null) return { ok: false, reason: "invalid_id" };
      return ctx.queue.run(repoKey(repoId), async () => {
        if ((await readJson(ctx, spec)).kind !== "ok") return { ok: false, reason: "not_found" };
        return updateJson(ctx, spec, (current) => (current === null ? null : change(current)));
      });
    },
  };
}
