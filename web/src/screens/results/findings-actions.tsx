import type { RepoSummary } from "@patchit/core/api/repos";
import { Play } from "lucide-react";
import { ExportMenu } from "@/components/export-menu";
import { HistoryScanButton } from "@/components/history-scan";
import { Button } from "@/components/ui/button";
import { hasHistory } from "@/lib/history-scan";
import { href } from "@/lib/nav";

// The findings page header's buttons: the scan's details, history, export and a new scan
export function FindingsActions({
  repo,
  repoId,
  scanId,
  onScanNow,
  scanning,
}: {
  repo: RepoSummary | undefined;
  repoId: string;
  scanId: string;
  onScanNow: () => void;
  scanning: boolean;
}) {
  return (
    <>
      <Button
        variant="outline"
        nativeButton={false}
        render={<a href={href({ name: "scan", scanId })} />}
      >
        Scan details
      </Button>
      {repo && hasHistory(repo.kind) && (
        <HistoryScanButton repo={{ id: repo.id, kind: repo.kind, label: repo.label }} />
      )}
      <ExportMenu repoId={repoId} />
      {repo?.kind !== "upload" && (
        <Button onClick={onScanNow} disabled={scanning}>
          <Play />
          Scan now
        </Button>
      )}
    </>
  );
}
