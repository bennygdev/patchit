import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Ran } from "../../../src/scanners/run/launch.ts";
import type { RunResult } from "../../../src/scanners/run/process.ts";

// Output of the real zizmor v1.32.0 with patchit's flags on the repos in ./repos.
// Linux ran in a throwaway container with each repo at /scan/<name>; Windows ran on a temporary
// copy, its root then rewritten to C:\scan\<name>. The *-git copies held an empty .git folder.
export type CaptureOs = "linux" | "windows";

export const CAPTURE_EXITS = {
  linux: {
    bad: 14,
    mixed: 14,
    "mixed-git": 14,
    unparsed: 3,
    "unparsed-git": 3,
    empty: 3,
    "planted-obeyed": 0,
  },
  windows: { bad: 14, mixed: 14, unparsed: 3 },
} as const;

export type CaptureName<O extends CaptureOs> = keyof (typeof CAPTURE_EXITS)[O] & string;

export const PLANTED = [
  "PLANTED-WORKFLOW-TEXT-7f3a",
  "PLANTED-COMMENT-TEXT-c41e",
  "PLANTED-BROKEN-TEXT-9d20",
] as const;

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export function repoDir(name: string): string {
  return here(`./repos/${name.replace(/-git$/, "")}/`);
}

export function captureRoot(os: CaptureOs, name: string): string {
  return os === "linux" ? `/scan/${name}` : `C:\\scan\\${name}`;
}

export const capturePlatform = (os: CaptureOs): NodeJS.Platform =>
  os === "linux" ? "linux" : "win32";

export function captured(os: CaptureOs, name: string): { stdout: Buffer; stderr: Buffer } {
  return {
    stdout: readFileSync(here(`./captured/${os}/${name}.stdout`)),
    stderr: readFileSync(here(`./captured/${os}/${name}.stderr`)),
  };
}

export function ranWith(
  exitCode: number | null,
  out: { stdout: Uint8Array; stderr: Uint8Array },
  overrides: Partial<RunResult> = {},
): Ran {
  return {
    report: null,
    result: {
      exitCode,
      signal: null,
      stdout: out.stdout,
      stderr: out.stderr,
      stderrTail: "",
      timedOut: false,
      capExceeded: false,
      durationMs: 1,
      ...overrides,
    },
  };
}

export function ranCapture<O extends CaptureOs>(os: O, name: CaptureName<O>): Ran {
  const exits: Record<string, number> = CAPTURE_EXITS[os];
  const code = exits[name];
  if (code === undefined) throw new Error(`no capture ${os}/${name}`);
  return ranWith(code, captured(os, name));
}
