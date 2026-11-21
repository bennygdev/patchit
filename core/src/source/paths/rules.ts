export type PathRefusal =
  | "empty"
  | "invalid_unicode"
  | "control_char"
  | "backslash"
  | "absolute"
  | "drive_letter"
  | "empty_segment"
  | "dot_segment";

export type PathSkipReason = "reserved_name" | "too_long";

export type PathLimits = { maxDepth: number; maxPathBytes: number };

export type PathCheck =
  | { kind: "ok"; path: string; segments: string[] }
  | { kind: "skip"; reason: PathSkipReason; path: string; segments: string[] }
  | { kind: "refuse"; refusal: PathRefusal };

// NTFS allows 255 UTF-16 units per name and ext4 255 bytes; 255 UTF-8 bytes fits both
export const MAX_SEGMENT_BYTES = 255;

const NO_LIMITS: PathLimits = { maxDepth: Infinity, maxPathBytes: Infinity };
const CONTROL = /\p{Cc}/u;
const DRIVE_LETTER = /^[A-Za-z]:/;
const WINDOWS_CHARS = /[<>:"|?*]/;
const RESERVED = /^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])$/i;

// DESIGN.md §6.4: a refused path aborts the whole source
export function refusalOf(path: string): PathRefusal | null {
  if (path === "") return "empty";
  if (!path.isWellFormed()) return "invalid_unicode";
  if (CONTROL.test(path)) return "control_char";
  if (path.includes("\\")) return "backslash";
  if (path.startsWith("/")) return "absolute";
  if (DRIVE_LETTER.test(path)) return "drive_letter";
  for (const segment of path.split("/")) {
    if (segment === "") return "empty_segment";
    if (segment === "." || segment === "..") return "dot_segment";
  }
  return null;
}

export function checkPath(raw: string, limits: PathLimits = NO_LIMITS): PathCheck {
  // Checked after NFC, so the name that is checked is the name that is written
  const path = raw.normalize("NFC");
  const refusal = refusalOf(path);
  if (refusal !== null) return { kind: "refuse", refusal };
  const segments = path.split("/");
  if (
    segments.length > limits.maxDepth ||
    utf8Length(path) > limits.maxPathBytes ||
    segments.some((segment) => utf8Length(segment) > MAX_SEGMENT_BYTES)
  ) {
    return { kind: "skip", reason: "too_long", path, segments };
  }
  if (segments.some(isWindowsUnsafe))
    return { kind: "skip", reason: "reserved_name", path, segments };
  return { kind: "ok", path, segments };
}

// DESIGN.md §6.4: names Windows can't create are skipped on every platform, so results match
export function isWindowsUnsafe(segment: string): boolean {
  if (WINDOWS_CHARS.test(segment) || segment.endsWith(".") || segment.endsWith(" ")) return true;
  const base = (segment.split(".", 1)[0] ?? "").replace(/ +$/, "");
  return RESERVED.test(base);
}

// Upper then lower folds σ/ς and ı/i together, as NTFS's upcase table does
export function foldCase(path: string): string {
  return path.toUpperCase().toLowerCase().normalize("NFC");
}

export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}
