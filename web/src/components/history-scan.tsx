import { AlertTriangle, History } from "lucide-react";
import { useState } from "react";
import { useStartScan } from "@/api/mutations-sources";
import { useAppInfo } from "@/api/queries";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HISTORY_INTRO, type HistoryKind, historyWarning, NO_GIT } from "@/lib/history-scan";
import { go } from "@/lib/use-route";

export type HistoryRepo = {
  readonly id: string;
  readonly kind: HistoryKind;
  readonly label: string;
};

// Only mounted while the dialog is open, so a closed one holds no stale error
function HistoryBody({ repo, onDone }: { repo: HistoryRepo; onDone: () => void }) {
  const app = useAppInfo().data;
  const start = useStartScan();
  if (app?.features.history === false) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>History scans need git</DialogTitle>
          <DialogDescription>{NO_GIT}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }
  const scan = () =>
    start.mutate(
      { repoId: repo.id, body: { history: true, trigger: "user" } },
      {
        onSuccess: ({ scanId }) => {
          onDone();
          go({ name: "scan", scanId });
        },
      },
    );
  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">Scan {repo.label} with its history?</DialogTitle>
        <DialogDescription>{HISTORY_INTRO}</DialogDescription>
      </DialogHeader>
      <p className="flex gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        {historyWarning(repo.kind)}
      </p>
      {start.error && <Failure failure={start.error.failure} />}
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={scan} disabled={start.isPending}>
          <History />
          Scan with history
        </Button>
      </DialogFooter>
    </>
  );
}

// DESIGN.md §6.6: a history scan only when the user asks, per scan, after its warning
export function HistoryScanDialog({
  repo,
  open,
  onOpenChange,
}: {
  repo: HistoryRepo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <HistoryBody repo={repo} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

export function HistoryScanButton({ repo }: { repo: HistoryRepo }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <History />
        Scan with history
      </Button>
      <HistoryScanDialog repo={repo} open={open} onOpenChange={setOpen} />
    </>
  );
}
