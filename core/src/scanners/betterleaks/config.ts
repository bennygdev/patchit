import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SKIP_LIST } from "../../source/paths/skip-list.ts";
import type { RunDirs } from "../run/run-dir.ts";

export const CONFIG_FILE = "betterleaks-config.toml";

export type ConfigScope = { readonly kind: "plain" } | { readonly kind: "local"; target: string };

const HEADER = [
  "# patchit's own Betterleaks config: the built-in rules, and nothing from the scanned folder.",
  "[extend]",
  "useDefault = true",
  "",
];

// Every character but ASCII letters and digits becomes \x{…}, so no path can end the TOML string.
export function regexLiteral(text: string): string {
  let out = "";
  for (const char of text) {
    out += /^[A-Za-z0-9]$/.test(char) ? char : `\\x{${(char.codePointAt(0) ?? 0).toString(16)}}`;
  }
  return out;
}

// Anchored at the target: path filters see absolute paths, and a parent named build skips all
export function skipListRegex(target: string, platform: NodeJS.Platform): string {
  const slashed = platform === "win32" ? target.replaceAll("\\", "/") : target;
  const root = regexLiteral(slashed.replace(/\/+$/, ""));
  const anchored = platform === "win32" || platform === "darwin" ? `(?i:${root})` : root;
  const names = DEFAULT_SKIP_LIST.map(regexLiteral).join("|");
  return `^${anchored}/(?:[^/]+/)*?(?:${names})/`;
}

// DESIGN.md §5.6. A legacy allowlist is ORed into the default prefilter; a prefilter replaces it
export function betterleaksConfig(scope: ConfigScope, platform: NodeJS.Platform): string {
  if (scope.kind === "plain") return HEADER.join("\n");
  const skip = [
    "[[allowlists]]",
    'description = "patchit default skip list"',
    `paths = ['''${skipListRegex(scope.target, platform)}''']`,
    "",
  ];
  return [...HEADER, ...skip].join("\n");
}

export function writeConfig(dirs: RunDirs, text: string): string {
  const path = join(dirs.root, CONFIG_FILE);
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
  return path;
}
