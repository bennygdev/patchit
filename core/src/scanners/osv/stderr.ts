import { posix, win32 } from "node:path";
import { stripControl } from "../run/output.ts";
import { scanPathOf } from "./paths.ts";

export type Exit127 =
  | { kind: "offline_db_missing"; ecosystems: string[] }
  | { kind: "download_failed"; ecosystems: string[] }
  | { kind: "network" }
  | { kind: "other" };

export const MAX_NOT_PARSED = 200;
const MAX_ECOSYSTEMS = 20;

// Read from v2.7.1's stderr. Lines are anchored at their start, so a file name printed in
// a "Scanned …" line can't pass for one, unless it holds a newline (local folders only).
const DB_LINE =
  /^could not load db for ([A-Za-z0-9 .:_+-]{1,60}) ecosystem: unable to fetch OSV database: (.*)$/gm;
const OFFLINE_MISSING = "no offline version of the osv database is available";
const DOWNLOAD_FAILED = "could not retrieve osv database archive";
const ONLINE_FAILED = /^Error during extraction: \(extracting as vulnmatch\/osvdev\) /m;
const WALK_ROOT = /^Starting filesystem walk for root: (.+)$/m;
const NOT_EXTRACTED =
  /^Error during extraction: \(extracting as ([A-Za-z0-9_./-]+)\) (.+?): could not extract/gm;

export function decodeStderr(stderr: Uint8Array): string {
  return stripControl(new TextDecoder("utf-8").decode(stderr));
}

function ecosystemsWith(text: string, reason: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(DB_LINE)) {
    const [, ecosystem, why] = match;
    if (ecosystem !== undefined && why?.toLowerCase().startsWith(reason)) found.add(ecosystem);
  }
  return [...found].sort().slice(0, MAX_ECOSYSTEMS);
}

// DESIGN.md §5.5: exit 127 is a missing offline database, a failed download, or no network
export function readExit127(text: string): Exit127 {
  const missing = ecosystemsWith(text, OFFLINE_MISSING);
  if (missing.length > 0) return { kind: "offline_db_missing", ecosystems: missing };
  const download = ecosystemsWith(text, DOWNLOAD_FAILED);
  if (download.length > 0) return { kind: "download_failed", ecosystems: download };
  if (ONLINE_FAILED.test(text)) return { kind: "network" };
  return { kind: "other" };
}

export function notParsedPaths(
  text: string,
  scanRoot: string,
  platform: NodeJS.Platform,
): string[] {
  const root = WALK_ROOT.exec(text)?.[1]?.trim();
  if (root === undefined) return [];
  const flavour = platform === "win32" ? win32 : posix;
  const found = new Set<string>();
  for (const match of text.matchAll(NOT_EXTRACTED)) {
    const [, plugin, reported] = match;
    if (plugin === undefined || reported === undefined || plugin.startsWith("vulnmatch/")) continue;
    const path = scanPathOf(flavour.join(root, reported), scanRoot, platform);
    if (path.ok) found.add(path.path);
  }
  return [...found].sort().slice(0, MAX_NOT_PARSED);
}
