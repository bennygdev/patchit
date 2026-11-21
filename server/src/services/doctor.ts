import type { RunMode } from "@patchit/core/api/common";
import type { Doctor } from "@patchit/core/api/doctor";
import type { ThreatData } from "@patchit/core/threat/threat-data";
import type { Store } from "../store/store.ts";
import type { ScannerService } from "./scanners.ts";

export type DoctorDeps = {
  readonly mode: RunMode;
  readonly version: string;
  readonly dataDir: string;
  readonly keychain: boolean;
  readonly gitVersion: string | null;
  readonly gitFound: boolean;
  readonly store: Pick<Store, "problems" | "osvDownload">;
  readonly threat: Pick<ThreatData, "status" | "corruptFiles">;
  readonly scanners: Pick<ScannerService, "doctor">;
};

const MESSAGE_MAX = 500;
const clip = (text: string | null): string | null =>
  text === null || text === "" ? null : text.slice(0, MESSAGE_MAX);

// DESIGN.md §11.2: where keys go, and whether that works
function keyStoreOf(deps: DoctorDeps): Doctor["keyStore"] {
  if (deps.mode === "docker") {
    const message = "Keys set here are kept in memory and are lost when the container stops.";
    return { backend: "env_and_memory", available: true, message };
  }
  if (deps.keychain) return { backend: "keychain", available: true, message: null };
  const message = "No keychain found. Set the PATCHIT_ key variables instead.";
  return { backend: "keychain", available: false, message };
}

// DESIGN.md §4.8, §16.16: reports, never changes anything
export async function doctorOf(deps: DoctorDeps): Promise<Doctor> {
  const [scanners, osv] = await Promise.all([deps.scanners.doctor(), deps.store.osvDownload.get()]);
  const threat = deps.threat.status();
  return {
    platform: scanners.platform,
    mode: deps.mode,
    version: deps.version,
    scanners: scanners.scanners.map((s) => ({ ...s, message: clip(s.message) })),
    git: { found: deps.gitFound, version: deps.gitVersion },
    threat: {
      kev: {
        state: threat.kev.state,
        fetchedAt: threat.kev.fetchedAt,
        catalogVersion: threat.kev.catalogVersion,
        error: clip(threat.kev.error),
      },
      epss: {
        state: threat.epss.state,
        fetchedAt: threat.epss.fetchedAt,
        scoreDate: threat.epss.scoreDate,
        modelVersion: threat.epss.modelVersion,
        error: clip(threat.epss.error),
      },
      osvOffline: { downloadedAt: osv.kind === "ok" ? osv.value.downloadedAt : null },
    },
    dataDir: deps.dataDir,
    keyStore: keyStoreOf(deps),
    corruptFiles: [...deps.store.problems.corruptFiles(), ...deps.threat.corruptFiles()],
    newerFiles: deps.store.problems.newerFiles(),
  };
}
