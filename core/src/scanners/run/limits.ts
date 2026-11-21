const MIB = 1024 * 1024;
const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const STDERR_CAP = 4 * MIB;
export const STDERR_TAIL_BYTES = 64 * 1024;
export const KILL_GRACE_MS = 5 * SECOND;

export type RunLimits = {
  readonly timeoutMs: number;
  readonly stdoutCap: number;
  readonly stderrCap: number;
  // Only runs that write a report file have a cap; the runner reads the report only for those.
  readonly reportCap: number | null;
};

export type RunKind =
  | "osv-scan"
  | "osv-scan-download"
  | "betterleaks-dir"
  | "betterleaks-git"
  | "betterleaks-stdin"
  | "zizmor"
  | "git-ls-files"
  | "git-clone";

const limits = (timeoutMs: number, stdoutCap: number, reportCap: number | null): RunLimits => ({
  timeoutMs,
  stdoutCap,
  stderrCap: STDERR_CAP,
  reportCap,
});

// DESIGN.md §5.4: every value here is a default
export const RUN_LIMITS: Readonly<Record<RunKind, RunLimits>> = {
  "osv-scan": limits(15 * MINUTE, 128 * MIB, null),
  "osv-scan-download": limits(30 * MINUTE, 128 * MIB, null),
  "betterleaks-dir": limits(15 * MINUTE, 1 * MIB, 64 * MIB),
  "betterleaks-git": limits(30 * MINUTE, 1 * MIB, 64 * MIB),
  "betterleaks-stdin": limits(30 * SECOND, 1 * MIB, 8 * MIB),
  zizmor: limits(5 * MINUTE, 32 * MIB, null),
  "git-ls-files": limits(60 * SECOND, 64 * MIB, null),
  "git-clone": limits(15 * MINUTE, 64 * MIB, null),
};
