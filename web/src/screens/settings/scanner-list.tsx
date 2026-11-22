import type { Doctor } from "@patchit/core/api/doctor";
import { bareVersion } from "@patchit/core/findings/format";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useInstallScanners } from "@/api/mutations-system";
import { Failure } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { scannerActions } from "@/screens/settings/logic";

const scannerName = { "osv-scanner": "OSV-Scanner", betterleaks: "Betterleaks", zizmor: "zizmor" };
type State = Doctor["scanners"][number]["state"];
const scannerState: Record<State, string> = {
  ok: "Verified",
  not_installed: "Not installed",
  installing: "Installing…",
  not_available: "No build for this platform",
  changed: "Changed on disk: reinstall",
  failed: "Install failed",
};

function StateIcon({ state }: { state: State }) {
  if (state === "ok") return <CheckCircle2 className="size-4 shrink-0 text-success" />;
  if (state === "installing") {
    return <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />;
  }
  return <XCircle className="size-4 shrink-0 text-destructive" />;
}

const badgeVariant = (state: State) =>
  state === "ok" || state === "installing" || state === "not_installed"
    ? "secondary"
    : "destructive";

// DESIGN.md §4.8: each pinned scanner's state and message, git, and the install buttons
export function ScannerList({ doctor }: { doctor: Doctor }) {
  const install = useInstallScanners();
  const actions = scannerActions(doctor);
  const busy = install.isPending || actions.installing;
  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y border-y">
        {doctor.scanners.map((s) => (
          <li key={s.tool} className="flex flex-col gap-1 px-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <StateIcon state={s.state} />
              <span className="flex-1 font-medium">{scannerName[s.tool]}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {bareVersion(s.version)}
              </span>
              <Badge variant={badgeVariant(s.state)}>{scannerState[s.state]}</Badge>
            </div>
            {s.message && s.state !== "ok" && (
              <p className="pl-7 text-xs break-words text-muted-foreground">{s.message}</p>
            )}
          </li>
        ))}
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
          {doctor.git.found ? (
            <CheckCircle2 className="size-4 shrink-0 text-success" />
          ) : (
            <XCircle className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="flex-1 font-medium">git</span>
          <span className="font-mono text-xs text-muted-foreground">
            {doctor.git.version ?? "not found"}
          </span>
          <Badge variant="secondary">{doctor.git.found ? "Found" : "History scans off"}</Badge>
        </li>
      </ul>
      <p className="text-xs text-muted-foreground">
        Each scanner is a pinned release, checked by SHA-256 before every run.
      </p>
      <div className="flex flex-wrap gap-2">
        {actions.needed && (
          <Button
            disabled={!actions.canInstall || busy}
            onClick={() => install.mutate({ reinstall: false })}
          >
            Install scanners
          </Button>
        )}
        <Button
          variant="outline"
          disabled={!actions.canInstall || busy}
          onClick={() => install.mutate({ reinstall: true })}
        >
          Reinstall scanners
        </Button>
      </div>
      {actions.reason && <p className="text-xs text-muted-foreground">{actions.reason}</p>}
      {install.error && <Failure failure={install.error.failure} />}
    </div>
  );
}
