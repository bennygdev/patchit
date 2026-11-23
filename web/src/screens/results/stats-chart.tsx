import type { StatsResponse } from "@patchit/core/api/stats";
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { formatDate, formatDateTime, formatTime, plural } from "@/lib/format";
import { nearest, plot } from "@/screens/results/stats-geometry";

const TOP = 8;
const PLOT = 64;
const AXIS = 18;
const LEFT = 28;
const RIGHT = 8;

type Point = StatsResponse["points"][number];

const TIERS: [keyof Point["open"], string][] = [
  ["malicious", "Malicious"],
  ["kev", "Known exploited"],
  ["leaked_secret", "Leaked secrets"],
  ["likely_exploited", "Likely exploited"],
  ["other", "Other"],
];

function useWidth(ref: RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function readout(p: Point): string {
  const parts = TIERS.filter(([tier]) => p.open[tier] > 0).map(([tier, label]) =>
    tier === "leaked_secret"
      ? plural(p.open[tier], "leaked secret")
      : `${p.open[tier]} ${label.toLowerCase()}`,
  );
  return `${formatDateTime(p.at)}: ${p.open.total} open${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

function StatsTable({ points }: { points: Point[] }) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer py-3 text-muted-foreground md:py-0">Show as table</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-normal">Scan</th>
              <th className="py-1 pr-3 font-normal">Open</th>
              {TIERS.map(([tier, label]) => (
                <th key={tier} className="py-1 pr-3 font-normal">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.scanId} className="border-t">
                <td className="py-1 pr-3 whitespace-nowrap">{formatDateTime(p.at)}</td>
                <td className="py-1 pr-3">{p.open.total}</td>
                {TIERS.map(([tier]) => (
                  <td key={tier} className="py-1 pr-3">
                    {p.open[tier]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// One series, open findings per scan: a 2px line in the accent, a crosshair and a table twin
export function StatsChart({ stats, labelledBy }: { stats: StatsResponse; labelledBy: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const [active, setActive] = useState<number | null>(null);
  const { points } = stats;
  const last = points.length - 1;
  const chart = plot(
    points.map((p) => ({ at: p.at, value: p.open.total })),
    {
      width: Math.max(width, LEFT + RIGHT + 40),
      height: TOP + PLOT,
      left: LEFT,
      right: RIGHT,
      top: TOP,
    },
  );
  const shown = active ?? last;
  const point = points[shown];
  const mark = chart.points[shown];
  const first = points[0];
  const end = points[last];
  // Scans all on one day are told apart by time on the axis
  const oneDay = first && end && formatDate(first.at) === formatDate(end.at) && last > 0;
  const tick = (at: string) => (oneDay ? formatTime(at) : formatDate(at));

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setActive(nearest(chart.points, x));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (step) setActive(Math.min(last, Math.max(0, shown + step)));
    else return;
    e.preventDefault();
  };

  // Named once, by the card's heading; the slider only says how to use it
  return (
    <figure aria-labelledby={labelledBy} className="flex flex-col gap-1.5">
      <p className="text-xs font-medium tabular-nums" aria-live="polite">
        {point ? readout(point) : ""}
      </p>
      <div
        ref={ref}
        role="slider"
        aria-label="Pick a scan with the arrow keys"
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={shown + 1}
        aria-valuetext={point ? readout(point) : undefined}
        tabIndex={0}
        className="w-full touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        {width > 0 && (
          <svg width={width} height={TOP + PLOT + AXIS} aria-hidden className="block">
            <line x1={LEFT} x2={width - RIGHT} y1={TOP} y2={TOP} className="stroke-border" />
            <line
              x1={LEFT}
              x2={width - RIGHT}
              y1={chart.baseline}
              y2={chart.baseline}
              className="stroke-border"
            />
            <g className="fill-muted-foreground text-[10px] tabular-nums">
              <text x={LEFT - 6} y={TOP + 3} textAnchor="end">
                {chart.max}
              </text>
              <text x={LEFT - 6} y={chart.baseline + 3} textAnchor="end">
                0
              </text>
              {first && (
                <text x={LEFT} y={TOP + PLOT + AXIS - 4} textAnchor={last > 0 ? "start" : "middle"}>
                  {last > 0 ? tick(first.at) : ""}
                </text>
              )}
              {end && (
                <text
                  x={last > 0 ? width - RIGHT : (chart.points[0]?.x ?? LEFT)}
                  y={TOP + PLOT + AXIS - 4}
                  textAnchor={last > 0 ? "end" : "middle"}
                >
                  {tick(end.at)}
                </text>
              )}
            </g>
            {chart.area && <path d={chart.area} className="fill-primary/10" />}
            <path
              d={chart.line}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className="stroke-primary"
            />
            {mark && (
              <g>
                {active !== null && (
                  <line
                    x1={mark.x}
                    x2={mark.x}
                    y1={TOP}
                    y2={chart.baseline}
                    className="stroke-muted-foreground/50"
                  />
                )}
                <circle
                  cx={mark.x}
                  cy={mark.y}
                  r={4}
                  strokeWidth={2}
                  className="fill-primary stroke-card"
                />
              </g>
            )}
          </svg>
        )}
      </div>
      <StatsTable points={points} />
    </figure>
  );
}
