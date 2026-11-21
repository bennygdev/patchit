import { isAbsolute } from "node:path";
import { BETTERLEAKS_LEAKS_EXIT } from "../run/exit-codes.ts";
import type { RunDirs } from "../run/run-dir.ts";

export type BetterleaksMode =
  | { readonly kind: "dir"; readonly target: string }
  | { readonly kind: "git"; readonly mirror: string }
  | { readonly kind: "stdin" };

export const MAX_TARGET_MEGABYTES = 50;

// DESIGN.md §5.6: the ignore path is the empty cwd; --redact=100 keeps secrets out of the report
export function commonFlags(configPath: string, dirs: RunDirs): string[] {
  if (!isAbsolute(configPath)) throw new Error("the config path must be absolute");
  return [
    `--config=${configPath}`,
    `--gitleaks-ignore-path=${dirs.cwd}`,
    "--redact=100",
    "--ignore-gitleaks-allow",
    "--report-format=json",
    `--report-path=${dirs.report}`,
    `--exit-code=${BETTERLEAKS_LEAKS_EXIT}`,
    `--max-target-megabytes=${MAX_TARGET_MEGABYTES}`,
    "--no-banner",
    "--no-color",
    "--log-level=warn",
  ];
}

// Only patchit's own paths are passed; "--" keeps the target from reading as a flag.
export function betterleaksArgs(
  mode: BetterleaksMode,
  configPath: string,
  dirs: RunDirs,
): string[] {
  const flags = commonFlags(configPath, dirs);
  switch (mode.kind) {
    case "dir":
      if (!isAbsolute(mode.target)) throw new Error("the scan target must be absolute");
      return ["dir", ...flags, "--", mode.target];
    case "git":
      if (!isAbsolute(mode.mirror)) throw new Error("the mirror must be absolute");
      return ["git", ...flags, "--", mode.mirror];
    case "stdin":
      return ["stdin", ...flags];
  }
}
