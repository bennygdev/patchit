import type { Tier } from "@patchit/core/api/common";
import { cn } from "cn";
import { TierGlyph } from "@/components/tier-glyph";
import { stubTone } from "@/components/tier-tone";
import { stubWord, tierName } from "@/lib/triage";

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
  size?: "tag" | "sheet";
  muted?: boolean;
  className?: string;
}) {
  const word = stubWord(tier, epss);
  const spoken = word.startsWith("EPSS") ? `${tierName[tier]}, ${word}` : tierName[tier];
  return (
    <div
      className={cn(
        "grid content-center justify-items-center gap-[5px] text-center",
        stubTone[tier],
        size === "tag" ? "rounded-l-[9px] py-3" : "py-[18px]",
        muted && "opacity-70 saturate-[.35]",
        className,
      )}
    >
      {rank !== null && (
        <span
          className={cn(
            "font-display leading-[0.9] font-extrabold font-stretch-[62%] tracking-[-0.02em] tabular-nums",
            size === "sheet" ? "text-[46px]" : "text-[28px] md:text-[34px]",
          )}
        >
          <span className="sr-only">Rank </span>
          {rank}
        </span>
      )}
      <TierGlyph tier={tier} className="size-[15px]" />
      <span
        aria-hidden
        className={cn("px-1 text-[11px] font-medium opacity-90", size === "tag" && "max-md:hidden")}
      >
        {word}
      </span>
      <span className="sr-only">{spoken}</span>
    </div>
  );
}
