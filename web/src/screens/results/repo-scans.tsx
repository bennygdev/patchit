import type { Baseline } from "@patchit/core/api/common";
import { useState } from "react";
import { useSetBaseline } from "@/api/mutations-results";
import { useRepoScans } from "@/api/queries";
import { Failure, Section } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScanRows } from "@/screens/results/scan-list";

const SHOWN = 5;

// One repository's scans, where any finished scan can become the baseline (DESIGN.md §3.8)
export function RepoScans({ repoId, baseline }: { repoId: string; baseline: Baseline | null }) {
  const scans = useRepoScans(repoId);
  const setBaseline = useSetBaseline();
  const [all, setAll] = useState(false);

  return (
    <Section
      title="Scans of this repository"
      description={`"New since the baseline" counts from the baseline scan. It's the first scan until you pick another.`}
    >
      {scans.isPending && <LineSkeleton what="scans" />}
      {scans.isError && (
        <QueryFailure failure={scans.error.failure} what="scans" onRetry={() => scans.refetch()} />
      )}
      {scans.data && (
        <div className="flex flex-col gap-2">
          <ScanRows
            scans={all ? scans.data.scans : scans.data.scans.slice(0, SHOWN)}
            showLabel={false}
            extra={(scan) =>
              scan.id === baseline?.scanId ? (
                <Badge variant="outline">Baseline</Badge>
              ) : scan.status === "done" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={setBaseline.isPending}
                  onClick={() => setBaseline.mutate({ repoId, scanId: scan.id })}
                >
                  Set as baseline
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
  );
}
