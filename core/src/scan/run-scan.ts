import type { ApiErrorBody } from "../api/errors.ts";
import type { ScanData } from "../api/scans.ts";
import { runBetterleaksHistory } from "../scanners/betterleaks/history.ts";
import { runBetterleaksWorkingTree } from "../scanners/betterleaks/lane.ts";
import { redactWithBetterleaks } from "../scanners/betterleaks/redact.ts";
import { runOsvLane } from "../scanners/osv/lane.ts";
import { runZizmor } from "../scanners/zizmor/run.ts";
import type { ScanRoot } from "../source/scan-root.ts";
import { composeResult, emptyBody, type ScanBody, type ScanHead } from "./compose.ts";
import { enrichScan } from "./enrich.ts";
import { createLaneBoard } from "./lane-status.ts";
import { runLanes } from "./lanes.ts";
import type { ScanOutput } from "./result.ts";
import { type NamedFolder, type ScrubContext, scrubContext } from "./scrub.ts";
import { openSource } from "./source.ts";
import type { ScanDeps, ScanRequest, ScanScanners } from "./types.ts";

export const REAL_SCANNERS: ScanScanners = {
  osv: runOsvLane,
  betterleaksTree: runBetterleaksWorkingTree,
  betterleaksHistory: runBetterleaksHistory,
  zizmor: runZizmor,
  redact: redactWithBetterleaks,
};

// Resolves when the refresh settles or the scan is cancelled, whichever comes first
function settled(work: Promise<unknown>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return work.then(() => undefined);
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      signal.removeEventListener("abort", done);
      resolve();
    };
    signal.addEventListener("abort", done, { once: true });
    work.then(done, done);
  });
}

async function githubToken(deps: ScanDeps): Promise<string | null> {
  if (deps.github === null) return null;
  const token = await deps.github.accessToken().catch(() => null);
  return token?.ok === true ? token.token : null;
}

function folders(deps: ScanDeps, request: ScanRequest, root: ScanRoot | null): NamedFolder[] {
  const list: NamedFolder[] = [
    { path: deps.dataDir, label: "[data folder]" },
    { path: deps.scannersDir, label: "[scanners folder]" },
    { path: deps.osvCacheDir, label: "[OSV cache]" },
    { path: deps.tmpRoot, label: "[temp folder]" },
  ];
  if (request.source.kind === "local") list.push({ path: request.source.path, label: "[folder]" });
  if (root !== null) list.push({ path: root.path, label: "[scan folder]" });
  if (root?.betterleaksPath) list.push({ path: root.betterleaksPath, label: "[scan folder]" });
  return list;
}

// DESIGN.md §8: one scan, start to finish; it never throws for an expected failure, and every
// temp folder is gone when it returns. The server stores the result and sends scan.done
export async function runScan(request: ScanRequest, deps: ScanDeps): Promise<ScanOutput> {
  const scanners: ScanScanners = { ...REAL_SCANNERS, ...deps.scanners };
  const at = () => new Date(deps.now()).toISOString();
  const startedAt = at();
  deps.emit({ event: "scan.status", data: { status: "running", at: startedAt } });
  // DESIGN.md §7.3: a stale refresh waits at most 30 seconds, beside the download
  const refreshing = deps.threat.refreshForScan(deps.threatWaitMs).catch(() => undefined);
  let root: ScanRoot | null = null;
  let osvAt: string | null = null;
  const { mode, lastDownloadAt } = request.osv;
  const head: ScanHead = {
    request,
    startedAt,
    ref: null,
    commit: null,
    data: dataOf(deps, mode, mode === "offline" ? lastDownloadAt : null),
  };
  let scrub: ScrubContext = scrubContext(folders(deps, request, null), []);
  const end = (status: "failed" | "cancelled", body: ScanBody, error: ApiErrorBody | null) => ({
    scan: composeResult(head, status, body, error, at(), scrub),
    osvDownloadedAt: osvAt,
  });
  try {
    const opened = await openSource(request.source, deps);
    if (!opened.ok) {
      return opened.error === "cancelled"
        ? end("cancelled", emptyBody(), null)
        : end("failed", emptyBody(), opened.error);
    }
    root = opened.root;
    head.ref = opened.ref;
    head.commit = opened.commit;
    const token = await githubToken(deps);
    scrub = scrubContext(folders(deps, request, root), token === null ? [] : [token]);
    await settled(refreshing, deps.signal);
    if (deps.signal?.aborted) return end("cancelled", emptyBody(), null);
    head.data = dataOf(deps, mode, head.data.osv.databaseAt);
    const board = createLaneBoard(deps.pins, deps.now, deps.emit, scrub);
    const runner = { ...deps.runner, tmpRoot: deps.runner?.tmpRoot ?? deps.tmpRoot };
    const lanes = await runLanes({
      request,
      deps,
      scanners,
      root,
      board,
      runner,
      githubToken: token,
    });
    osvAt = lanes.osv?.downloadedAt ?? null;
    if (lanes.osv !== null) head.data = dataOf(deps, mode, lanes.osv.databaseAt);
    const cancelled = () => {
      board.cancelRest();
      return end("cancelled", emptyBody(board.statuses()), null);
    };
    if (deps.signal?.aborted) return cancelled();
    const enriched = await enrichScan({
      request,
      deps,
      scanners,
      root,
      lanes,
      states: board.states(),
      runner,
      githubToken: token,
      seenAt: startedAt,
    });
    if (!enriched.ok || deps.signal?.aborted) return cancelled();
    const body: ScanBody = { ...enriched.body, lanes: board.statuses(), report: root };
    return { scan: composeResult(head, "done", body, null, at(), scrub), osvDownloadedAt: osvAt };
  } finally {
    await root?.dispose();
    // An upload the scan never reached is removed too; after finish this does nothing
    if (request.source.kind === "upload") await request.source.staging.cancel().catch(() => {});
  }
}

function dataOf(deps: ScanDeps, mode: "online" | "offline", databaseAt: string | null): ScanData {
  const threat = deps.threat.scanData();
  return { osv: { mode, databaseAt }, kev: threat.kev, epss: threat.epss };
}
