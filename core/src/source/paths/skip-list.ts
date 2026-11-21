// DESIGN.md §6.4: whole folder names at any depth; local folders and uploads, never tarballs
export const DEFAULT_SKIP_LIST = [
  "node_modules",
  ".git",
  "target",
  "dist",
  "build",
  "vendor",
  ".venv",
] as const;

const SKIPPED = new Set<string>(DEFAULT_SKIP_LIST);

export function isSkippedFolderName(name: string): boolean {
  return SKIPPED.has(name);
}

export function inSkippedFolder(segments: readonly string[], isDir: boolean): boolean {
  const folders = isDir ? segments.length : segments.length - 1;
  return segments.slice(0, folders).some(isSkippedFolderName);
}
