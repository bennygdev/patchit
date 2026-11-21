import type { LaneAction } from "@patchit/core/api/scans";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ApiFailure, Done } from "@/api/client";
import { setScenario } from "@/api/fake/scenario";
import { useApi } from "@/api/provider";
import { ErrorText, Failure, Loading, PageHeader, Section } from "@/components/bits";
import { ScanStatusText } from "@/components/signals";
import { Button } from "@/components/ui/button";
import { bytes, formatDateTime } from "@/lib/format";
import { go } from "@/lib/use-route";
import { ConsentDialog } from "@/screens/ai/consent-dialog";
import { AiPassRow } from "@/screens/results/ai-pass-row";
import { LaneRow } from "@/screens/results/lane-row";
import { DataDates, RepoConfigs, Skipped } from "@/screens/results/scan-facts";
import { type Progress, useScanStream } from "@/screens/results/use-scan-stream";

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
  const api = useApi();
  const queryClient = useQueryClient();
  const { scan, progress, open, reopen } = useScanStream(scanId);
  const [consentOpen, setConsentOpen] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  const act = useMutation({
    mutationFn: (call: () => Promise<Done>) => call(),
    onSuccess: (result) => {
      if (!result.ok) setFailure(result.failure);
      else reopen();
      void queryClient.invalidateQueries();
    },
  });
  const rescan = useMutation({
    mutationFn: () =>
      scan ? api.startScan(scan.repoId, { history: false, trigger: "user" }) : Promise.reject(),
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      go({ name: "scan", scanId: result.data.scanId });
    },
  });

  if (!scan) return <Loading what="the scan" />;
  const running = scan.status === "queued" || scan.status === "running";

  // In the prototype, a lane's action fixes the cause and scans again
  const laneAction = (action: LaneAction) => {
    if (action === "switch_online") void api.patchSettings({ osv: { mode: "online" } });
    setScenario({ scan: "clean" });
    rescan.mutate();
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
              <Button variant="outline" onClick={() => act.mutate(() => api.cancelScan(scan.id))}>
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
              <Button onClick={() => rescan.mutate()}>Scan again</Button>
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
                onStop={() => act.mutate(() => api.stopAi(scan.id))}
                onResume={() => act.mutate(() => api.resumeAi(scan.id, 50))}
              />
            )}
          </ul>
          {failure && <Failure failure={failure} />}
          {!open && running && <p className="text-sm text-muted-foreground">Reconnecting…</p>}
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
