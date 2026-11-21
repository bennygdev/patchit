import type { TrackedStatus } from "../../findings/schema.ts";
import { foldCase } from "../../source/paths/rules.ts";
import type { SourceKind } from "../../source/scan-root.ts";
import { type GitBinary, runGit } from "../run/git.ts";
import type { RunnerDeps } from "../run/launch.ts";
import { RUN_LIMITS } from "../run/limits.ts";

export type TrackedPaths = {
  readonly files: ReadonlySet<string>;
  // Submodules: their files are in another repository, so their status is unknown here
  readonly gitlinks: readonly string[];
  readonly foldCase: boolean;
};

export type GitDeps = {
  readonly git: GitBinary | null;
  readonly runner?: RunnerDeps;
  readonly signal?: AbortSignal;
  readonly platform?: NodeJS.Platform;
};

const GITLINK_MODE = "160000";
const ENTRY = /^([0-7]{6}) [0-9a-f]{40,64} [0-3]\t([\s\S]+)$/;

const caseFolding = (platform: NodeJS.Platform) => platform === "win32" || platform === "darwin";

export function parseLsFiles(stdout: Uint8Array, fold: boolean): TrackedPaths | null {
  const text = new TextDecoder("utf-8").decode(stdout);
  const files = new Set<string>();
  const gitlinks: string[] = [];
  for (const entry of text.split("\0")) {
    if (entry === "") continue;
    const match = ENTRY.exec(entry);
    if (match === null) return null;
    const [, mode = "", raw = ""] = match;
    const path = raw.normalize("NFC");
    const key = fold ? foldCase(path) : path;
    if (mode === GITLINK_MODE) gitlinks.push(key);
    else files.add(key);
  }
  return { files, gitlinks, foldCase: fold };
}

// DESIGN.md §5.10: git -C <folder> ls-files through the runner, with safe.directory; any
// failure (not a repository, no git, a timeout) means unknown, never untracked.
export async function readTrackedPaths(
  folder: string,
  deps: GitDeps,
): Promise<TrackedPaths | null> {
  if (deps.git === null) return null;
  const outcome = await runGit(
    {
      git: deps.git,
      args: ["-C", folder, "ls-files", "-z", "--cached", "--stage"],
      safeDirectory: folder,
      limits: RUN_LIMITS["git-ls-files"],
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    },
    deps.runner,
  );
  if (outcome.kind !== "ran") return null;
  const { result } = outcome;
  if (result.exitCode !== 0 || result.timedOut || result.capExceeded) return null;
  return parseLsFiles(result.stdout, caseFolding(deps.platform ?? process.platform));
}

function isTracked(path: string, tracked: TrackedPaths): TrackedStatus {
  const key = tracked.foldCase ? foldCase(path) : path;
  if (tracked.files.has(key)) return "tracked";
  if (tracked.gitlinks.some((link) => key.startsWith(`${link}/`))) return "unknown";
  // A hit inside an archive is reported as "<archive>!<inner path>"; the archive decides
  for (let at = key.indexOf("!"); at > 0; at = key.indexOf("!", at + 1)) {
    if (tracked.files.has(key.slice(0, at))) return "tracked";
  }
  return "untracked";
}

export function trackedStatus(
  path: string,
  source: SourceKind,
  tracked: TrackedPaths | null,
): TrackedStatus {
  if (source === "github") return "tracked";
  if (source === "upload" || tracked === null) return "unknown";
  return isTracked(path, tracked);
}
