import { randomBytes } from "node:crypto";
import { open, readdir, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export type WritableHandle = {
  writeFile(data: string): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
};

export type AtomicFs = {
  open(path: string, flags: "wx", mode: number): Promise<WritableHandle>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  syncDir(dir: string): Promise<void>;
};

// POSIX makes a rename durable once the folder is synced: best effort, as Windows can't open one
async function syncDir(dir: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(dir, "r").catch(() => null);
  if (handle === null) return;
  await handle.sync().catch(() => undefined);
  await handle.close();
}

export const nodeAtomicFs: AtomicFs = {
  open: (path, flags, mode) => open(path, flags, mode),
  rename,
  unlink,
  syncDir,
};

export const FILE_MODE = 0o600;
export const DIR_MODE = 0o700;
const RENAME_TRIES = 5;
const RENAME_GAP_MS = 250;
const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const TEMP_NAME = /^.+\.[0-9a-f]{12}\.tmp$/;

export function errCode(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string"
    ? err.code
    : undefined;
}

export function isTempName(name: string): boolean {
  return TEMP_NAME.test(name);
}

// DESIGN.md §12.4: a temp file beside the target (wx), write, fsync, rename over the target
export async function writeFileAtomic(
  target: string,
  data: string,
  fs: AtomicFs = nodeAtomicFs,
): Promise<void> {
  const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const handle = await fs.open(temp, "wx", FILE_MODE);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temp, target, fs);
  } catch (err) {
    await fs.unlink(temp).catch(() => undefined);
    throw err;
  }
  await fs.syncDir(dirname(target));
}

// Windows refuses a rename while another program holds the file: 5 tries over about a second
export async function renameWithRetry(from: string, to: string, fs: AtomicFs): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      const code = errCode(err);
      if (attempt >= RENAME_TRIES || code === undefined || !RETRY_CODES.has(code)) throw err;
      await sleep(RENAME_GAP_MS);
    }
  }
}

// Temp files a crash left behind; only names this module makes are touched
export async function cleanTempFiles(dir: string): Promise<string[]> {
  let entries: { name: string; isFile(): boolean }[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (errCode(err) === "ENOENT") return [];
    throw err;
  }
  const removed: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isTempName(entry.name)) continue;
    await unlink(join(dir, entry.name)).catch((err: unknown) => {
      if (errCode(err) !== "ENOENT") throw err;
    });
    removed.push(entry.name);
  }
  return removed;
}
