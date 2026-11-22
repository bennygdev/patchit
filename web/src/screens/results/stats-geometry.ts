export type Box = { width: number; height: number; left: number; right: number; top: number };
export type Plotted = { x: number; y: number; value: number; at: string };
export type Plot = { points: Plotted[]; max: number; baseline: number; line: string; area: string };

// The smallest 1, 2 or 5 times a power of ten that holds n, so the axis ends on a clean number
export function niceMax(n: number): number {
  if (n <= 1) return 1;
  let scale = 1;
  for (;;) {
    for (const step of [1, 2, 5]) if (step * scale >= n) return step * scale;
    scale *= 10;
  }
}

const round = (n: number) => Math.round(n * 10) / 10;

// Time runs along x, so scans days apart sit days apart; one scan sits in the middle
export function plot(series: { at: string; value: number }[], box: Box): Plot {
  const x0 = box.left;
  const x1 = Math.max(box.left, box.width - box.right);
  const baseline = box.height;
  const times = series.map((p) => new Date(p.at).getTime());
  const first = Math.min(...times);
  const span = Math.max(...times) - first;
  const max = niceMax(Math.max(0, ...series.map((p) => p.value)));
  const points = series.map((p, i) => ({
    x: round(span > 0 ? x0 + (((times[i] ?? first) - first) / span) * (x1 - x0) : (x0 + x1) / 2),
    y: round(baseline - (p.value / max) * (baseline - box.top)),
    value: p.value,
    at: p.at,
  }));
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
  const head = points[0];
  const tail = points[points.length - 1];
  const area =
    head && tail && points.length > 1
      ? `${line} L${tail.x} ${baseline} L${head.x} ${baseline} Z`
      : "";
  return { points, max, baseline, line, area };
}

export function nearest(points: Plotted[], x: number): number {
  let best = 0;
  points.forEach((p, i) => {
    const current = points[best];
    if (current && Math.abs(p.x - x) < Math.abs(current.x - x)) best = i;
  });
  return best;
}
