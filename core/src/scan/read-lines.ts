import { readLines } from "../scanners/betterleaks/line-reader.ts";
import { resolveUnder } from "../source/paths/contain.ts";

// Only the wanted lines of one scan-root file; a path that escapes the root reads as nothing
export async function readFileLines(
  scanRoot: string,
  path: string,
  lines: ReadonlySet<number>,
): Promise<Map<number, string>> {
  if (lines.size === 0) return new Map();
  const disk = resolveUnder(scanRoot, path);
  if (disk === null) return new Map();
  return readLines(scanRoot, disk, lines);
}
