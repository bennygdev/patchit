import type { ChildProcess } from "node:child_process";
import { type KillDeps, killTree } from "./kill.ts";
import type { RunLimits } from "./limits.ts";
import { CappedBuffer, stderrTail } from "./output.ts";
import { errorCode } from "./verify.ts";

// DESIGN.md §5.1: the runner's typed result
export type RunResult = {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  readonly stderrTail: string;
  readonly timedOut: boolean;
  readonly capExceeded: boolean;
  readonly durationMs: number;
};

export type ProcessSpec = {
  readonly file: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly stdin: Uint8Array | null;
  readonly limits: RunLimits;
  readonly signal: AbortSignal | undefined;
};

export type ProcessDeps = KillDeps & { readonly now: () => number };

export type ProcessOutcome =
  | { readonly kind: "start_failed"; readonly message: string }
  | { readonly kind: "exited"; readonly result: RunResult; readonly cancelled: boolean };

export function runProcess(spec: ProcessSpec, deps: ProcessDeps): Promise<ProcessOutcome> {
  return new Promise((resolve) => {
    const startedAt = deps.now();
    let child: ChildProcess;
    try {
      // No shell, an argument array, no inherited stdio; POSIX gets its own process group.
      child = deps.spawn(spec.file, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: false,
        detached: deps.platform !== "win32",
        stdio: [spec.stdin === null ? "ignore" : "pipe", "pipe", "pipe"],
      });
    } catch (error) {
      resolve(startFailed(error));
      return;
    }

    const stdout = new CappedBuffer(spec.limits.stdoutCap);
    const stderr = new CappedBuffer(spec.limits.stderrCap);
    const timers: NodeJS.Timeout[] = [];
    const flags = { timedOut: false, capExceeded: false, cancelled: false };
    let stopping = false;
    let settled = false;

    const settle = (outcome: ProcessOutcome) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      spec.signal?.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      const errBytes = stderr.bytes();
      const result: RunResult = {
        exitCode,
        signal,
        stdout: stdout.bytes(),
        stderr: errBytes,
        stderrTail: stderrTail(errBytes),
        timedOut: flags.timedOut,
        capExceeded: flags.capExceeded,
        durationMs: Math.max(0, Math.round(deps.now() - startedAt)),
      };
      settle({ kind: "exited", result, cancelled: flags.cancelled });
    };
    // A process outside the tree can still hold our pipes open, so stop waiting on them in time.
    const stop = () => {
      if (stopping || settled) return;
      stopping = true;
      killTree(child, deps);
      timers.push(setTimeout(() => destroyPipes(child), deps.killGraceMs));
      timers.push(setTimeout(() => finish(null, null), 2 * deps.killGraceMs));
    };
    const onAbort = () => {
      flags.cancelled = true;
      stop();
    };
    const collect = (buffer: CappedBuffer) => (chunk: Buffer) => {
      if (buffer.push(chunk)) return;
      flags.capExceeded = true;
      stop();
    };

    child.stdout?.on("data", collect(stdout));
    child.stderr?.on("data", collect(stderr));
    for (const stream of [child.stdout, child.stderr, child.stdin]) stream?.on("error", ignore);
    child.on("error", (error) => {
      if (child.pid === undefined) settle(startFailed(error));
    });
    child.on("close", (code, signal) => finish(code, signal));

    if (spec.stdin !== null) child.stdin?.end(spec.stdin);
    timers.push(
      setTimeout(() => {
        flags.timedOut = true;
        stop();
      }, spec.limits.timeoutMs),
    );
    if (spec.signal?.aborted) onAbort();
    else spec.signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function destroyPipes(child: ChildProcess): void {
  child.stdout?.destroy();
  child.stderr?.destroy();
  child.stdin?.destroy();
}

const ignore = () => undefined;

function startFailed(error: unknown): ProcessOutcome {
  return {
    kind: "start_failed",
    message: `couldn't start the program (${errorCode(error) ?? "unknown error"})`,
  };
}
