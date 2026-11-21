import { mkdtemp, realpath, rm } from "node:fs/promises";
import path from "node:path";

export type TempPrefix = "patchit-src-" | "patchit-upload-" | "patchit-stage-";

// DESIGN.md §6.7: mkdtemp under the temp root (mode 0700 on POSIX); the real path is returned
export async function makeTempDir(tmpRoot: string, prefix: TempPrefix): Promise<string> {
  const made = await mkdtemp(path.join(tmpRoot, prefix));
  try {
    return await realpath(made);
  } catch (error) {
    await removeTree(made);
    throw error;
  }
}

export async function removeTree(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
