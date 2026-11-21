import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { readParentVar } from "./env.ts";
import { type LaunchOutcome, launch, type RunnerDeps } from "./launch.ts";
import { RUN_LIMITS, type RunLimits } from "./limits.ts";

export type GitBinary = { readonly path: string };

export type GitRequest = {
  readonly git: GitBinary;
  readonly args: readonly string[];
  readonly safeDirectory?: string;
  readonly githubToken?: string;
  readonly limits: RunLimits;
  readonly signal?: AbortSignal;
};

// DESIGN.md §5.10: command-line config beats the repository's own .git/config
export const GIT_SAFE_OPTIONS: readonly string[] = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "protocol.file.allow=user",
];

export function gitArgs(
  args: readonly string[],
  safeDirectory: string | null,
  platform: NodeJS.Platform,
): string[] {
  const options = [...GIT_SAFE_OPTIONS];
  if (safeDirectory !== null) {
    // Git for Windows compares safe.directory as text against its own forward-slash paths.
    const folder = platform === "win32" ? safeDirectory.replaceAll("\\", "/") : safeDirectory;
    options.push("-c", `safe.directory=${folder}`);
  }
  return [...options, ...args];
}

export async function findGit(deps: Pick<RunnerDeps, "parentEnv"> = {}): Promise<GitBinary | null> {
  const searchPath = readParentVar(deps.parentEnv ?? process.env, "PATH", process.platform) ?? "";
  // Only git.exe on Windows: spawn without a shell can't run git.cmd, and shouldn't.
  const name = process.platform === "win32" ? "git.exe" : "git";
  for (const entry of searchPath.split(delimiter)) {
    const dir = process.platform === "win32" ? entry.replace(/^"(.*)"$/, "$1") : entry;
    // A relative or empty entry would resolve against patchit's own working directory.
    if (!isAbsolute(dir)) continue;
    const found = await executableFile(join(dir, name));
    if (found !== null) return { path: found };
  }
  return null;
}

async function executableFile(path: string): Promise<string | null> {
  try {
    if (!(await stat(path)).isFile()) return null;
    if (process.platform !== "win32") await access(path, constants.X_OK);
    return await realpath(path);
  } catch {
    return null;
  }
}

export async function runGit(request: GitRequest, deps: RunnerDeps = {}): Promise<LaunchOutcome> {
  if (!isAbsolute(request.git.path)) throw new Error("git path must be absolute");
  if (request.signal?.aborted) return { kind: "cancelled" };
  const args = gitArgs(request.args, request.safeDirectory ?? null, process.platform);
  return launch(
    {
      file: request.git.path,
      profile: { kind: "git", githubToken: request.githubToken ?? null },
      args: () => args,
      stdin: null,
      limits: request.limits,
      signal: request.signal,
    },
    deps,
  );
}

const VERSION_LINE = /^git version ([0-9A-Za-z.+_-]{1,64})\s*$/;

export async function gitVersion(git: GitBinary, deps: RunnerDeps = {}): Promise<string | null> {
  const run = await runGit({ git, args: ["--version"], limits: RUN_LIMITS["git-ls-files"] }, deps);
  if (run.kind !== "ran" || run.result.exitCode !== 0) return null;
  return VERSION_LINE.exec(new TextDecoder().decode(run.result.stdout))?.[1] ?? null;
}
