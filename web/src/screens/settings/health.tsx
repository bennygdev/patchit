import type { Doctor } from "@patchit/core/api/doctor";
import type { Settings } from "@patchit/core/api/settings";
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { useDoctor } from "@/api/queries";
import { Field, HeaderSection } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { formatDateTime } from "@/lib/format";
import { doctorPoll, REFRESH_WAIT_MS, waitingForRefresh } from "@/screens/settings/logic";
import { ScannerList } from "@/screens/settings/scanner-list";
import { ThreatData } from "@/screens/settings/threat-data";

// DESIGN.md §12.5: unreadable files are moved aside, newer ones left alone; both are said plainly
function FileProblems({ doctor }: { doctor: Doctor }) {
  const newer = doctor.newerFiles;
  if (doctor.corruptFiles.length === 0 && newer.length === 0) return null;
  return (
    <div className="flex gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      <ul className="flex min-w-0 flex-col gap-1 break-words">
        {doctor.corruptFiles.map((c) => (
          <li key={`${c.path}-${c.at}`}>
            <span className="font-mono text-xs">{c.path}</span> couldn't be read (
            {formatDateTime(c.at)})
            {c.movedTo ? (
              <>
                ; it was moved to <span className="font-mono text-xs">{c.movedTo}</span>
              </>
            ) : (
              "; it will be moved aside before patchit writes there"
            )}
            .
          </li>
        ))}
        {newer.map((n) => (
          <li key={n.path}>
            <span className="font-mono text-xs">{n.path}</span> was written by a newer patchit
            (schema {n.schema}). This version leaves it alone; update patchit to use it.
          </li>
        ))}
      </ul>
    </div>
  );
}

function keyStoreText(doctor: Doctor): string {
  const { keyStore, mode } = doctor;
  if (keyStore.backend === "keychain") {
    return keyStore.available ? "This computer's keychain" : "No working keychain";
  }
  return mode === "docker"
    ? "Environment variables, Docker secrets and memory (lost when the container stops)"
    : "Environment variables and memory";
}

// Settings: scanner health (doctor), threat data, the data folder and the key store (§16.16)
export function Health({ settings }: { settings: Settings }) {
  const [refreshSince, setRefreshSince] = useState<number | null>(null);
  const doctor = useDoctor((q) => doctorPoll(q.state.data, refreshSince, Date.now()));
  const d = doctor.data;
  // A refresh that never lands stops showing as running after the wait
  useEffect(() => {
    if (refreshSince === null) return;
    const timer = setTimeout(() => setRefreshSince(null), REFRESH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [refreshSince]);
  if (doctor.isError) {
    return (
      <HeaderSection id="health" title="Scanners and data">
        <QueryFailure
          failure={doctor.error.failure}
          what="scanner health"
          onRetry={() => doctor.refetch()}
        />
      </HeaderSection>
    );
  }
  if (!d) {
    return (
      <HeaderSection id="health" title="Scanners and data">
        <LineSkeleton what="scanner health" />
      </HeaderSection>
    );
  }
  return (
    <HeaderSection
      id="health"
      title="Scanners and data"
      description={`patchit ${d.version} · ${d.platform} · ${d.mode}`}
    >
      <div className="flex flex-col gap-5">
        <ScannerList doctor={d} />
        <ThreatData
          doctor={d}
          settings={settings}
          refreshing={waitingForRefresh(d, refreshSince, Date.now())}
          onRefreshed={setRefreshSince}
        />
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label="Data folder">
            <span className="font-mono text-xs break-all">{d.dataDir}</span>
          </Field>
          <Field label="Keys kept in">
            {keyStoreText(d)}
            {d.keyStore.message && (
              <span className="block text-muted-foreground">{d.keyStore.message}</span>
            )}
          </Field>
        </dl>
        <FileProblems doctor={d} />
      </div>
    </HeaderSection>
  );
}
