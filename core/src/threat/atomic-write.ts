import { randomBytes } from "node:crypto";
import { open, rename, unlink } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

export type WritableHandle = {
  writeFile(data: Uint8Array | string): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
};

export type AtomicFs = {
  open(path: string, flags: "wx", mode: number): Promise<WritableHandle>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
};

export const nodeAtomicFs: AtomicFs = {
  open: (path, flags, mode) => open(path, flags, mode),
  rename,
  unlink,
};

const RENAME_TRIES = 5;
const RENAME_GAP_MS = 200;
const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

export const TEMP_FILE_PATTERN = /\.[0-9a-f]{12}\.tmp$/;

function errCode(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string"
    ? err.code
    : undefined;
}

// DESIGN.md §12.4: temp file in the same folder (wx), write, fsync, rename over the target
export async function writeFileAtomic(
  target: string,
  data: Uint8Array | string,
  fs: AtomicFs = nodeAtomicFs,
): Promise<void> {
  const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const handle = await fs.open(temp, "wx", 0o600);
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
}

// Windows refuses a rename while another program holds the file, so retry for about a second
async function renameWithRetry(from: string, to: string, fs: AtomicFs): Promise<void> {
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
