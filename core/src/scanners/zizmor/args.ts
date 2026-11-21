import { posix, win32 } from "node:path";
import type { Result } from "../../findings/result.ts";

// DESIGN.md §5.7: the pedantic persona also reports smells such as workflow-wide write-all
export const ZIZMOR_FLAGS = [
  "--offline",
  "--no-config",
  "--no-ignores",
  "--collect=all",
  "--persona=pedantic",
  "--format=json-v1",
] as const;

// zizmor echoes the root it was given in its paths, so arguments and readers share this one form
export function scanRootOf(raw: string, platform: NodeJS.Platform): Result<string> {
  const path = platform === "win32" ? win32 : posix;
  if (raw.includes("\0") || !path.isAbsolute(raw)) {
    return { ok: false, error: "the scan root isn't an absolute path" };
  }
  return { ok: true, value: path.resolve(raw) };
}

// DESIGN.md §5.1 and §5.7: fixed flags, then patchit's own root, never text from the repository
export function zizmorArgs(scanRoot: string): readonly string[] {
  return [...ZIZMOR_FLAGS, scanRoot];
}
