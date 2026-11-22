import type { LaneAction, LaneStatus } from "@patchit/core/api/scans";
import { CheckCircle2, CircleDashed, CircleMinus, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type LaneRowData, laneText, unnamedText } from "@/screens/results/lanes";

const laneName: Record<LaneStatus["lane"], { name: string; what: string }> = {
  osv: { name: "OSV-Scanner", what: "Vulnerable and malicious packages" },
  betterleaks: { name: "Betterleaks", what: "Leaked secrets in the files" },
  "betterleaks-history": { name: "Betterleaks, history", what: "Leaked secrets in past commits" },
  zizmor: { name: "zizmor", what: "Unsafe GitHub Actions workflows" },
};

const actionText: Record<LaneAction, string> = {
  retry: "Retry",
  reinstall: "Reinstall scanners",
  download_offline: "Download offline data",
  switch_online: "Switch to online",
};

export function StateIcon({ state }: { state: LaneStatus["state"] }) {
  if (state === "running") return <Loader2 className="size-5 animate-spin text-primary" />;
  if (state === "done") return <CheckCircle2 className="size-5 text-success" />;
  if (state === "failed") return <XCircle className="size-5 text-destructive" />;
  if (state === "not_checked") return <CircleMinus className="size-5 text-muted-foreground" />;
  return <CircleDashed className="size-5 text-muted-foreground" />;
}

export function LaneRow({
  row,
  busy,
  onAction,
}: {
  row: LaneRowData;
  busy: boolean;
  onAction: (a: LaneAction) => void;
}) {
  const { name, what } = laneName[row.lane];
  const lane = row.status;
  const action = lane?.state === "failed" ? lane.error?.action : null;
  return (
    <li className="flex gap-3 py-3">
      <StateIcon state={lane?.state ?? "queued"} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{name}</span>
          <span className="text-xs text-muted-foreground">
            {lane && (
              <>
                <span className="font-mono">{lane.version}</span>
                {" · "}
              </>
            )}
            {what}
          </span>
        </p>
        <p
          className={
            lane?.state === "failed" ? "text-sm text-destructive" : "text-sm text-muted-foreground"
          }
        >
          {laneText(lane)}
        </p>
        {lane?.state === "failed" && (
          <p className="mt-1 text-xs text-muted-foreground">
            Its findings from the last scan stay, marked "not checked in the latest scan".
          </p>
        )}
        {lane && lane.notParsed.length > 0 && (
          <ul className="mt-1 text-xs text-muted-foreground">
            {lane.notParsed.map((path) => (
              <li key={path} className="font-mono break-all">
                {path}: couldn't be parsed
              </li>
            ))}
          </ul>
        )}
        {lane && lane.notParsedUnnamed > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            {unnamedText(lane.notParsedUnnamed, laneName[row.lane].name)}
          </p>
        )}
      </div>
      {action && (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => onAction(action)}>
          {actionText[action]}
        </Button>
      )}
    </li>
  );
}
