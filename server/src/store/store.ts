import { randomUUID } from "node:crypto";
import { chmod, mkdir, rm } from "node:fs/promises";
import { type AtomicFs, DIR_MODE, nodeAtomicFs } from "@patchit/core/fs/atomic-write";
import type { StoreContext } from "./json-file.ts";
import { DIRS, inRoot, LOCK_FILE, LOCK_GUARD_FILE, repoDirRel, scansDirRel } from "./layout.ts";
import { acquireLock, type HeldLock, type LockInfo, pidAlive } from "./lock.ts";
import { Problems } from "./problems.ts";
import { KeyedQueue } from "./queue.ts";
import { baselinesRepo, explanationsRepo, triageRepo } from "./repo-files.ts";
import { listRepoIds, repoKey, reposRepo } from "./repos.ts";
import { scansRepo } from "./scans.ts";
import { settingsRepo } from "./settings.ts";
import { dailyRepo, osvDownloadRepo } from "./state-files.ts";
import { cleanTempFiles } from "./temp-files.ts";

export type StoreOptions = {
  // The data folder, from resolveDataDir
  root: string;
  now: () => Date;
  hostname: string;
  pid: number;
  instanceId?: string;
  isAlive?: (pid: number) => boolean;
  fs?: AtomicFs;
};

export type Store = ReturnType<typeof buildStore>;

export type OpenResult =
  | { ok: true; store: Store }
  | { ok: false; reason: "locked"; message: string; holder: LockInfo | null };

export type ForgetResult = { ok: true } | { ok: false; reason: "invalid_id" | "not_found" };

function buildStore(ctx: StoreContext, lock: HeldLock) {
  const repos = reposRepo(ctx);
  const daily = dailyRepo(ctx);
  return {
    root: ctx.root,
    lock,
    problems: ctx.problems,
    settings: settingsRepo(ctx),
    repos,
    scans: scansRepo(ctx),
    baselines: baselinesRepo(ctx),
    triage: triageRepo(ctx),
    explanations: explanationsRepo(ctx),
    daily,
    osvDownload: osvDownloadRepo(ctx),
    // DESIGN.md §12.6: Forget deletes repos/<repoId>/ and everything in it; keys stay untouched
    async forget(repoId: string): Promise<ForgetResult> {
      const rel = repoDirRel(repoId);
      const dir = rel === null ? null : inRoot(ctx.root, rel);
      if (rel === null || dir === null) return { ok: false, reason: "invalid_id" };
      const removed = await ctx.queue.run(repoKey(repoId), async () => {
        if (!(await listRepoIds(ctx)).includes(repoId)) return false;
        await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        ctx.problems.dropUnder(rel);
        return true;
      });
      if (!removed) return { ok: false, reason: "not_found" };
      await daily.update((current) =>
        current === null || !current.lastResult.some((r) => r.repoId === repoId)
          ? null
          : { ...current, lastResult: current.lastResult.filter((r) => r.repoId !== repoId) },
      );
      return { ok: true };
    },
    async close(): Promise<void> {
      await lock.release();
    },
  };
}

async function makeDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: DIR_MODE });
}

// DESIGN.md §12.1: the folder is 0700 on POSIX; on Windows the profile's permissions apply
async function prepareRoot(root: string): Promise<void> {
  await makeDir(root);
  if (process.platform !== "win32") await chmod(root, DIR_MODE).catch(() => undefined);
}

async function cleanAll(ctx: StoreContext): Promise<void> {
  const rels: (string | null)[] = [DIRS.state, DIRS.cache];
  for (const repoId of await listRepoIds(ctx)) rels.push(repoDirRel(repoId), scansDirRel(repoId));
  await cleanTempFiles(ctx.root);
  for (const rel of rels) {
    const abs = rel === null ? null : inRoot(ctx.root, rel);
    if (abs !== null) await cleanTempFiles(abs);
  }
}

// Takes the lock first, so leftover temp files are cleaned only when no one else is writing
export async function openStore(opts: StoreOptions): Promise<OpenResult> {
  await prepareRoot(opts.root);
  const lockPath = inRoot(opts.root, LOCK_FILE);
  const guardPath = inRoot(opts.root, LOCK_GUARD_FILE);
  if (lockPath === null || guardPath === null) throw new Error("The lock left the data folder");
  const acquired = await acquireLock({
    path: lockPath,
    guardPath,
    hostname: opts.hostname,
    pid: opts.pid,
    instanceId: opts.instanceId ?? randomUUID(),
    now: opts.now,
    isAlive: opts.isAlive ?? pidAlive,
  });
  if (!acquired.ok) {
    return { ok: false, reason: "locked", message: acquired.message, holder: acquired.holder };
  }
  const ctx: StoreContext = {
    root: opts.root,
    now: opts.now,
    problems: new Problems(),
    queue: new KeyedQueue(),
    fs: opts.fs ?? nodeAtomicFs,
  };
  try {
    for (const rel of [DIRS.state, DIRS.repos, DIRS.cache]) {
      const abs = inRoot(opts.root, rel);
      if (abs !== null) await makeDir(abs);
    }
    await cleanAll(ctx);
  } catch (err) {
    await acquired.lock.release();
    throw err;
  }
  return { ok: true, store: buildStore(ctx, acquired.lock) };
}
