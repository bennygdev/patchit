import { isAbsolute, join } from "node:path";
import type { RunDirs } from "../run/run-dir.ts";

export type OsvMode = { kind: "online" } | { kind: "offline"; download: boolean };

export type OsvArgsInput = {
  readonly scanRoot: string;
  readonly mode: OsvMode;
  // Fixed skip-list folder names from patchit itself, never names read from the repository
  readonly excludeDirs: readonly string[];
};

export const CONFIG_FILE = "osv-scanner-config.toml";

// DESIGN.md §5.5: our own config, empty on purpose; with --config, no osv-scanner.toml is read
export const OSV_CONFIG = [
  "# patchit's own OSV-Scanner config, empty on purpose.",
  "# Passed with --config, it stands in for every osv-scanner.toml in the scanned folder.",
  "",
].join("\n");

const FOLDER_NAME = /^(?!\.{1,2}$)[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/;

export function osvArgs(input: OsvArgsInput, configPath: string): string[] {
  if (!isAbsolute(input.scanRoot)) throw new Error("the scan root must be absolute");
  if (!isAbsolute(configPath)) throw new Error("the config path must be absolute");
  const args = [
    "scan",
    "source",
    `--config=${configPath}`,
    "--recursive",
    "--no-ignore",
    "--no-call-analysis=all",
    "--no-resolve",
    "--x-disable-plugins=filesystem/vendored",
    "--format=json",
  ];
  if (input.mode.kind === "offline") {
    args.push("--offline");
    if (input.mode.download) args.push("--download-offline-databases");
  }
  for (const name of input.excludeDirs) {
    if (!FOLDER_NAME.test(name)) throw new Error("an excluded folder must be a plain name");
    // v2.7.1 on Windows ignores a plain folder name under an absolute root; the glob matches
    args.push(`--x-exclude=g:**/${name}`);
  }
  args.push("--", input.scanRoot);
  return args;
}

export function configPathIn(dirs: RunDirs): string {
  return join(dirs.root, CONFIG_FILE);
}
