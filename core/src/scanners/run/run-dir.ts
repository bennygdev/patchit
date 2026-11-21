import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

export type RunDirs = {
  readonly root: string;
  readonly cwd: string;
  readonly home: string;
  readonly tmp: string;
  readonly out: string;
  readonly report: string;
};

export const RUN_DIR_PREFIX = "patchit-run-";
export const REPORT_FILE = "report.json";

// DESIGN.md §5.3: a fresh run dir per run, with an empty cwd, home, tmp and out
export async function createRunDir(tmpRoot: string): Promise<RunDirs> {
  const root = await mkdtemp(join(tmpRoot, RUN_DIR_PREFIX));
  const dirs: RunDirs = {
    root,
    cwd: join(root, "cwd"),
    home: join(root, "home"),
    tmp: join(root, "tmp"),
    out: join(root, "out"),
    report: join(root, "out", REPORT_FILE),
  };
  try {
    for (const dir of [dirs.cwd, dirs.home, dirs.tmp, dirs.out]) await mkdir(dir);
  } catch (error) {
    await removeRunDir(root);
    throw error;
  }
  return dirs;
}

// Retries ride out Windows keeping a just-killed process's folders busy for a moment.
export async function removeRunDir(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
