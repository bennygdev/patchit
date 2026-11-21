import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ResolvedAi } from "@patchit/core/ai/config";
import { systemClock } from "@patchit/core/ai/pass/clock";
import { defaultBaseUrl } from "@patchit/core/ai/providers";
import { realSleep } from "@patchit/core/github/device-flow";
import { openKeyStore } from "@patchit/core/keys/store";
import { createNet } from "@patchit/core/net/client";
import type { ScanDeps } from "@patchit/core/scan/types";
import { createThreatData } from "@patchit/core/threat/threat-data";
import { createDailyJob } from "../daily/job.ts";
import { createScanEvents } from "../scans/events.ts";
import { createScanManager } from "../scans/manager.ts";
import { plannedPass } from "../scans/request.ts";
import { openStore, type Store } from "../store/store.ts";
import { createAiWiring } from "./ai.ts";
import { createGithubServices } from "./github.ts";
import { countOnly, loadRepo, type ReadDeps, readScan } from "./reads.ts";
import { createScannerService } from "./scanners.ts";
import type { ServiceOptions, Services } from "./services.ts";
import { openSettings } from "./settings.ts";
import { createUploads } from "./uploads.ts";
import { countsOf } from "./views.ts";

export type Opened = { ok: true; services: Services } | { ok: false; message: string };

// DESIGN.md §2.1: the server turns requests into core calls; every dependency is built here
export async function openServices(o: ServiceOptions): Promise<Opened> {
  const date = () => new Date(o.now());
  const opened = await openStore({ root: o.dataDir, now: date, hostname: o.hostname, pid: o.pid });
  if (!opened.ok) return { ok: false, message: opened.message };
  try {
    return { ok: true, services: await compose(o, opened.store) };
  } catch (error) {
    await opened.store.close();
    throw error;
  }
}

async function compose(o: ServiceOptions, store: Store): Promise<Services> {
  const now = o.now;
  const newId = o.newId ?? randomUUID;
  const date = () => new Date(now());
  store.lock.startHeartbeat(o.onLockLost, o.heartbeatMs);
  const settings = await openSettings(store);
  const keys = await openKeyStore({
    mode: o.mode,
    env: o.env,
    secretsDir: o.secretsDir,
    keychain: o.keychain,
  });
  for (const problem of keys.problems) o.log(problem);

  const ai = () => settings.current().ai;
  const net = createNet({
    version: o.version,
    fetch: o.fetch,
    mode: o.mode,
    compatibleBaseUrl: () =>
      ai().provider === "openai-compatible" ? (keys.compatibleBaseUrl ?? ai().baseUrl) : null,
    ollamaBaseUrl: () =>
      ai().provider === "ollama" ? (ai().baseUrl ?? defaultBaseUrl("ollama", o.mode)) : null,
  });
  const threat =
    o.threat ??
    createThreatData({
      dataDir: o.dataDir,
      fetchKev: net.forPurpose("threat-kev"),
      fetchEpss: net.forPurpose("threat-epss"),
      now,
    });
  await threat.load();
  const github = createGithubServices({
    keys,
    net,
    settings,
    now,
    newId,
    sleep: o.sleep ?? realSleep,
    log: o.log,
  });
  const scanners =
    o.scannerService ??
    createScannerService({
      pins: o.pins,
      host: o.host,
      scannersDir: o.scannersDir,
      downloadsDir: join(o.dataDir, "cache", "downloads"),
      installable: o.mode === "npx",
      fetch: net.forPurpose("scanner-download"),
      log: o.log,
    });
  const events = createScanEvents(o.log);

  let resolve: () => Promise<ResolvedAi | null> = async () => null;
  const resolvedAi = () => resolve();
  const reads: ReadDeps = {
    lookup: () => threat.lookup(),
    now: date,
    version: o.version,
    resolvedAi,
  };
  const wiring = createAiWiring({
    mode: o.mode,
    store,
    settings,
    keys,
    net,
    scanners,
    events,
    reads,
    clock: o.passClock ?? systemClock,
    ...(o.scanScanners?.redact === undefined ? {} : { redact: o.scanScanners.redact }),
  });
  resolve = async () => {
    const resolved = await wiring.service.resolved();
    return resolved.ok ? resolved.value : null;
  };

  const counts = async (repoId: string, scanId: string) => {
    const data = await loadRepo(store, repoId);
    const scan = data?.scans.find((s) => s.id === scanId);
    if (data === null || scan === undefined) return null;
    return countsOf(await readScan(data, scan, countOnly(reads)));
  };

  // DESIGN.md §8: each scan gets the verified scanners, the allowlisted client and its own signal
  const scanDeps = async (signal: AbortSignal, emit: ScanDeps["emit"]): Promise<ScanDeps> => ({
    pins: o.pins,
    platform: scanners.platform,
    scannersDir: o.scannersDir,
    osvCacheDir: join(o.dataDir, "cache", "osv"),
    tmpRoot: o.tmpRoot,
    dataDir: o.dataDir,
    localRoots: o.mode === "docker" ? ["/src"] : null,
    git: o.git,
    threat,
    github: {
      resolveCommit: github.client.resolveCommit,
      openTarball: github.client.openTarball,
      accessToken: github.auth.accessToken,
    },
    osvFetch: net.forPurpose("osv-query"),
    githubFetch: net.forPurpose("github-api"),
    now,
    emit,
    signal,
    ...(o.runner === undefined ? {} : { runner: o.runner }),
    ...(o.scanScanners === undefined ? {} : { scanners: o.scanScanners }),
  });

  const scans = createScanManager({
    store,
    events,
    osvMode: () => settings.current().osv.mode,
    hasGit: o.git !== null,
    githubConnected: github.connected,
    prepare: () => scanners.ensureInstalled(),
    scanDeps,
    counts,
    plannedPass: () => plannedPass(settings.current().ai),
    afterScan: (ref) => wiring.runner.start(ref),
    now,
    newId,
    log: o.log,
  });
  const recovered = await scans.recover();
  if (recovered > 0) o.log(`${recovered} scans stopped by the last shutdown were marked failed.`);
  const uploads = createUploads({ tmpRoot: o.tmpRoot, now, newId });
  const daily = createDailyJob({
    store,
    threat,
    queue: scans,
    githubConnected: github.connected,
    now: date,
    ...(o.dailyTimers === undefined ? {} : { timers: o.dailyTimers }),
  });

  const services: Services = {
    version: o.version,
    mode: o.mode,
    platform: o.platform,
    dataDir: o.dataDir,
    net,
    now,
    newId,
    store,
    settings,
    keys,
    keychain: o.mode === "npx" && o.keychain !== null,
    github,
    threat,
    scanners,
    git: o.git,
    gitVersion: o.gitVersion,
    uploads,
    events,
    scans,
    ai: wiring,
    daily,
    reads,
    log: o.log,
    // Once the server listens, so a start that fails on its port sends nothing anywhere
    async start() {
      await wiring.restoreAll();
      await daily.start();
    },
    async close() {
      await daily.stop();
      await scans.close();
      await wiring.runner.close();
      await uploads.close();
      await scanners.settled();
      await store.close();
    },
  };
  return services;
}
