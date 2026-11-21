import type { Doctor } from "@patchit/core/api/doctor";
import type { Settings } from "@patchit/core/api/settings";
import { CheckCircle2, XCircle } from "lucide-react";
import { useId } from "react";
import { useInstallScanners, usePatchSettings, useRefreshThreatData } from "@/api/mutations-system";
import { useDoctor } from "@/api/queries";
import { Failure, Field, Section } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ago, formatDate } from "@/lib/format";

const scannerName = { "osv-scanner": "OSV-Scanner", betterleaks: "Betterleaks", zizmor: "zizmor" };
const scannerState: Record<Doctor["scanners"][number]["state"], string> = {
  ok: "Verified",
  not_installed: "Not installed",
  installing: "Installing…",
  not_available: "No build for this platform",
  changed: "Changed on disk: reinstall",
  failed: "Install failed",
};
const threatState = {
  fresh: "Fresh",
  stale: "Out of date",
  missing: "Not downloaded",
  error: "Failed",
};

// Settings: scanner health (doctor), database ages, and the offline switch (DESIGN.md §16.16)
export function Health({ settings }: { settings: Settings }) {
  const id = useId();
  const doctor = useDoctor();
  const refresh = useRefreshThreatData();
  const install = useInstallScanners();
  const patch = usePatchSettings();
  const failure = (refresh.error ?? install.error ?? patch.error)?.failure ?? null;
  const d = doctor.data;
  if (doctor.isError) {
    return (
      <Section id="health" title="Scanners and data">
        <QueryFailure
          failure={doctor.error.failure}
          what="scanner health"
          onRetry={() => doctor.refetch()}
        />
      </Section>
    );
  }
  if (!d) {
    return (
      <Section id="health" title="Scanners and data">
        <LineSkeleton what="scanner health" />
      </Section>
    );
  }
  const { kev, epss } = d.threat;

  return (
    <Section
      id="health"
      title="Scanners and data"
      description={`patchit ${d.version} · ${d.platform} · ${d.mode}`}
    >
      <div className="flex flex-col gap-5">
        <ul className="divide-y rounded-lg border">
          {d.scanners.map((s) => (
            <li key={s.tool} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              {s.state === "ok" ? (
                <CheckCircle2 className="size-4 text-success" />
              ) : (
                <XCircle className="size-4 text-destructive" />
              )}
              <span className="flex-1 font-medium">{scannerName[s.tool]}</span>
              <span className="font-mono text-xs text-muted-foreground">{s.version}</span>
              <Badge variant={s.state === "ok" ? "secondary" : "destructive"}>
                {scannerState[s.state]}
              </Badge>
            </li>
          ))}
          <li className="flex items-center gap-3 px-3 py-2.5 text-sm">
            {d.git.found ? (
              <CheckCircle2 className="size-4 text-success" />
            ) : (
              <XCircle className="size-4 text-muted-foreground" />
            )}
            <span className="flex-1 font-medium">git</span>
            <span className="font-mono text-xs text-muted-foreground">
              {d.git.version ?? "not found"}
            </span>
            <Badge variant="secondary">{d.git.found ? "Found" : "History scans off"}</Badge>
          </li>
        </ul>
        <p className="text-xs text-muted-foreground">
          Each scanner is a pinned release, checked by SHA-256 before every run.
        </p>

        <dl className="grid gap-3 sm:grid-cols-3">
          <Field label={`CISA KEV · ${threatState[kev.state]}`}>
            {kev.fetchedAt
              ? `Catalogue ${kev.catalogVersion}, fetched ${ago(kev.fetchedAt)}`
              : "None yet"}
            {kev.error && <span className="block text-destructive">{kev.error}</span>}
          </Field>
          <Field label={`EPSS · ${threatState[epss.state]}`}>
            {epss.scoreDate
              ? `Scores of ${formatDate(epss.scoreDate)}, fetched ${epss.fetchedAt ? ago(epss.fetchedAt) : ""}`
              : "None yet"}
            {epss.error && <span className="block text-destructive">{epss.error}</span>}
          </Field>
          <Field label="OSV offline database">
            {d.threat.osvOffline.downloadedAt
              ? `Downloaded ${ago(d.threat.osvOffline.downloadedAt)}`
              : "Not downloaded"}
          </Field>
        </dl>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => refresh.mutate()}>
            Refresh KEV and EPSS now
          </Button>
          {d.mode === "npx" && (
            <Button variant="outline" onClick={() => install.mutate({ reinstall: true })}>
              Reinstall scanners
            </Button>
          )}
        </div>

        {failure && <Failure failure={failure} />}

        <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
          <div>
            <Label htmlFor={`${id}-offline`}>Offline OSV mode</Label>
            <p className="text-xs text-muted-foreground">
              {settings.osv.mode === "online"
                ? "Online: package names and versions, private ones included, go to OSV.dev during scans."
                : "Offline: nothing about your project leaves this computer. Downloads about 210 MB a day for a JavaScript project."}
            </p>
          </div>
          <Switch
            id={`${id}-offline`}
            checked={settings.osv.mode === "offline"}
            onCheckedChange={(on) => patch.mutate({ osv: { mode: on ? "offline" : "online" } })}
          />
        </div>

        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label="Data folder">
            <span className="font-mono text-xs break-all">{d.dataDir}</span>
          </Field>
          <Field label="Keys kept in">
            {d.keyStore.backend === "keychain"
              ? "This computer's keychain"
              : "Environment variables and memory"}
          </Field>
        </dl>
        {d.corruptFiles.length > 0 && (
          <ul className="text-sm text-destructive">
            {d.corruptFiles.map((c) => (
              <li key={c.path}>
                {c.path} couldn't be read{c.movedTo ? `; moved to ${c.movedTo}` : ""}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
