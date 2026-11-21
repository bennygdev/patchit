import { mkdir, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type AtomicFs, nodeAtomicFs, TEMP_FILE_PATTERN } from "./atomic-write.ts";
import { type CorruptFile, CorruptFiles } from "./corrupt.ts";
import type { EpssData } from "./epss.ts";
import type { KevData } from "./kev.ts";
import { DEFAULT_LIMITS, SCAN_WAIT_MS, type ThreatLimits } from "./limits.ts";
import { createLookup, type ThreatLookup } from "./lookup.ts";
import type { EpssMeta, KevMeta } from "./meta.ts";
import { type RefreshOutcome, type SourceState, ThreatSource } from "./source.ts";
import { EPSS_SPEC, KEV_SPEC } from "./specs.ts";

export type ThreatDeps = {
  dataDir: string;
  // Bound to the threat-kev and threat-epss purposes, which follow EPSS's 302 (DESIGN.md §17.2)
  fetchKev: typeof fetch;
  fetchEpss: typeof fetch;
  now: () => number;
  limits?: Partial<ThreatLimits>;
  fs?: AtomicFs;
};

export type ThreatState = "fresh" | "stale" | "missing" | "error";

type Common = {
  state: ThreatState;
  fetchedAt: string | null;
  ageMs: number | null;
  error: string | null;
};
export type KevStatus = Common & { catalogVersion: string | null };
export type EpssStatus = Common & { scoreDate: string | null; modelVersion: string | null };
export type ThreatStatus = { kev: KevStatus; epss: EpssStatus };

export type ThreatScanData = {
  kev: { catalogVersion: string; fetchedAt: string } | null;
  epss: { scoreDate: string; modelVersion: string; fetchedAt: string } | null;
};

export type SourceOutcome = RefreshOutcome | "fresh";
export type RefreshReport = { kev: SourceOutcome; epss: SourceOutcome };

export type ThreatData = {
  load(): Promise<void>;
  refresh(options?: { force?: boolean; signal?: AbortSignal }): Promise<RefreshReport>;
  refreshForScan(waitMs?: number): Promise<void>;
  lookup(): ThreatLookup;
  status(): ThreatStatus;
  scanData(): ThreatScanData;
  corruptFiles(): CorruptFile[];
};

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
const CACHE_FILES = ["kev.json", "kev.meta.json", "epss.csv.gz", "epss.meta.json"];

export function createThreatData(deps: ThreatDeps): ThreatData {
  const dir = join(deps.dataDir, "cache", "threat");
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  const fs = deps.fs ?? nodeAtomicFs;
  const corrupt = new CorruptFiles();
  const base = { dir, relDir: "cache/threat", now: deps.now, limits, fs, corrupt };
  const kev = new ThreatSource<KevData, KevMeta>(KEV_SPEC, { ...base, fetch: deps.fetchKev });
  const epss = new ThreatSource<EpssData, EpssMeta>(EPSS_SPEC, { ...base, fetch: deps.fetchEpss });
  let loading: Promise<void> | null = null;
  let inflight: Promise<RefreshReport> | null = null;

  const load = (): Promise<void> => {
    loading ??= (async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => undefined);
      await removeLeftoverTemps(dir);
      await Promise.all([kev.load(), epss.load()]);
    })();
    return loading;
  };

  const runRefresh = async (force: boolean, signal?: AbortSignal): Promise<RefreshReport> => {
    await load();
    const one = (source: typeof kev | typeof epss): Promise<SourceOutcome> =>
      force || source.isStale() ? source.refresh(signal) : Promise.resolve("fresh");
    const [kevOutcome, epssOutcome] = await Promise.all([one(kev), one(epss)]);
    return { kev: kevOutcome, epss: epssOutcome };
  };

  const refresh: ThreatData["refresh"] = (options = {}) => {
    // One refresh at a time, so the cache files have a single writer (DESIGN.md §12.4)
    inflight ??= runRefresh(options.force === true, options.signal).finally(() => {
      inflight = null;
    });
    return inflight;
  };

  const status = (): ThreatStatus => {
    const k = kev.state;
    const e = epss.state;
    return {
      kev: { ...common(k, kev.isStale()), catalogVersion: k.data?.catalogVersion ?? null },
      epss: {
        ...common(e, epss.isStale()),
        scoreDate: e.data?.scoreDate ?? null,
        modelVersion: e.data?.modelVersion ?? null,
      },
    };
  };

  const common = (s: SourceState<unknown>, stale: boolean): Common => {
    const state: ThreatState =
      s.error !== null ? "error" : s.data === null ? "missing" : stale ? "stale" : "fresh";
    const ageMs = s.fetchedAt === null ? null : deps.now() - s.fetchedAt;
    return { state, fetchedAt: iso(s.fetchedAt), ageMs, error: s.error };
  };

  return {
    load,
    refresh,
    // DESIGN.md §7.3: before a scan, refresh if stale, waiting at most 30 seconds
    async refreshForScan(waitMs = SCAN_WAIT_MS) {
      await load();
      if (!kev.isStale() && !epss.isStale()) return;
      const timer = new AbortController();
      // A refresh that loses the race may still settle later; it must never reject unhandled
      await Promise.race([
        refresh()
          .catch(() => undefined)
          .then(() => timer.abort()),
        sleep(waitMs, undefined, { signal: timer.signal }).catch(() => undefined),
      ]);
      timer.abort();
    },
    lookup: () => createLookup(kev.state.data, epss.state.data),
    status,
    scanData() {
      const k = kev.state;
      const e = epss.state;
      const kevAt = iso(k.fetchedAt);
      const epssAt = iso(e.fetchedAt);
      return {
        kev: k.data && kevAt ? { catalogVersion: k.data.catalogVersion, fetchedAt: kevAt } : null,
        epss:
          e.data && epssAt
            ? { scoreDate: e.data.scoreDate, modelVersion: e.data.modelVersion, fetchedAt: epssAt }
            : null,
      };
    },
    corruptFiles: () => corrupt.list(),
  };
}

// A crash between write and rename leaves a temp file; the target itself is untouched
async function removeLeftoverTemps(dir: string): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[]);
  for (const name of names) {
    const owner = CACHE_FILES.find((file) => name.startsWith(`${file}.`));
    if (owner !== undefined && TEMP_FILE_PATTERN.test(name.slice(owner.length))) {
      await unlink(join(dir, name)).catch(() => undefined);
    }
  }
}
