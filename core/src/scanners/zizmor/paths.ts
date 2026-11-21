import { isScanPath } from "../../findings/fingerprint.ts";

const WIN_VERBATIM = "\\\\?\\";

// zizmor prints the root it was given, then the path; anything else is null (DESIGN.md §8)
export function toScanPath(
  printed: string,
  scanRoot: string,
  platform: NodeJS.Platform,
): string | null {
  const windows = platform === "win32";
  const full = windows && printed.startsWith(WIN_VERBATIM) ? printed.slice(4) : printed;
  const separators = windows ? ["\\", "/"] : ["/"];
  const root = separators.some((s) => scanRoot.endsWith(s)) ? scanRoot.slice(0, -1) : scanRoot;
  if (!full.startsWith(root) || !separators.includes(full.charAt(root.length))) return null;
  const rest = full.slice(root.length + 1);
  const parts = windows ? rest.split(/[\\/]/) : rest.split("/");
  const path = parts.join("/").normalize("NFC");
  return isScanPath(path) ? path : null;
}
