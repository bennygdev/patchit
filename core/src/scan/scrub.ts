import { homedir } from "node:os";
import { clip } from "../findings/format.ts";
import { scrub } from "../github/scrub.ts";
import { cleanLine } from "../prompts/clean.ts";
import { stripControl } from "../scanners/run/output.ts";

export type NamedFolder = { readonly path: string; readonly label: string };

export type ScrubContext = {
  readonly folders: readonly NamedFolder[];
  readonly secrets: readonly string[];
};

// A space stays inside a path while the next word goes on with a slash (C:\Program Files\x)
const SEGMENT = String.raw`(?:[^\s"'<>|]| (?=[^\s"'<>|]*[\\/]))`;
const DRIVE_PATH = new RegExp(String.raw`\b[A-Za-z]:[\\/]${SEGMENT}*`, "g");
const UNC_PATH = new RegExp(String.raw`\\\\${SEGMENT}+`, "g");
const POSIX_PATH = /(?<=^|[\s"'(=[,])\/[^\s"'<>()[\],;]+/g;
const HOME_PATH = /(?<=^|[\s"'(=[,])~[\\/][^\s"'<>()[\],;]*/g;
const FILE_URL = /\bfile:\/{2,}[^\s"'<>]*/gi;
const LONG_TOKEN = /[A-Za-z0-9+/_=-]{32,}/g;
const MIN_FOLDER = 3;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Both slash styles and any case, as a Windows path can come back either way
function folderPattern(folder: string): RegExp {
  const trimmed = folder.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]+/).map(escapeRegExp);
  // It ends at a separator, so /srv/repo never takes the start of /srv/repository
  const tail = String.raw`(?:[\\/]${SEGMENT}*)?(?![^\s"'<>|])`;
  return new RegExp(`${parts.join("[\\\\/]+")}${tail}`, "gi");
}

export function scrubContext(folders: readonly NamedFolder[], secrets: readonly string[]) {
  const home = homedir();
  const all = [...folders, ...(home.length >= MIN_FOLDER ? [{ path: home, label: "~" }] : [])];
  const sorted = all.filter((f) => f.path.length >= MIN_FOLDER);
  sorted.sort((a, b) => b.path.length - a.path.length);
  return { folders: sorted, secrets } satisfies ScrubContext;
}

// Lane messages, reasons and notes are stored and exported, so no path or secret stays in them
export function scrubMessage(text: string, ctx: ScrubContext, max: number): string {
  let out = cleanLine(stripControl(text));
  out = scrub(out, ctx.secrets);
  for (const folder of ctx.folders) out = out.replace(folderPattern(folder.path), folder.label);
  out = out
    .replace(FILE_URL, "[path]")
    .replace(UNC_PATH, "[path]")
    .replace(DRIVE_PATH, "[path]")
    .replace(POSIX_PATH, "[path]")
    .replace(HOME_PATH, "[path]")
    .replace(LONG_TOKEN, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return clip(out === "" ? "No details." : out, max);
}
