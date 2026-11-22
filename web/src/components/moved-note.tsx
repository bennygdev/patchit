import type { Tier } from "@patchit/core/api/common";
import type { FindingView } from "@patchit/core/api/findings";
import { cn } from "cn";
import { textTone } from "@/components/tier-tone";
import { movedNote } from "@/lib/triage";

// A rank change (DESIGN.md §3.6): a small up or down triangle in the tier's colour, and the note
export function MovedNote({
  change,
  tier,
  className,
}: {
  change: NonNullable<FindingView["rankChange"]>;
  tier: Tier;
  className?: string;
}) {
  const moved = movedNote(change);
  return (
    <p className={cn("flex items-center gap-[5px] text-[12.5px] text-foreground/75", className)}>
      <svg
        viewBox="0 0 12 12"
        className={cn(
          "size-3 shrink-0",
          textTone[tier],
          moved.direction === "down" && "rotate-180",
        )}
        aria-hidden
        focusable="false"
      >
        <path d="M6 2 10 7H2z" fill="currentColor" />
      </svg>
      {moved.text}
    </p>
  );
}
