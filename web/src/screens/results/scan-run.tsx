import type { LaneAction } from "@patchit/core/api/scans";
import { RotateCw } from "lucide-react";
import { useState } from "react";
import type { StreamState } from "@/api/client";
import { useCancelScan, useStartScan } from "@/api/mutations-sources";
import { useInstallScanners, usePatchSettings } from "@/api/mutations-system";
import { usePrototype } from "@/api/provider";
import { type Progress, useScanStream } from "@/api/use-scan-stream";
import { ErrorText, Failure, HeaderSection, PageHeader } from "@/components/bits";
import { HistoryScanDialog } from "@/components/history-scan";
import { ScanStatusText } from "@/components/signals";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { bytes, formatDateTime } from "@/lib/format";
import { hasHistory } from "@/lib/history-scan";
import { go } from "@/lib/use-route";
import { AiPassRow } from "@/screens/ai/ai-pass-row";
import { LaneRow } from "@/screens/results/lane-row";
import { failureNoteShown, shownLanes } from "@/screens/results/lanes";
import { DataDates, Notes, RepoConfigs, Skipped } from "@/screens/results/scan-facts";

const phaseText = {
  download: "Downloading",
  extract: "Unpacking",
  clone: "Cloning history",
  stage: "Copying",
  upload: "Receiving files",
};

function SourceLine({ progress }: { progress: Progress }) {
  const total = progress.totalBytes ? ` of ${bytes(progress.totalBytes)}` : "";
  const entries = progress.entries > 0 ? `, ${progress.entries.toLocaleString("en-GB")} files` : "";
  return (
    <p className="text-sm text-muted-foreground" aria-live="polite">
      {phaseText[progress.phase]}: {bytes(progress.bytes)}
      {total}
      {entries}
    </p>
  );
}

// The stream's own state: reconnecting, or ended while something may still change
function StreamNote({
  state,
  stillMoving,
  onReopen,
}: {
  state: StreamState;
  stillMoving: boolean;
  onReopen: () => void;
}) {
  if (state.kind === "reconnecting") {
    return (
      <p className="text-sm text-muted-foreground" aria-live="polite">
        Reconnecting to the scan…
      </p>
    );
  }
  if (state.kind === "live" || (state.kind === "ended" && !stillMoving)) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {state.kind === "failed" ? (
        <Failure failure={state.failure} />
      ) : (
        <p className="text-sm text-muted-foreground">Live updates have stopped.</p>
      )}
      <Button variant="outline" size="sm" onClick={onReopen}>
        <RotateCw />
        Follow again
      </Button>
    </div>
  );
}

// Screen 3: a row per lane plus the AI pass, live
export function ScanRun({ scanId }: { scanId: string }) {
  const prototype = usePrototype();
  const { scan, progress, state, reopen } = useScanStream(scanId);
  const [askHistory, setAskHistory] = useState(false);
  const cancel = useCancelScan();
  const start = useStartScan();
  const patchSettings = usePatchSettings();
  const install = useInstallScanners();
  const actions = [cancel, start, patchSettings, install];
  const failure = actions.find((m) => m.error)?.error?.failure ?? null;
  const busy = actions.some((m) => m.isPending);

  if (!scan) {
    if (state.kind === "failed") {
      return (
        <>
          <PageHeader title="Scan" />
          <QueryFailure failure={state.failure} what="this scan" onRetry={reopen} />
        </>
      );
    }
    return <PageSkeleton what="the scan" />;
  }
  const running = scan.status === "queued" || scan.status === "running";
  const { kind } = scan.source;
  const upload = kind === "upload";
  // DESIGN.md §6.6: scanning a history scan again asks again, with its warning
  const rescan = () => {
    if (scan.source.history) {
      setAskHistory(true);
      return;
    }
    start.mutate(
      { repoId: scan.repoId, body: { history: false, trigger: "user" } },
      { onSuccess: ({ scanId: next }) => go({ name: "scan", scanId: next }) },
    );
  };
  const afterward = { onSuccess: reopen };

  // DESIGN.md §5.8: each action fixes its lane's cause, then scans again
  const laneAction = (action: LaneAction) => {
    prototype?.fixLane();
    if (action === "switch_online") {
      patchSettings.mutate({ osv: { mode: "online" } }, { onSuccess: rescan });
    } else if (action === "reinstall") {
      install.mutate({ reinstall: true }, { onSuccess: rescan });
    } else rescan();
  };

  const lanes = shownLanes(scan);
  const aiMoving = ["queued", "running", "paused_rate_limit"].includes(scan.ai.state);
  const againButton = upload ? (
    <Button variant="outline" onClick={() => go({ name: "upload", repoId: scan.repoId })}>
      Upload again
    </Button>
  ) : (
    <Button
      variant={scan.status === "done" ? "outline" : "default"}
      onClick={rescan}
      disabled={start.isPending}
    >
      Scan again
    </Button>
  );

  return (
    <>
      <PageHeader
        title={scan.source.label}
        description={
          <span className="flex flex-wrap items-center gap-x-2">
            <ScanStatusText status={scan.status} />
            <span>
              {scan.trigger === "daily"
                ? "Daily scan"
                : scan.trigger === "verify"
                  ? "Rescan to verify"
                  : "Scan"}{" "}
              started {formatDateTime(scan.startedAt)}
              {scan.source.history && " · with history"}
              {scan.source.commit && ` · ${scan.source.commit.slice(0, 7)}`}
            </span>
          </span>
        }
        actions={
          <>
            {running && (
              <Button
                variant="outline"
                onClick={() => cancel.mutate(scan.id, afterward)}
                disabled={cancel.isPending}
              >
                Cancel scan
              </Button>
            )}
            {!running && againButton}
            {scan.status === "done" && (
              <Button
                onClick={() => go({ name: "findings", repoId: scan.repoId, fingerprint: null })}
              >
                See findings
              </Button>
            )}
          </>
        }
      />
      {(scan.error || (running && progress)) && (
        <div className="mb-8 flex flex-col gap-2">
          {scan.error && <ErrorText message={scan.error.message} />}
          {running && progress && <SourceLine progress={progress} />}
        </div>
      )}
      <div className="flex flex-col gap-12">
        <HeaderSection
          title="Scanners"
          description={
            failureNoteShown(lanes)
              ? "A failed scanner is never 0 findings: its count is left out."
              : undefined
          }
        >
          {lanes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No scanner results: the scan stopped before the scanners finished.
            </p>
          ) : (
            <ul className="divide-y border-y">
              {lanes.map((row) => (
                <LaneRow key={row.lane} row={row} busy={busy} onAction={laneAction} />
              ))}
              {scan.status !== "failed" && scan.status !== "cancelled" && (
                <AiPassRow scan={scan} onChanged={reopen} />
              )}
            </ul>
          )}
          <div className="mt-3 flex flex-col gap-2 empty:hidden">
            {failure && <Failure failure={failure} />}
            <StreamNote state={state} stillMoving={running || aiMoving} onReopen={reopen} />
          </div>
        </HeaderSection>
        <DataDates data={scan.data} status={scan.status} />
        <Notes notes={scan.notes} />
        <RepoConfigs configs={scan.repoConfigs} count={scan.repoConfigsCount} />
        <Skipped scan={scan} />
      </div>
      {hasHistory(kind) && (
        <HistoryScanDialog
          repo={{ id: scan.repoId, kind, label: scan.source.label }}
          open={askHistory}
          onOpenChange={setAskHistory}
        />
      )}
    </>
  );
}
