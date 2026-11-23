import type { FindingView } from "@patchit/core/api/findings";
import { percent, percentile } from "@patchit/core/findings/format";
import { formatDate } from "@/lib/format";
import { gaugePosition } from "@/lib/triage";

// The EPSS score on a rail with the 5% line in the middle (DESIGN.md §3.5); SVG lengths in
// percent place the dot without an inline style, which the CSP refuses
export function EpssGauge({ epss }: { epss: NonNullable<FindingView["epss"]> }) {
  const score = percent(epss.probability);
  const rank = percentile(epss.percentile);
  return (
    <div className="grid gap-1">
      <p>
        <span className="font-medium">{score}</span>, {rank}
        <span className="text-muted-foreground"> (scores of {formatDate(epss.scoreDate)})</span>
      </p>
      <div className="px-1.5">
        <svg
          role="img"
          aria-label={`EPSS ${score}, ${rank}. The likely-exploited line is 5%.`}
          className="block h-[22px] w-full overflow-visible"
        >
          <rect x="0" y="9" width="100%" height="4" rx="2" className="fill-foreground/15" />
          <rect x="50%" y="9" width="50%" height="4" rx="2" className="fill-tier-epss/40" />
          <line
            x1="50%"
            x2="50%"
            y1="3"
            y2="19"
            strokeWidth="2"
            strokeLinecap="round"
            className="stroke-foreground"
          />
          <circle
            cx={`${gaugePosition(epss.probability)}%`}
            cy="11"
            r="6"
            strokeWidth="2"
            className="fill-tier-epss stroke-background"
          />
        </svg>
      </div>
      <div aria-hidden className="relative flex justify-between text-[11px] text-muted-foreground">
        <span>0.1%</span>
        <span className="absolute left-1/2 -translate-x-1/2">5% line</span>
        <span>100%</span>
      </div>
    </div>
  );
}
