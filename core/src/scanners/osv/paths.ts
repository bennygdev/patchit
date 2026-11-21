import { posix, win32 } from "node:path";
import { isScanPath } from "../../findings/fingerprint.ts";

export type DropReason = "not_absolute" | "outside_root" | "control_character" | "not_a_scan_path";

export type ScanPath = { ok: true; path: string } | { ok: false; reason: DropReason };

export const DROP_NOTES: Readonly<Record<DropReason, string>> = {
  not_absolute: "the path wasn't absolute",
  outside_root: "the path is outside the scan root",
  control_character: "the path has a control character",
  not_a_scan_path: "the path can't be written as a relative POSIX path",
};

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

// DESIGN.md §3.1, §5.5: relative, POSIX and NFC; NFD is normalised, anything else dropped
export function scanPathOf(
  reported: string,
  scanRoot: string,
  platform: NodeJS.Platform,
): ScanPath {
  if (hasControl(reported)) return { ok: false, reason: "control_character" };
  const flavour = platform === "win32" ? win32 : posix;
  if (!flavour.isAbsolute(reported)) return { ok: false, reason: "not_absolute" };
  const relative = flavour.relative(scanRoot, flavour.resolve(reported));
  if (relative === "" || relative === ".." || relative.startsWith(`..${flavour.sep}`)) {
    return { ok: false, reason: "outside_root" };
  }
  if (flavour.isAbsolute(relative)) return { ok: false, reason: "outside_root" };
  const path = (platform === "win32" ? relative.replaceAll("\\", "/") : relative).normalize("NFC");
  return isScanPath(path) ? { ok: true, path } : { ok: false, reason: "not_a_scan_path" };
}
