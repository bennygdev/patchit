import { readdir, stat } from "node:fs/promises";
import { compareTimes } from "@patchit/core/findings/time";
import { errCode } from "@patchit/core/fs/atomic-write";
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
import { inRoot, scanFileRel, scanIdFromName, scansDirRel } from "./layout.ts";
import type { FileProblem } from "./problems.ts";
import { listRepoIds, repoExists, repoKey } from "./repos.ts";
import { type ScanFile, type StoredAiPass, scanFile } from "./scan-file.ts";

export function scanSpec(repoId: string, scanId: string): FileSpec<ScanFile> | null {
  const rel = scanFileRel(repoId, scanId);
  if (rel === null) return null;
  const check = (value: ScanFile): string | null =>
    value.id === scanId && value.repoId === repoId ? null : "its IDs don't match its place";
  return { rel, schema: scanFile, check };
}

// A corrupt scan is left out of history and reported, so the caller can add a note
export type ScanList = { scans: ScanFile[]; problems: FileProblem[] };

export type ScanRepo = {
  list(repoId: string): Promise<ScanList>;
  all(): Promise<ScanList>;
  get(repoId: string, scanId: string): Promise<ReadResult<ScanFile>>;
  locate(scanId: string): Promise<string | null>;
  put(scan: ScanFile): Promise<WriteResult>;
  update(
    repoId: string,
    scanId: string,
    change: (current: ScanFile) => ScanFile,
  ): Promise<UpdateResult<ScanFile>>;
  updateAiPass(
    repoId: string,
    scanId: string,
    change: (current: StoredAiPass) => StoredAiPass,
  ): Promise<UpdateResult<ScanFile>>;
};

async function scanIds(ctx: StoreContext, repoId: string): Promise<string[]> {
  const rel = scansDirRel(repoId);
  const dir = rel === null ? null : inRoot(ctx.root, rel);
  if (dir === null) return [];
  try {
    const names = await readdir(dir);
    return names.map(scanIdFromName).filter((id): id is string => id !== null);
  } catch (err) {
    if (errCode(err) === "ENOENT") return [];
    throw err;
  }
}

const newestFirst = (a: ScanFile, b: ScanFile): number =>
  compareTimes(b.startedAt, a.startedAt) || (a.id < b.id ? 1 : -1);

async function listOne(ctx: StoreContext, repoId: string): Promise<ScanList> {
  const scans: ScanFile[] = [];
  const problems: FileProblem[] = [];
  for (const id of await scanIds(ctx, repoId)) {
    const spec = scanSpec(repoId, id);
    if (spec === null) continue;
    const read = await readJson(ctx, spec);
    if (read.kind === "ok") scans.push(read.value);
    else if (read.kind !== "missing") problems.push(read);
  }
  return { scans: scans.sort(newestFirst), problems };
}

// DESIGN.md §12.6: every scan is kept, with no limit
export function scansRepo(ctx: StoreContext): ScanRepo {
  const update: ScanRepo["update"] = async (repoId, scanId, change) => {
    const spec = scanSpec(repoId, scanId);
    if (spec === null) return { ok: false, reason: "invalid_id" };
    return ctx.queue.run(repoKey(repoId), async () => {
      if ((await readJson(ctx, spec)).kind !== "ok") return { ok: false, reason: "not_found" };
      return updateJson(ctx, spec, (current) => (current === null ? null : change(current)));
    });
  };
  return {
    list: (repoId) => listOne(ctx, repoId),
    async all() {
      const scans: ScanFile[] = [];
      const problems: FileProblem[] = [];
      for (const repoId of await listRepoIds(ctx)) {
        const one = await listOne(ctx, repoId);
        scans.push(...one.scans);
        problems.push(...one.problems);
      }
      return { scans: scans.sort(newestFirst), problems };
    },
    async get(repoId, scanId) {
      const spec = scanSpec(repoId, scanId);
      return spec === null ? { kind: "missing" } : readJson(ctx, spec);
    },
    // GET /api/scans/:scanId names no repository, so the folders are searched
    async locate(scanId) {
      for (const repoId of await listRepoIds(ctx)) {
        const rel = scanFileRel(repoId, scanId);
        const abs = rel === null ? null : inRoot(ctx.root, rel);
        if (abs === null) return null;
        const found = await stat(abs).then(
          (s) => s.isFile(),
          () => false,
        );
        if (found) return repoId;
      }
      return null;
    },
    // A scan is written only while its repository exists, so Forget can't be undone by a write
    async put(scan) {
      const spec = scanSpec(scan.repoId, scan.id);
      if (spec === null) return { ok: false, reason: "invalid_id" };
      return ctx.queue.run(repoKey(scan.repoId), async () => {
        if (!(await repoExists(ctx, scan.repoId))) return { ok: false, reason: "not_found" };
        return writeJson(ctx, spec, scan);
      });
    },
    update,
    updateAiPass: (repoId, scanId, change) =>
      update(repoId, scanId, (scan) => ({ ...scan, ai: change(scan.ai) })),
  };
}
