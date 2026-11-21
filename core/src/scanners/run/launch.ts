import { spawn as nodeSpawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildChildEnv, type EnvProfile, GIT_CONFIG_FILE, systemRootOf } from "./env.ts";
import type { SpawnFn } from "./kill.ts";
import { KILL_GRACE_MS, type RunLimits } from "./limits.ts";
import { type ProcessDeps, type RunResult, runProcess } from "./process.ts";
import { type ReportRead, readReport } from "./report.ts";
import { createRunDir, type RunDirs, removeRunDir } from "./run-dir.ts";

// Everything is optional: production uses the real process, env and temp folder.
export type RunnerDeps = {
  readonly spawn?: SpawnFn;
  readonly parentEnv?: NodeJS.ProcessEnv;
  readonly tmpRoot?: string;
  readonly now?: () => number;
  readonly killGraceMs?: number;
};

export type Ran = { readonly result: RunResult; readonly report: ReportRead | null };

export type LaunchOutcome =
  | { readonly kind: "start_failed"; readonly message: string }
  | { readonly kind: "cancelled" }
  | ({ readonly kind: "ran" } & Ran);

export type LaunchSpec = {
  readonly file: string;
  readonly profile: EnvProfile;
  readonly args: (dirs: RunDirs) => readonly string[];
  readonly stdin: Uint8Array | null;
  readonly limits: RunLimits;
  readonly signal: AbortSignal | undefined;
};

export async function launch(spec: LaunchSpec, deps: RunnerDeps): Promise<LaunchOutcome> {
  const parentEnv = deps.parentEnv ?? process.env;
  const processDeps: ProcessDeps = {
    spawn: deps.spawn ?? nodeSpawn,
    platform: process.platform,
    systemRoot: systemRootOf(parentEnv, process.platform),
    killGraceMs: deps.killGraceMs ?? KILL_GRACE_MS,
    now: deps.now ?? (() => performance.now()),
  };

  let dirs: RunDirs;
  try {
    dirs = await createRunDir(deps.tmpRoot ?? tmpdir());
  } catch {
    return { kind: "start_failed", message: "couldn't create a temporary folder for the run" };
  }
  try {
    const gitConfig = join(dirs.root, GIT_CONFIG_FILE);
    if (spec.profile.kind === "git" && spec.profile.globalConfig !== null) {
      const written = await writeFile(gitConfig, spec.profile.globalConfig, {
        flag: "wx",
        mode: 0o600,
      }).then(
        () => true,
        () => false,
      );
      if (!written)
        return { kind: "start_failed", message: "couldn't write git's config for the run" };
    }
    const env = buildChildEnv(spec.profile, { ...dirs, gitConfig }, parentEnv, process.platform);
    const args = spec.args(dirs);
    const outcome = await runProcess(
      {
        file: spec.file,
        args,
        env,
        cwd: dirs.cwd,
        stdin: spec.stdin,
        limits: spec.limits,
        signal: spec.signal,
      },
      processDeps,
    );
    if (outcome.kind === "start_failed") return outcome;
    if (outcome.cancelled) return { kind: "cancelled" };
    const cap = spec.limits.reportCap;
    const report = cap === null ? null : await readReport(dirs.report, cap);
    return { kind: "ran", result: outcome.result, report };
  } finally {
    // DESIGN.md §5.3: removed whatever happened; a folder Windows still holds is left for cleanup
    await removeRunDir(dirs.root).catch(() => undefined);
  }
}
