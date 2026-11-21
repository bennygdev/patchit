import { posix, win32 } from "node:path";
import { repoPath } from "../../api/common.ts";
import { isScanPath } from "../../findings/fingerprint.ts";
import { isUnder } from "../../source/paths/contain.ts";

export type TreePath = { readonly path: string; readonly diskPath: string };

const finding = (path: string): string | null => {
  const nfc = path.normalize("NFC");
  return isScanPath(nfc) && repoPath.safeParse(nfc).success ? nfc : null;
};

// dir mode reports absolute paths, with forward slashes on Windows too (DESIGN.md §3.1, §8)
export function treePath(file: string, target: string, platform: NodeJS.Platform): TreePath | null {
  const api = platform === "win32" ? win32 : posix;
  if (file === "" || file.includes("\0") || !api.isAbsolute(file)) return null;
  const diskPath = api.resolve(file);
  if (!isUnder(target, diskPath, api)) return null;
  const relative = api.relative(api.resolve(target), diskPath).split(api.sep).join("/");
  const path = finding(relative);
  return path === null ? null : { path, diskPath };
}

export function historyPath(file: string): string | null {
  return finding(file);
}
