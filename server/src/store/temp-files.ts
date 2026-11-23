import { readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { errCode, isTempName } from "@patchit/core/fs/atomic-write";

// Temp files a crash left behind; only names writeFileAtomic makes are touched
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
