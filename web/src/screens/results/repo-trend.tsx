import { useId } from "react";
import { useStats } from "@/api/queries";
import { Failure, Section } from "@/components/bits";
import { plural } from "@/lib/format";
import { StatsChart } from "@/screens/results/stats-chart";

function medianText(days: number | null, count: number): string {
  if (days === null) return "Median time to fix: nothing fixed yet.";
  const value = days < 1 ? "under a day" : plural(Math.round(days * 10) / 10, "day");
  return `Median time to fix: ${value}, over ${plural(count, "fixed finding")}.`;
}

// One repository's local statistics (DESIGN.md §12.7); a single scan has no trend to show
export function RepoTrend({ repoId }: { repoId: string }) {
  const stats = useStats(repoId);
  const headingId = useId();
  if (stats.isPending) return null;
  if (stats.isError) {
    return (
      <Section title="Open findings per scan">
        <Failure failure={stats.error.failure} />
      </Section>
    );
  }
  const { points, timeToFix } = stats.data;
  if (points.length < 2) return null;
  return (
    <Section title="Open findings per scan" headingId={headingId}>
      <div className="flex flex-col gap-3">
        <StatsChart stats={stats.data} labelledBy={headingId} />
        <p className="text-xs text-muted-foreground">
          {medianText(timeToFix.medianDays, timeToFix.count)}
        </p>
      </div>
    </Section>
  );
}
