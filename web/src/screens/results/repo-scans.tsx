import type { Baseline } from "@patchit/core/api/common";
import type { ScanSummary } from "@patchit/core/api/scans";
import { useMemo, useState } from "react";
import { useSetBaseline } from "@/api/mutations-results";
import { useRepoScans } from "@/api/queries";
import { Failure, Section } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { firstScanIds } from "@/lib/new-since";
import { RepoTrend } from "@/screens/results/repo-trend";
import { ScanRows } from "@/screens/results/scan-list";

const SHOWN = 5;

// The baseline before a move, so the note's Undo can put it back
type Moved = { from: string; to: ScanSummary };

// A repository's scans, any finished one can become the baseline (DESIGN.md §3.8), then its trend
export function RepoScans({ repoId, baseline }: { repoId: string; baseline: Baseline | null }) {
  const scans = useRepoScans(repoId);
  const setBaseline = useSetBaseline();
  const [all, setAll] = useState(false);
  const [moved, setMoved] = useState<Moved | null>(null);
  const firstIds = useMemo(() => firstScanIds(scans.data?.scans ?? []), [scans.data]);

  const countFrom = (scan: ScanSummary) => {
    const from = baseline?.scanId;
    setBaseline.mutate(
      { repoId, scanId: scan.id },
      { onSuccess: () => setMoved(from ? { from, to: scan } : null) },
    );
  };
  const undo = (m: Moved) =>
    setBaseline.mutate({ repoId, scanId: m.from }, { onSuccess: () => setMoved(null) });

  return (
    <div className="flex flex-col gap-8">
      <Section
        title="Scans of this repository"
        description={`The Filter menu's "New since" counts from the baseline: the first scan until you pick another.`}
      >
        {scans.isPending && <LineSkeleton what="scans" />}
        {scans.isError && (
          <QueryFailure
            failure={scans.error.failure}
            what="scans"
            onRetry={() => scans.refetch()}
          />
        )}
        <p aria-live="polite" className={moved ? "mb-3 text-sm" : undefined}>
          {moved && (
            <>
              New now counts from {formatDateTime(moved.to.startedAt)}.{" "}
              <Button
                variant="link"
                className="h-auto p-0"
                disabled={setBaseline.isPending}
                onClick={() => undo(moved)}
              >
                Undo
              </Button>
            </>
          )}
        </p>
        {scans.data && (
          <div className="flex flex-col gap-2">
            <ScanRows
              scans={all ? scans.data.scans : scans.data.scans.slice(0, SHOWN)}
              firstIds={firstIds}
              showLabel={false}
              extra={(scan) =>
                scan.id === baseline?.scanId ? (
                  <Badge variant="outline">Baseline</Badge>
                ) : scan.status === "done" ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={setBaseline.isPending}
                    onClick={() => countFrom(scan)}
                  >
                    Count new from here
                  </Button>
                ) : null
              }
            />
            {!all && scans.data.scans.length > SHOWN && (
              <Button variant="link" className="self-start px-0" onClick={() => setAll(true)}>
                Show all {scans.data.scans.length} scans
              </Button>
            )}
            {setBaseline.error && <Failure failure={setBaseline.error.failure} />}
          </div>
        )}
      </Section>
      <RepoTrend repoId={repoId} />
    </div>
  );
}
