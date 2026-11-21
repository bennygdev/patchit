import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTool } from "../../../src/scanners/install/cache.ts";
import { TOOL_NAMES } from "../../../src/scanners/install/pins.ts";

export type TempCache = {
  scannersDir: string;
  downloadsDir: string;
  downloads: () => Promise<string[]>;
  cleanup: () => Promise<void>;
};

// A fresh cache per test; read-only installs are made writable again before removal
export async function tempCache(): Promise<TempCache> {
  const root = await mkdtemp(join(tmpdir(), "patchit-install-test-"));
  const scannersDir = join(root, "cache", "scanners");
  const downloadsDir = join(root, "cache", "downloads");
  return {
    scannersDir,
    downloadsDir,
    downloads: () => readdir(downloadsDir).catch(() => []),
    cleanup: async () => {
      for (const tool of TOOL_NAMES) await removeTool(scannersDir, tool);
      await rm(root, { recursive: true, force: true });
    },
  };
}
