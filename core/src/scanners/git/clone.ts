import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { type GitBinary, runGit, safeDirectoryConfig } from "../run/git.ts";
import type { RunnerDeps } from "../run/launch.ts";
import { RUN_LIMITS } from "../run/limits.ts";

export type MirrorSource =
  | {
      readonly kind: "github";
      readonly owner: string;
      readonly repo: string;
      // Rides in the child's env only (DESIGN.md §6.6); null clones without signing in
      readonly token: string | null;
    }
  | { readonly kind: "local"; readonly folder: string };

export type MirrorDeps = {
  readonly git: GitBinary;
  readonly tmpRoot?: string;
  readonly runner?: RunnerDeps;
  readonly signal?: AbortSignal;
  readonly githubRemote?: (owner: string, repo: string) => string;
};

export type MirrorFailure = {
  readonly ok: false;
  readonly failure: "invalid_source" | "start_failed" | "timed_out" | "clone_failed" | "cancelled";
  readonly message: string;
};

export type MirrorResult<T> = { readonly ok: true; readonly value: T } | MirrorFailure;

export const MIRROR_PREFIX = "patchit-git-";
const MIRROR_DIR = "mirror.git";
const GITHUB_NAME = /^[A-Za-z0-9_.-]{1,100}$/;

export const githubRemote = (owner: string, repo: string): string =>
  `https://github.com/${owner}/${repo}.git`;

const fail = (failure: MirrorFailure["failure"], message: string): MirrorFailure => ({
  ok: false,
  failure,
  message,
});

export function isGithubName(name: string): boolean {
  return GITHUB_NAME.test(name) && name !== "." && name !== "..";
}

type CloneSpec = { args: string[]; safeDirectory?: string; githubToken?: string };

function cloneSpec(source: MirrorSource, mirror: string, deps: MirrorDeps): CloneSpec | null {
  if (source.kind === "local") {
    if (!isAbsolute(source.folder)) return null;
    // A folder git's config syntax can't hold as is never reaches a config file
    if (safeDirectoryConfig(source.folder, process.platform) === null) return null;
    const args = ["clone", "--mirror", "--no-local", "--quiet", "--", source.folder, mirror];
    return { args, safeDirectory: source.folder };
  }
  if (!isGithubName(source.owner) || !isGithubName(source.repo)) return null;
  if (source.token !== null && source.token.length === 0) return null;
  const remote = (deps.githubRemote ?? githubRemote)(source.owner, source.repo);
  const args = ["clone", "--mirror", "--quiet", "--", remote, mirror];
  return source.token === null ? { args } : { args, githubToken: source.token };
}

async function clone(spec: CloneSpec, deps: MirrorDeps): Promise<MirrorFailure | null> {
  const outcome = await runGit(
    {
      git: deps.git,
      args: spec.args,
      ...(spec.safeDirectory === undefined
        ? {}
        : { safeDirectory: spec.safeDirectory, childSafeDirectory: spec.safeDirectory }),
      ...(spec.githubToken === undefined ? {} : { githubToken: spec.githubToken }),
      limits: RUN_LIMITS["git-clone"],
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    },
    deps.runner,
  );
  if (outcome.kind === "cancelled") return fail("cancelled", "the history scan was cancelled");
  if (outcome.kind === "start_failed") return fail("start_failed", "git couldn't start");
  const { result } = outcome;
  if (result.timedOut) return fail("timed_out", "cloning the repository's history timed out");
  // git's own messages can name the remote, so only the exit code is passed on
  if (result.exitCode !== 0 || result.capExceeded) {
    return fail(
      "clone_failed",
      `couldn't clone the repository's history (git exit code ${result.exitCode ?? "none"})`,
    );
  }
  return null;
}

// DESIGN.md §6.6: a bare mirror in a fresh temp folder, used, then removed in finally
export async function withMirror<T>(
  source: MirrorSource,
  deps: MirrorDeps,
  use: (mirror: string) => Promise<T>,
): Promise<MirrorResult<T>> {
  let made: string;
  try {
    made = await mkdtemp(join(deps.tmpRoot ?? tmpdir(), MIRROR_PREFIX));
  } catch {
    return fail("start_failed", "couldn't create a temporary folder for the history clone");
  }
  const temp = await realpath(made).catch(() => made);
  try {
    const mirror = join(temp, MIRROR_DIR);
    const spec = cloneSpec(source, mirror, deps);
    if (spec === null) {
      return fail("invalid_source", "that repository can't be cloned for a history scan");
    }
    const failed = await clone(spec, deps);
    if (failed !== null) return failed;
    return { ok: true, value: await use(mirror) };
  } finally {
    // A folder Windows still holds is left for the start-up cleanup (DESIGN.md §5.3)
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => {},
    );
  }
}
