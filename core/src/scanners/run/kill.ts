import type { ChildProcess, SpawnOptions } from "node:child_process";
import { win32 } from "node:path";

export type SpawnFn = (
  file: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

export type KillDeps = {
  readonly spawn: SpawnFn;
  readonly platform: NodeJS.Platform;
  readonly systemRoot: string | null;
  readonly killGraceMs: number;
};

// DESIGN.md §5.1: the whole tree dies: a POSIX process group, or taskkill by its full path
export function killTree(child: ChildProcess, deps: KillDeps): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (deps.platform === "win32") {
    killWindowsTree(child, pid, deps);
    return;
  }
  signalGroup(pid, "SIGTERM");
  setTimeout(() => signalGroup(pid, "SIGKILL"), deps.killGraceMs).unref();
}

// The child was spawned detached, so it leads a process group that holds its descendants.
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

function killWindowsTree(child: ChildProcess, pid: number, deps: KillDeps): void {
  // Once Node has reaped the child its PID can be reused, so taskkill would hit a stranger.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const terminate = () => child.kill("SIGKILL");
  if (deps.systemRoot === null) {
    terminate();
    return;
  }
  const taskkill = win32.join(deps.systemRoot, "System32", "taskkill.exe");
  try {
    const killer = deps.spawn(taskkill, ["/T", "/F", "/PID", String(pid)], {
      shell: false,
      windowsHide: true,
      stdio: "ignore",
      env: { SystemRoot: deps.systemRoot },
    });
    killer.on("error", terminate);
    killer.on("exit", (code) => {
      if (code !== 0) terminate();
    });
  } catch {
    terminate();
  }
}
