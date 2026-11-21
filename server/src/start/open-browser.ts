import type { SpawnOptions } from "node:child_process";
import path from "node:path";

// The parts of a ChildProcess the opener uses, so tests can pass a plain EventEmitter
export type Launched = {
  once(event: "spawn" | "error", listener: (...args: unknown[]) => void): unknown;
  unref(): void;
};
export type Launch = (command: string, args: string[], options: SpawnOptions) => Launched;

export type OpenRequest = {
  readonly url: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly launch: Launch;
};
export type Opened = { ok: true } | { ok: false; message: string };

const CANT_OPEN = "patchit couldn't open a browser. Open the link above instead.";
// Only the launch link patchit printed: nothing else is ever handed to the OS opener
const LAUNCH_URL = /^http:\/\/127\.0\.0\.1:\d{4,5}\/\?token=[A-Za-z0-9_-]{43}$/;

export function browserCommand(platform: NodeJS.Platform, env: OpenRequest["env"]): string | null {
  if (platform === "win32") return path.win32.join(env.SystemRoot ?? "C:\\Windows", "explorer.exe");
  if (platform === "darwin") return "/usr/bin/open";
  if (platform === "linux") return "xdg-open";
  return null;
}

// DESIGN.md §13.5: --open hands the link to the OS; a failure is a printed line, never a stop
export function openInBrowser(request: OpenRequest): Promise<Opened> {
  const command = browserCommand(request.platform, request.env);
  if (command === null || !LAUNCH_URL.test(request.url)) {
    return Promise.resolve({ ok: false, message: CANT_OPEN });
  }
  return new Promise((resolve) => {
    let child: Launched;
    try {
      child = request.launch(command, [request.url], {
        shell: false,
        stdio: "ignore",
        detached: true,
        windowsHide: true,
      });
    } catch {
      resolve({ ok: false, message: CANT_OPEN });
      return;
    }
    // explorer.exe exits 1 even when it opened the page, so only a failed start counts
    child.once("spawn", () => {
      child.unref();
      resolve({ ok: true });
    });
    child.once("error", () => resolve({ ok: false, message: CANT_OPEN }));
  });
}
