import { open, readFile, stat, unlink, utimes } from "node:fs/promises";
import { isoTime, uuid } from "@patchit/core/api/common";
import { errCode, FILE_MODE } from "@patchit/core/fs/atomic-write";
import { z } from "zod";

// DESIGN.md §12.4 (defaults): touched every 30 seconds, stale after 2 minutes untouched
export const LOCK_HEARTBEAT_MS = 30_000;
export const LOCK_STALE_MS = 120_000;
const ACQUIRE_TRIES = 3;

export const LOCKED_MESSAGE =
  "patchit is already running with this data folder, or stopped less than 2 minutes ago " +
  "without closing cleanly.";

export const lockInfo = z.strictObject({
  schema: z.literal(1),
  pid: z.int().positive(),
  hostname: z.string().min(1).max(255),
  instanceId: uuid,
  startedAt: isoTime,
});
export type LockInfo = z.infer<typeof lockInfo>;

export type LockOptions = {
  path: string;
  guardPath: string;
  hostname: string;
  pid: number;
  instanceId: string;
  now: () => Date;
  isAlive: (pid: number) => boolean;
};

export type Heartbeat = "ok" | "lost";

export type HeldLock = {
  info: LockInfo;
  touch(): Promise<Heartbeat>;
  startHeartbeat(onLost: () => void, everyMs?: number): void;
  release(): Promise<void>;
};

export type AcquireResult =
  | { ok: true; lock: HeldLock }
  | { ok: false; message: string; holder: LockInfo | null };

// process.kill with signal 0 only checks; EPERM means it exists but belongs to someone else
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errCode(err) === "EPERM";
  }
}

type Seen = { info: LockInfo | null; mtimeMs: number };

async function look(path: string): Promise<Seen | null> {
  try {
    const [text, stats] = await Promise.all([readFile(path, "utf8"), stat(path)]);
    let info: LockInfo | null = null;
    try {
      const parsed = lockInfo.safeParse(JSON.parse(text));
      info = parsed.success ? parsed.data : null;
    } catch {
      info = null;
    }
    return { info, mtimeMs: stats.mtimeMs };
  } catch (err) {
    if (errCode(err) === "ENOENT") return null;
    throw err;
  }
}

// A PID alone isn't enough: a restarted container usually gets the same PID (DESIGN.md §12.4)
function takeable(seen: Seen, opts: LockOptions): boolean {
  if (opts.now().getTime() - seen.mtimeMs >= LOCK_STALE_MS) return true;
  const info = seen.info;
  if (info === null || info.hostname !== opts.hostname) return false;
  return info.pid === opts.pid || !opts.isAlive(info.pid);
}

async function create(path: string, info: LockInfo, now: Date): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, "wx", FILE_MODE);
  } catch (err) {
    if (errCode(err) === "EEXIST") return false;
    throw err;
  }
  try {
    await handle.writeFile(JSON.stringify(info));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await utimes(path, now, now);
  return true;
}

async function removeIfPresent(path: string): Promise<void> {
  await unlink(path).catch((err: unknown) => {
    if (errCode(err) !== "ENOENT") throw err;
  });
}

// Takeovers go through a guard file and judge the lock again inside it
async function takeOver(opts: LockOptions): Promise<void> {
  if (!(await create(opts.guardPath, lockInfoFor(opts), opts.now()))) {
    const guard = await look(opts.guardPath);
    if (guard !== null && opts.now().getTime() - guard.mtimeMs >= LOCK_STALE_MS) {
      await removeIfPresent(opts.guardPath);
    }
    return;
  }
  try {
    const again = await look(opts.path);
    if (again !== null && takeable(again, opts)) await removeIfPresent(opts.path);
  } finally {
    await removeIfPresent(opts.guardPath);
  }
}

function lockInfoFor(opts: LockOptions): LockInfo {
  return {
    schema: 1,
    pid: opts.pid,
    hostname: opts.hostname,
    instanceId: opts.instanceId,
    startedAt: opts.now().toISOString(),
  };
}

// DESIGN.md §12.4: one running patchit per data folder, even across containers on one volume
export async function acquireLock(opts: LockOptions): Promise<AcquireResult> {
  const info = lockInfoFor(opts);
  let holder: LockInfo | null = null;
  for (let attempt = 0; attempt < ACQUIRE_TRIES; attempt++) {
    if (await create(opts.path, info, opts.now())) return { ok: true, lock: held(info, opts) };
    const seen = await look(opts.path);
    if (seen === null) continue;
    holder = seen.info;
    if (!takeable(seen, opts)) break;
    await takeOver(opts);
  }
  return { ok: false, message: LOCKED_MESSAGE, holder };
}

function held(info: LockInfo, opts: LockOptions): HeldLock {
  let timer: NodeJS.Timeout | null = null;
  const stop = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  // The instance ID tells a lock that's still ours from one another instance took over
  const touch = async (): Promise<Heartbeat> => {
    const seen = await look(opts.path);
    if (seen?.info?.instanceId !== info.instanceId) return "lost";
    const now = opts.now();
    await utimes(opts.path, now, now);
    return "ok";
  };
  return {
    info,
    touch,
    startHeartbeat(onLost, everyMs = LOCK_HEARTBEAT_MS) {
      stop();
      timer = setInterval(() => {
        touch().then(
          (beat) => {
            if (beat === "lost") {
              stop();
              onLost();
            }
          },
          () => undefined,
        );
      }, everyMs);
      timer.unref();
    },
    async release() {
      stop();
      const seen = await look(opts.path);
      if (seen?.info?.instanceId === info.instanceId) await removeIfPresent(opts.path);
    },
  };
}
