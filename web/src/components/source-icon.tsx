import type { SourceKind } from "@patchit/core/api/common";
import { cn } from "cn";

export const sourceText: Record<SourceKind, string> = {
  github: "From GitHub",
  local: "Local folder",
  upload: "Uploaded folder",
};

const FOLDER =
  "M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z";
const GITHUB =
  "M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z";

function Mark({ kind }: { kind: SourceKind }) {
  if (kind === "github") {
    return (
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden focusable="false">
        <path d={GITHUB} fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden focusable="false">
      <path
        d={kind === "upload" ? `${FOLDER}M12 17v-6M9.5 13.5 12 11l2.5 2.5` : FOLDER}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Where a repository comes from: the GitHub mark, a folder, or a folder with an up arrow
export function SourceIcon({ kind, className }: { kind: SourceKind; className?: string }) {
  return (
    <span
      role="img"
      aria-label={sourceText[kind]}
      title={sourceText[kind]}
      className={cn(
        "grid size-[38px] shrink-0 place-items-center rounded-[9px] border bg-sidebar text-foreground",
        className,
      )}
    >
      <Mark kind={kind} />
    </span>
  );
}
