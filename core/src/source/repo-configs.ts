import { foldCase } from "./paths/rules.ts";
import type { ConfigScanner } from "./scan-root.ts";

// DESIGN.md §5.9; names are case-folded because Windows and macOS find them in any case
const OSV = "osv-scanner.toml";
const BETTERLEAKS = new Set([
  ".betterleaks.toml",
  ".gitleaks.toml",
  ".betterleaksignore",
  ".gitleaksignore",
]);
const ZIZMOR = new Set(["zizmor.yml", "zizmor.yaml"]);
const ROOT_IGNORE = new Set([".betterleaksignore", ".gitleaksignore"]);

export function repoConfigScanner(segments: readonly string[]): ConfigScanner | null {
  const name = foldCase(segments.at(-1) ?? "");
  if (name === OSV) return "osv-scanner";
  if (BETTERLEAKS.has(name)) return "betterleaks";
  if (!ZIZMOR.has(name)) return null;
  const atRoot = segments.length === 1;
  const inGithub = segments.length === 2 && foldCase(segments[0] ?? "") === ".github";
  return atRoot || inGithub ? "zizmor" : null;
}

// DESIGN.md §5.6: Betterleaks always reads these from the target's root; no flag turns it off
export function isRootIgnoreFile(segments: readonly string[]): boolean {
  return segments.length === 1 && ROOT_IGNORE.has(foldCase(segments[0] ?? ""));
}
