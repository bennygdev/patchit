import type { LaneAction } from "@patchit/core/api/scans";
import { useState } from "react";
import { useCancelScan, useResumeAi, useStartScan, useStopAi } from "@/api/mutations-sources";
import { usePatchSettings } from "@/api/mutations-system";
import { usePrototype } from "@/api/provider";
import { type Progress, useScanStream } from "@/api/use-scan-stream";
import { ErrorText, Failure, PageHeader, Section } from "@/components/bits";
import { ScanStatusText } from "@/components/signals";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { bytes, formatDateTime } from "@/lib/format";
import { go } from "@/lib/use-route";
import { ConsentDialog } from "@/screens/ai/consent-dialog";
import { AiPassRow } from "@/screens/results/ai-pass-row";
import { LaneRow } from "@/screens/results/lane-row";
import { DataDates, RepoConfigs, Skipped } from "@/screens/results/scan-facts";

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

// Screen 3: a row per lane plus the AI pass, live
export function ScanRun({ scanId }: { scanId: string }) {
  const prototype = usePrototype();
  const { scan, progress, state, reopen } = useScanStream(scanId);
  const [consentOpen, setConsentOpen] = useState(false);
  const cancel = useCancelScan();
  const stopAi = useStopAi();
  const resumeAi = useResumeAi();
  const start = useStartScan();
  const patchSettings = usePatchSettings();
  const failure =
    [cancel, stopAi, resumeAi, start, patchSettings].find((m) => m.error)?.error?.failure ?? null;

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
  const rescan = () =>
    start.mutate(
      { repoId: scan.repoId, body: { history: false, trigger: "user" } },
      { onSuccess: ({ scanId: next }) => go({ name: "scan", scanId: next }) },
    );
  const afterward = { onSuccess: reopen };

  // A lane's action fixes its cause, then scans again; the prototype makes that next scan clean
  const laneAction = (action: LaneAction) => {
    if (action === "switch_online") patchSettings.mutate({ osv: { mode: "online" } });
    prototype?.fixLane();
    rescan();
  };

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
              {scan.source.commit && ` · ${scan.source.commit.slice(0, 7)}`}
            </span>
          </span>
        }
        actions={
          <>
            {running && (
              <Button variant="outline" onClick={() => cancel.mutate(scan.id, afterward)}>
                Cancel scan
              </Button>
            )}
            {scan.status === "done" && (
              <Button
                onClick={() => go({ name: "findings", repoId: scan.repoId, fingerprint: null })}
              >
                See findings
              </Button>
            )}
            {(scan.status === "failed" || scan.status === "cancelled") && (
              <Button onClick={rescan}>Scan again</Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {scan.error && <ErrorText message={scan.error.message} />}
        {running && progress && <SourceLine progress={progress} />}
        <Section
          title="Scanners"
          description="A failed scanner is never 0 findings: its count is left out."
        >
          <ul className="divide-y">
            {scan.lanes.map((lane) => (
              <LaneRow key={lane.lane} lane={lane} onAction={laneAction} />
            ))}
            {scan.status !== "failed" && scan.status !== "cancelled" && (
              <AiPassRow
                ai={scan.ai}
                onReview={() => setConsentOpen(true)}
                onStop={() => stopAi.mutate(scan.id, afterward)}
                onResume={() => resumeAi.mutate({ scanId: scan.id, extraUnits: 50 }, afterward)}
              />
            )}
          </ul>
          {failure && <Failure failure={failure} />}
          {state.kind === "reconnecting" && running && (
            <p className="text-sm text-muted-foreground">Reconnecting…</p>
          )}
          {state.kind === "failed" && <Failure failure={state.failure} />}
        </Section>
        <DataDates data={scan.data} />
        <RepoConfigs configs={scan.repoConfigs} />
        <Skipped scan={scan} />
      </div>
      {scan.ai.firstUnitId && (
        <ConsentDialog
          repoId={scan.repoId}
          unitId={scan.ai.firstUnitId}
          open={consentOpen}
          onOpenChange={setConsentOpen}
          onAgreed={reopen}
        />
      )}
    </>
  );
}
