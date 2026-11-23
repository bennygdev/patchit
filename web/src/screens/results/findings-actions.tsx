import type { RepoSummary } from "@patchit/core/api/repos";
import { Ellipsis, History, Play } from "lucide-react";
import { useState } from "react";
import { ExportFailure, ExportItems, useExport } from "@/components/export-menu";
import { type HistoryRepo, HistoryScanDialog } from "@/components/history-scan";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { hasHistory } from "@/lib/history-scan";
import { href } from "@/lib/nav";

// The findings page header: Scan details and Scan now, with history and export in the "…" menu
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
  const [history, setHistory] = useState(false);
  const exporter = useExport(repoId);
  const withHistory: HistoryRepo | null =
    repo && hasHistory(repo.kind) ? { id: repo.id, kind: repo.kind, label: repo.label } : null;

  return (
    <>
      <Button
        variant="outline"
        nativeButton={false}
        render={<a href={href({ name: "scan", scanId })} />}
      >
        Scan details
      </Button>
      {repo?.kind !== "upload" && (
        <Button onClick={onScanNow} disabled={scanning}>
          <Play />
          Scan now
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`More for ${repo?.label ?? "this repository"}`}
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max">
          {withHistory && (
            <>
              <DropdownMenuItem onClick={() => setHistory(true)}>
                <History />
                Scan with history
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <ExportItems exporter={exporter} />
        </DropdownMenuContent>
      </DropdownMenu>
      <ExportFailure exporter={exporter} />
      {withHistory && (
        <HistoryScanDialog repo={withHistory} open={history} onOpenChange={setHistory} />
      )}
    </>
  );
}
