import type { Dirent } from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";

// Only the folders patchit makes: its prefixes plus mkdtemp's six random letters and digits
const OUR_NAME = /^patchit-(?:run|src|upload|stage|git)-[A-Za-z0-9]{6}$/;
export const TEMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type SweepOptions = {
  readonly root: string;
  readonly now: number;
  // POSIX: only the current user's folders. null on Windows, where the temp folder is per user
  readonly uid: number | null;
};

export type SweepResult = { readonly removed: number; readonly failed: number };

// DESIGN.md §5.3: leftovers older than 24 hours go at start-up; links are never followed
export async function sweepTempFolders(options: SweepOptions): Promise<SweepResult> {
  let entries: Dirent[];
  try {
    entries = await readdir(options.root, { withFileTypes: true });
  } catch {
    return { removed: 0, failed: 0 };
  }
  let removed = 0;
  let failed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !OUR_NAME.test(entry.name)) continue;
    const full = path.join(options.root, entry.name);
    try {
      const info = await lstat(full);
      if (!info.isDirectory() || info.isSymbolicLink()) continue;
      if (options.uid !== null && info.uid !== options.uid) continue;
      if (options.now - info.mtimeMs < TEMP_MAX_AGE_MS) continue;
      await rm(full, { recursive: true, force: true, maxRetries: 2 });
      removed++;
    } catch {
      failed++;
    }
  }
  return { removed, failed };
}
