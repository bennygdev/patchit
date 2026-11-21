import { opendir, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { type SourceLimits, UPLOAD_LIMITS } from "./caps.ts";
import {
  type CapName,
  errnoCode,
  type LocalPathProblem,
  type SourceError,
  stageTooLarge,
  writeFailed,
} from "./errors.ts";
import { listLocalFolder, stageLocalFolder } from "./local-walk.ts";
import { isAtOrUnder } from "./paths/contain.ts";
import { isRootIgnoreFile } from "./repo-configs.ts";
import { createScanRoot, type SourceReport, type SourceResult } from "./scan-root.ts";
import { makeTempDir, removeTree } from "./temp.ts";

export type LocalResolve =
  | { ok: true; path: string }
  | { ok: false; error: Extract<SourceError, { code: "invalid_path" }> };

type InvalidPath = Extract<LocalResolve, { ok: false }>["error"];

export type LocalFolderOptions = {
  path: string;
  // DESIGN.md §16.5 localRoots: ["/src"] in Docker, null (any folder) with npx
  roots: readonly string[] | null;
  tmpRoot: string;
  limits?: SourceLimits;
};

const MESSAGES: Record<LocalPathProblem, string> = {
  not_absolute: "Type the folder's full path, starting from the drive or /.",
  not_found: "That folder doesn't exist.",
  not_folder: "That path is a file. Pick a folder.",
  not_readable: "patchit can't read that folder. Check its permissions.",
  outside_roots: "Only folders under the mounted /src can be scanned. Mount the folder there.",
  network_path:
    "patchit scans folders on this computer only. Copy the folder to a local drive, then type that path.",
};

const invalidPath = (problem: LocalPathProblem): InvalidPath => ({
  code: "invalid_path",
  problem,
  message: MESSAGES[problem],
});

const invalid = (problem: LocalPathProblem): LocalResolve => ({
  ok: false,
  error: invalidPath(problem),
});

const UNREADABLE = new Set(["EACCES", "EPERM"]);

async function withinRoots(real: string, roots: readonly string[]): Promise<boolean> {
  for (const root of roots) {
    const realRoot = await realpath(root).catch(() => null);
    if (realRoot !== null && isAtOrUnder(realRoot, real)) return true;
  }
  return false;
}

// DESIGN.md §6.3: on Windows, touching a UNC or device path (\\host\share, //host/share) contacts
// that host and sends the user's NTLM credentials, so it's refused before any file call
export function isNetworkPath(p: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" && /^[\\/]{2}/.test(p);
}

// DESIGN.md §6.3: the real path is what's checked against the roots, and what's stored
export async function resolveLocalFolder(
  input: string,
  roots: readonly string[] | null,
  platform: NodeJS.Platform = process.platform,
): Promise<LocalResolve> {
  if (isNetworkPath(input, platform)) return invalid("network_path");
  if (!path.isAbsolute(input)) return invalid("not_absolute");
  let real: string;
  try {
    real = await realpath(input);
  } catch (error) {
    return invalid(UNREADABLE.has(errnoCode(error) ?? "") ? "not_readable" : "not_found");
  }
  // A mapped network drive resolves to its UNC path, so it's never scanned or stored
  if (isNetworkPath(real, platform)) return invalid("network_path");
  if (roots !== null && !(await withinRoots(real, roots))) return invalid("outside_roots");
  try {
    if (!(await stat(real)).isDirectory()) return invalid("not_folder");
    await (await opendir(real)).close();
  } catch (error) {
    return invalid(UNREADABLE.has(errnoCode(error) ?? "") ? "not_readable" : "not_found");
  }
  return { ok: true, path: real };
}

async function hasRootIgnoreFile(folder: string): Promise<boolean> {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries.some((entry) => !entry.isDirectory() && isRootIgnoreFile([entry.name]));
}

// DESIGN.md §6.3: too large to copy; scanned in place by every other lane, listed as usual
async function unstaged(folder: string, cap: CapName, limit: number): Promise<SourceResult> {
  let report: SourceReport;
  try {
    report = await listLocalFolder(folder);
  } catch (error) {
    if (errnoCode(error) === null) throw error;
    return { ok: false, error: invalidPath("not_readable") };
  }
  const fields = {
    kind: "local" as const,
    path: folder,
    betterleaksPath: null,
    betterleaksProblem: stageTooLarge(cap, limit),
    report,
  };
  return { ok: true, root: createScanRoot(fields, []) };
}

// Scanned in place and never written to; only Betterleaks may get a staged copy (DESIGN.md §5.6)
export async function openLocalFolder(options: LocalFolderOptions): Promise<SourceResult> {
  const resolved = await resolveLocalFolder(options.path, options.roots);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const folder = resolved.path;
  try {
    if (!(await hasRootIgnoreFile(folder))) {
      const report = await listLocalFolder(folder);
      const fields = { kind: "local" as const, path: folder, betterleaksPath: folder, report };
      return { ok: true, root: createScanRoot(fields, []) };
    }
  } catch (error) {
    if (errnoCode(error) === null) throw error;
    return { ok: false, error: invalidPath("not_readable") };
  }
  let stage: string;
  try {
    stage = await makeTempDir(options.tmpRoot, "patchit-stage-");
  } catch (error) {
    return { ok: false, error: writeFailed(error) };
  }
  let kept = false;
  try {
    const limits = options.limits ?? UPLOAD_LIMITS;
    const staged = await stageLocalFolder(folder, stage, limits);
    if (!staged.ok && staged.error.code === "too_large") {
      const { cap } = staged.error;
      return await unstaged(
        folder,
        cap,
        cap === "entries" ? limits.maxEntries : limits.maxTotalBytes,
      );
    }
    if (!staged.ok) return staged;
    kept = true;
    const fields = { kind: "local" as const, path: folder, betterleaksPath: stage };
    return { ok: true, root: createScanRoot({ ...fields, report: staged.report }, [stage]) };
  } catch (error) {
    if (errnoCode(error) === null) throw error;
    return { ok: false, error: writeFailed(error) };
  } finally {
    if (!kept) await removeTree(stage);
  }
}
