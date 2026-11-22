import type { Tier } from "@patchit/core/api/common";
import { cn } from "cn";
import { barTone, growClass } from "@/components/tier-tone";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { lineWord, type Segment, segmentText, stripLabel, tierName } from "@/lib/triage";

// Open findings per tier as one segmented strip; a segment filters the list to its tier
export function TriageLine({
  segments,
  active,
  onPick,
  className,
}: {
  segments: readonly Segment[];
  active: Tier | null;
  onPick: (tier: Tier | null) => void;
  className?: string;
}) {
  if (segments.length === 0) return null;
  return (
    <fieldset className={cn("m-0 flex min-w-0 gap-[3px] border-0 p-0", className)}>
      <legend className="sr-only">Filter by rank tier</legend>
      {segments.map((s, i) => {
        const on = active === s.tier;
        return (
          <button
            key={s.tier}
            type="button"
            aria-pressed={on}
            aria-label={`Show only ${s.tier === "leaked_secret" ? lineWord(s.tier, s.count) : tierName[s.tier]}, ${s.count}`}
            onClick={() => onPick(on ? null : s.tier)}
            className={cn(
              "group/seg grid min-h-11 basis-0 cursor-pointer content-start gap-[7px] rounded-[3px] text-left outline-offset-4 outline-foreground focus-visible:outline-2 md:min-h-0",
              growClass[s.grow],
              active !== null && !on && "opacity-40 hover:opacity-70",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "block h-2.5 rounded-[2px]",
                barTone[s.tier],
                i === 0 && "rounded-l-full",
                i === segments.length - 1 && "rounded-r-full",
              )}
            />
            <span
              aria-hidden
              className="flex items-baseline gap-1.5 pr-3 whitespace-nowrap text-foreground/75"
            >
              <b className="font-display text-xl leading-none font-[750] font-stretch-[75%] text-foreground">
                {s.count}
              </b>
              <span className={cn("max-md:hidden", on && "font-medium text-foreground")}>
                {lineWord(s.tier, s.count)}
              </span>
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

// The same line, small and read-only, for a list row; its label and tooltip give the counts
export function TriageStrip({
  segments,
  className,
}: {
  segments: readonly Segment[];
  className?: string;
}) {
  if (segments.length === 0) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={stripLabel(segments)}
            className={cn("flex h-1.5 min-w-0 gap-0.5", className)}
          />
        }
      >
        {segments.map((s, i) => (
          <span
            key={s.tier}
            className={cn(
              "basis-0 rounded-[1px]",
              barTone[s.tier],
              growClass[s.grow],
              i === 0 && "rounded-l-full",
              i === segments.length - 1 && "rounded-r-full",
            )}
          />
        ))}
      </TooltipTrigger>
      <TooltipContent className="flex-col items-start gap-0.5">
        {segments.map((s) => (
          <span key={s.tier} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rounded-[2px]", barTone[s.tier])} />
            {segmentText(s)}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
