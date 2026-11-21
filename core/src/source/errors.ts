import type { PathRefusal } from "./paths/rules.ts";

export type CapName = "entries" | "total_bytes";

export type UnsafeProblem = PathRefusal | "outside_top_folder" | "name_mismatch" | "escapes_root";

export type LocalPathProblem =
  | "not_absolute"
  | "not_found"
  | "not_folder"
  | "not_readable"
  | "outside_roots"
  | "network_path";

// Messages never quote a repository path: it is attacker-controlled text
export type SourceError =
  | { code: "unsafe_archive"; problem: UnsafeProblem; message: string }
  | { code: "bad_archive"; message: string }
  | { code: "too_large"; cap: CapName; message: string }
  | { code: "read_failed"; message: string }
  | { code: "write_failed"; message: string }
  | { code: "invalid_path"; problem: LocalPathProblem; message: string };

const UNSAFE_WORDS: Record<UnsafeProblem, string> = {
  empty: "an empty name",
  invalid_unicode: "a name that isn't valid Unicode",
  control_char: "a control character",
  backslash: "a backslash",
  absolute: "an absolute path",
  drive_letter: "a drive letter",
  empty_segment: "an empty folder name",
  dot_segment: "a '.' or '..' segment",
  outside_top_folder: "an entry outside GitHub's top folder",
  name_mismatch: "an entry with two different names",
  escapes_root: "a path outside the temp folder",
};

export function unsafePathWords(problem: UnsafeProblem): string {
  return UNSAFE_WORDS[problem];
}

export function unsafeArchive(problem: UnsafeProblem): SourceError {
  return {
    code: "unsafe_archive",
    problem,
    message: `The archive has an unsafe path (${unsafePathWords(problem)}), so nothing was scanned.`,
  };
}

export function badArchive(): SourceError {
  return { code: "bad_archive", message: "GitHub's archive couldn't be read. Try the scan again." };
}

export function readFailed(): SourceError {
  return {
    code: "read_failed",
    message: "The download stopped before the end. Try the scan again.",
  };
}

export function tooLarge(cap: CapName, limit: number): SourceError {
  const what = cap === "entries" ? `${limit.toLocaleString("en-GB")} files` : formatBytes(limit);
  return {
    code: "too_large",
    cap,
    message: `The code is too large to scan: more than ${what} (cap: ${cap}).`,
  };
}

export type StageTooLarge = Extract<SourceError, { code: "too_large" }>;

// DESIGN.md §6.3: a local folder's staged copy that crosses a cap fails the Betterleaks lane only
export function stageTooLarge(cap: CapName, limit: number): StageTooLarge {
  const what = cap === "entries" ? `${limit.toLocaleString("en-GB")} files` : formatBytes(limit);
  return {
    code: "too_large",
    cap,
    message: `Betterleaks scans a copy of this folder without its root ignore file, and the folder is too large to copy: more than ${what} (cap: ${cap}).`,
  };
}

export function writeFailed(error: unknown): SourceError {
  const code = errnoCode(error) ?? "unknown error";
  return {
    code: "write_failed",
    message: `Couldn't write the copy to the temp folder (${code}). Check there's free disk space.`,
  };
}

export function errnoCode(error: unknown): string | null {
  if (!(error instanceof Error) || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

function formatBytes(bytes: number): string {
  const units = ["bytes", "KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${Number(value.toFixed(1))} ${units[unit]}`;
}
