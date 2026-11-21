import type { OsvLaneDeps, OsvLaneRequest, OsvLaneResult } from "../scanners/osv/lane.ts";
import type { OsvSettings } from "./types.ts";

export const OSV_DOWNLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type OsvRun = {
  result: OsvLaneResult;
  downloadedAt: string | null;
  databaseAt: string | null;
};

type RunLane = (request: OsvLaneRequest, deps?: OsvLaneDeps) => Promise<OsvLaneResult>;

const failedWith = (result: OsvLaneResult, failures: readonly string[]) =>
  result.state === "failed" && failures.includes(result.failure);

function isStale(last: string | null, now: number): boolean {
  if (last === null) return true;
  const at = Date.parse(last);
  return Number.isNaN(at) || now - at > OSV_DOWNLOAD_MAX_AGE_MS;
}

// DESIGN.md §5.5: download when stale, or once more for a missing ecosystem; a failed
// download is repeated once without it, on the cache
export async function runOsvWithPolicy(
  base: Omit<OsvLaneRequest, "mode">,
  settings: OsvSettings,
  run: RunLane,
  laneDeps: OsvLaneDeps,
  now: () => number,
): Promise<OsvRun> {
  if (settings.mode === "online") {
    const result = await run({ ...base, mode: { kind: "online" } }, laneDeps);
    return { result, downloadedAt: null, databaseAt: null };
  }
  const offline = (download: boolean) =>
    run({ ...base, mode: { kind: "offline", download } }, laneDeps);
  const downloaded = (result: OsvLaneResult): OsvRun => {
    const at = new Date(now()).toISOString();
    return { result, downloadedAt: at, databaseAt: at };
  };
  const onCache = (result: OsvLaneResult): OsvRun => ({
    result,
    downloadedAt: null,
    databaseAt: settings.lastDownloadAt,
  });

  if (isStale(settings.lastDownloadAt, now())) {
    const first = await offline(true);
    if (first.state === "done") return downloaded(first);
    if (failedWith(first, ["download_failed", "network"])) return onCache(await offline(false));
    return onCache(first);
  }
  const first = await offline(false);
  if (!failedWith(first, ["offline_db_missing"])) return onCache(first);
  const second = await offline(true);
  return second.state === "done" ? downloaded(second) : onCache(second);
}
