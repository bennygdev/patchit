import type { SkipReason } from "@patchit/core/api/common";
import type { PathRefusal } from "@patchit/core/source/paths/rules";
import { plural } from "@/lib/format";

export const skipText: Record<SkipReason, string> = {
  default_skip: "Skipped by default",
  too_large: "Over 20 MB",
  reserved_name: "A name Windows can't use",
  too_long: "Path or name too long",
  case_clash: "Same name as another file, apart from case",
  symlink: "Symbolic link",
  hardlink: "Hard link",
  device: "Not a regular file",
};

const ODD_CHARACTER = "Name has a character patchit won't accept";

export const refusalText: Record<PathRefusal, string> = {
  empty: "No name",
  invalid_unicode: ODD_CHARACTER,
  control_char: ODD_CHARACTER,
  backslash: ODD_CHARACTER,
  absolute: "Starts with /",
  drive_letter: ODD_CHARACTER,
  empty_segment: "Has an empty folder name",
  dot_segment: "Has a . or .. folder",
};

type Line = { path: string; text: string };

// A short list of paths with their reasons; longer lists fold away behind a count
export function PathList({ lines, total }: { lines: Line[]; total: number }) {
  if (lines.length === 0) return null;
  // Two refused names can read the same once control characters are replaced
  const seen = new Map<string, number>();
  const keyed = lines.map((line) => {
    const base = `${line.path}:${line.text}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...line, key: `${base}:${n}` };
  });
  const list = (
    <ul className="mt-1 flex flex-col gap-1">
      {keyed.map((line) => (
        <li key={line.key} className="flex flex-wrap gap-x-2 text-xs">
          <span className="font-mono break-all">{line.path}</span>
          <span className="text-muted-foreground">{line.text}</span>
        </li>
      ))}
      {total > lines.length && (
        <li className="text-xs text-muted-foreground">
          and {(total - lines.length).toLocaleString("en-GB")} more
        </li>
      )}
    </ul>
  );
  if (total <= 5) return list;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        Show {plural(total, "path")}
      </summary>
      {list}
    </details>
  );
}

// The skip-list folders, named once each with the number of files left unread
export function SkippedFolders({ folders }: { folders: { path: string; files: number }[] }) {
  if (folders.length === 0) return null;
  const shown = folders.slice(0, 20);
  return (
    <p className="text-xs text-muted-foreground">
      Not read:{" "}
      {shown.map((f, i) => (
        <span key={f.path}>
          {i > 0 && ", "}
          <span className="font-mono text-foreground">{f.path}</span> ({plural(f.files, "file")})
        </span>
      ))}
      {folders.length > shown.length && `, and ${folders.length - shown.length} more`}
    </p>
  );
}
