import type { Tier } from "@patchit/core/api/common";
import { cn } from "cn";
import { TierGlyph } from "@/components/tier-glyph";
import { stubTone } from "@/components/tier-tone";
import { stubWord, tierName } from "@/lib/triage";

const RANK_SIZE = {
  tag: "text-[28px] md:text-[34px]",
  compact: "text-[20px] md:text-[23px]",
  sheet: "text-[46px]",
} as const;

// A finding's rank stub: the condensed rank numeral, the tier's glyph and its word, solid colour
export function TriageStub({
  tier,
  rank,
  epss,
  size = "tag",
  muted = false,
  className,
}: {
  tier: Tier;
  rank: number | null;
  epss: number | null;
  size?: "tag" | "compact" | "sheet";
  muted?: boolean;
  className?: string;
}) {
  const word = stubWord(tier, epss);
  const spoken = word.startsWith("EPSS") ? `${tierName[tier]}, ${word}` : tierName[tier];
  const compact = size === "compact";
  const wordClass = cn(
    "text-[11px] font-medium opacity-90",
    compact ? "text-[10.5px] leading-none" : "px-1",
    size !== "sheet" && "max-md:hidden",
  );
  return (
    <div
      className={cn(
        "grid content-center justify-items-center text-center",
        stubTone[tier],
        size === "sheet" ? "py-[18px]" : "rounded-l-[9px]",
        size === "tag" && "py-3",
        compact ? "gap-[3px] py-2" : "gap-[5px]",
        muted && "opacity-70 saturate-[.35]",
        className,
      )}
    >
      {rank !== null && (
        <span
          className={cn(
            "font-display leading-[0.9] font-extrabold font-stretch-[62%] tracking-[-0.02em] tabular-nums",
            RANK_SIZE[size],
          )}
        >
          <span className="sr-only">Rank </span>
          {rank}
        </span>
      )}
      {/* A compact stub sets its glyph and word side by side, to save a line */}
      {compact ? (
        <span className="flex items-center gap-1">
          <TierGlyph tier={tier} className="size-3" />
          <span aria-hidden className={wordClass}>
            {word}
          </span>
        </span>
      ) : (
        <>
          <TierGlyph tier={tier} className="size-[15px]" />
          <span aria-hidden className={wordClass}>
            {word}
          </span>
        </>
      )}
      <span className="sr-only">{spoken}</span>
    </div>
  );
}
